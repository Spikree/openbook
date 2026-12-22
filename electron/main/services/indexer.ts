import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { basename, sep } from "node:path";
import { eq, inArray } from "drizzle-orm";

import { getDb, schema } from "../db/index.js";
import { boxFiles } from "./box.js";
import { extractFile } from "./extract.js";
import {
  assertWithinRoots,
  fileIdFor,
  scanRoots,
  type LibraryFile,
} from "./library.js";
import { writeWorkspace } from "./workspace.js";

export interface IndexResult {
  indexed: number;
  unchanged: number;
  removed: number;
  failed: { relPath: string; reason: string }[];
  truncated: boolean;
  /** names of linked folders that could not be opened; their files are kept */
  unavailable: string[];
}

/**
 * Rescan an OpenBook's roots and bring the index in line with what is on disk.
 *
 * One pass serves every provider: chunks land in SQLite, where Ollama's context
 * and the library tools read them, and the agents' text copies are written from
 * the same rows (see box.ts).
 */
export async function reindex(
  openbookId: string,
  workspaceDir: string,
): Promise<IndexResult> {
  const db = getDb();

  const roots = await db
    .select()
    .from(schema.libraryRoots)
    .where(eq(schema.libraryRoots.openbookId, openbookId));

  // Document ids must be unique per OpenBook: two books can link the same
  // folder, and a path-only id made the second book's upserts overwrite the
  // first book's rows (leaving the second with no files at all).
  const scan = scanRoots(roots.map((r) => r.path));
  const truncated = scan.truncated;
  const files = scan.files.map((f) => ({
    ...f,
    id: fileIdFor(`${openbookId}:${f.absPath}`),
  }));
  const rootIdByPath = new Map(roots.map((r) => [r.path, r.id]));

  const existing = await db
    .select()
    .from(schema.documents)
    .where(eq(schema.documents.openbookId, openbookId));
  const existingById = new Map(existing.map((d) => [d.id, d]));

  const result: IndexResult = {
    indexed: 0,
    unchanged: 0,
    removed: 0,
    failed: [],
    truncated,
    unavailable: scan.unreachable.map((path) => basename(path) || path),
  };

  const seen = new Set<string>();

  for (const file of files) {
    seen.add(file.id);
    const prior = existingById.get(file.id);

    // a file whose mtime and size are untouched cannot have changed
    if (
      prior &&
      prior.modifiedAt.getTime() === file.modifiedAt.getTime() &&
      prior.size === file.size
    ) {
      result.unchanged++;
      continue;
    }

    try {
      await indexOne(file, openbookId, rootIdByPath);
      result.indexed++;
    } catch (err) {
      result.failed.push({
        relPath: file.relPath,
        reason: (err as Error).message,
      });
    }
  }

  // Files deleted or moved on disk since the last scan. A file we could not
  // look for is not one of them: dropping it would lose its tick, so files on
  // an unplugged drive stay until it is back or the folder is unlinked.
  const unreachable = new Set(scan.unreachable.map((p) => rootIdByPath.get(p)));
  const stale = existing.filter(
    (d) =>
      !seen.has(d.id) &&
      !unreachable.has(d.rootId) &&
      !scan.unreadable.some((dir) => d.absPath.startsWith(dir + sep)),
  );
  if (stale.length) {
    await db
      .delete(schema.documents)
      .where(inArray(schema.documents.id, stale.map((d) => d.id)));
    result.removed = stale.length;
  }

  await writeWorkspace(openbookId, workspaceDir);
  return result;
}

/**
 * Re-read ticked files that were edited since the last scan, so an agent never
 * gets a new file alongside its old text. Deliberately narrower than reindex:
 * it adds and removes nothing, so a file the student has not seen in the
 * library yet is never sent anywhere just because they asked a question.
 */
export async function refreshEdited(openbookId: string): Promise<void> {
  const roots = await getDb()
    .select()
    .from(schema.libraryRoots)
    .where(eq(schema.libraryRoots.openbookId, openbookId));
  const rootIdByPath = new Map(roots.map((r) => [r.path, r.id]));
  const pathById = new Map(roots.map((r) => [r.id, r.path]));

  for (const { doc } of await boxFiles(openbookId)) {
    const now = await stat(doc.absPath).catch(() => null);
    if (!now) continue; // deleted or unplugged — a rescan's job, not ours
    if (now.mtime.getTime() === doc.modifiedAt.getTime() && now.size === doc.size) {
      continue;
    }
    try {
      // the edit may have been a swap for a link that points somewhere else
      assertWithinRoots(doc.absPath, [...rootIdByPath.keys()]);
      await indexOne(
        {
          id: doc.id,
          absPath: doc.absPath,
          relPath: doc.relPath,
          name: doc.name,
          kind: doc.kind,
          size: now.size,
          modifiedAt: now.mtime,
          rootPath: pathById.get(doc.rootId) ?? "",
        },
        openbookId,
        rootIdByPath,
      );
    } catch (err) {
      console.warn(`[index] could not refresh ${doc.relPath}:`, (err as Error).message);
    }
  }
}

async function indexOne(
  file: LibraryFile,
  openbookId: string,
  rootIdByPath: Map<string, string>,
): Promise<void> {
  const rootId = rootIdByPath.get(file.rootPath);
  if (!rootId) throw new Error("File is not under a known root");

  const pages = await extractFile(file.absPath, file.kind);
  const content = pages.map((p) => p.content).join("\n").trim();

  const db = getDb();
  // better-sqlite3 transactions must be synchronous — all async work is done
  db.transaction((tx) => {
    tx.delete(schema.chunks).where(eq(schema.chunks.documentId, file.id)).run();

    tx.insert(schema.documents)
      .values({
        id: file.id,
        openbookId,
        rootId,
        name: file.name,
        relPath: file.relPath,
        absPath: file.absPath,
        kind: file.kind,
        size: file.size,
        content,
        modifiedAt: file.modifiedAt,
        indexedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: schema.documents.id,
        set: {
          rootId,
          name: file.name,
          relPath: file.relPath,
          absPath: file.absPath,
          kind: file.kind,
          size: file.size,
          content,
            modifiedAt: file.modifiedAt,
          indexedAt: new Date(),
        },
      })
      .run();

    if (pages.length) {
      tx.insert(schema.chunks)
        .values(
          pages.map((p) => ({
            id: randomUUID(),
            documentId: file.id,
            openbookId,
            pageNumber: p.pageNumber,
            content: p.content,
          })),
        )
        .run();
    }
  });
}
