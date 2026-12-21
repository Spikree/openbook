import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { eq, inArray } from "drizzle-orm";

import { getDb, schema } from "../db/index.js";
import { extractFile } from "./extract.js";
import { fileIdFor, scanRoots, type LibraryFile } from "./library.js";
import { mirrorAbsPath, mirrorRelPathFor, writeWorkspace } from "./workspace.js";

export interface IndexResult {
  indexed: number;
  unchanged: number;
  removed: number;
  failed: { relPath: string; reason: string }[];
  truncated: boolean;
}

/**
 * Rescan an OpenBook's roots and bring the index in line with what is on disk.
 *
 * One pass serves both consumers: chunks land in SQLite for Ollama (which
 * cannot browse a filesystem), and PDFs/docx get a plaintext mirror in the
 * agent workspace so Codex — which cannot read PDFs — can still use them.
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
  };

  const seen = new Set<string>();
  // two roots can hold the same relative path; mirrors must not collide
  const usedMirrors = new Set<string>(
    existing.map((d) => d.mirrorPath).filter((m): m is string => !!m),
  );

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
      await indexOne(file, openbookId, rootIdByPath, workspaceDir, usedMirrors);
      result.indexed++;
    } catch (err) {
      result.failed.push({
        relPath: file.relPath,
        reason: (err as Error).message,
      });
    }
  }

  // files deleted or moved on disk since the last scan
  const stale = existing.filter((d) => !seen.has(d.id));
  if (stale.length) {
    for (const doc of stale) {
      if (doc.mirrorPath) {
        rmSync(mirrorAbsPath(workspaceDir, doc.mirrorPath), { force: true });
        usedMirrors.delete(doc.mirrorPath);
      }
    }
    await db
      .delete(schema.documents)
      .where(inArray(schema.documents.id, stale.map((d) => d.id)));
    result.removed = stale.length;
  }

  await writeWorkspace(openbookId, workspaceDir);
  return result;
}

async function indexOne(
  file: LibraryFile,
  openbookId: string,
  rootIdByPath: Map<string, string>,
  workspaceDir: string,
  usedMirrors: Set<string>,
): Promise<void> {
  const rootId = rootIdByPath.get(file.rootPath);
  if (!rootId) throw new Error("File is not under a known root");

  const { pages, needsMirror } = await extractFile(file.absPath, file.kind);
  const content = pages.map((p) => p.content).join("\n").trim();

  let mirrorPath: string | null = null;
  if (needsMirror) {
    mirrorPath = mirrorRelPathFor(file.relPath);
    // disambiguate when two roots contribute the same relative path
    if (usedMirrors.has(mirrorPath)) {
      mirrorPath = mirrorRelPathFor(`${file.relPath}.${file.id.slice(0, 8)}`);
    }
    usedMirrors.add(mirrorPath);

    // page markers are what let an agent cite [file — Page N] from the mirror
    const body = pages
      .map((p) => `<!-- page ${p.pageNumber} -->\n${p.content}`)
      .join("\n\n");

    const abs = mirrorAbsPath(workspaceDir, mirrorPath);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, `# ${file.relPath}\n\n${body}\n`);
  }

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
        mirrorPath,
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
          mirrorPath,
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
