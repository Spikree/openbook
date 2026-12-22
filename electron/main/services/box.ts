import { constants } from "node:fs";
import {
  chmod,
  copyFile,
  mkdir,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, sep } from "node:path";
import { asc, eq, getTableColumns } from "drizzle-orm";

import { getDb, schema } from "../db/index.js";
import type { DocumentRow, LibraryRootRow } from "../db/schema.js";
import { assertWithinRoots } from "./library.js";

/**
 * The private folder an agent is locked inside. One rule makes it safe: if a
 * file is not ticked, it is not in the folder, so there is nothing to leak.
 *
 *   library/   copies of the ticked files, one subfolder per linked folder
 *   text/      extracted text of ticked PDFs and Word files
 *   scratch/   the only place Codex may write
 *
 * Copies share disk space with the originals where the drive supports it
 * (APFS on macOS), and are ordinary copies everywhere else.
 */

export const LIBRARY_DIR = "library";
export const TEXT_DIR = "text";
export const SCRATCH_DIR = "scratch";

/** A document without its text, which can be megabytes and is not needed here. */
export type BoxDocument = Omit<DocumentRow, "content">;

export interface BoxFile {
  doc: BoxDocument;
  /** path of the copy inside the box, always with forward slashes */
  libraryPath: string;
  /** path of the extracted text, for formats agents cannot search */
  textPath: string | null;
}

/**
 * Two linked folders can share a name, and macOS ignores case, so labels are
 * made unique without regard to case.
 */
function labelRoots(roots: LibraryRootRow[]): Map<string, string> {
  const ordered = [...roots].sort(
    (a, b) =>
      a.addedAt.getTime() - b.addedAt.getTime() || a.id.localeCompare(b.id),
  );
  const used = new Set<string>();
  const labels = new Map<string, string>();
  for (const root of ordered) {
    const base = root.kind === "managed" ? "uploads" : basename(root.path) || "folder";
    let label = base;
    for (let n = 2; used.has(label.toLowerCase()); n++) label = `${base} (${n})`;
    used.add(label.toLowerCase());
    labels.set(root.id, label);
  }
  return labels;
}

/** Every ticked file and where it belongs in the box. */
export async function boxFiles(openbookId: string): Promise<BoxFile[]> {
  const db = getDb();
  const { content: _text, ...columns } = getTableColumns(schema.documents);
  const [roots, docs] = await Promise.all([
    db
      .select()
      .from(schema.libraryRoots)
      .where(eq(schema.libraryRoots.openbookId, openbookId)),
    db
      .select(columns)
      .from(schema.documents)
      .where(eq(schema.documents.openbookId, openbookId))
      .orderBy(asc(schema.documents.relPath)),
  ]);
  const labels = labelRoots(roots);

  return docs
    .filter((d) => !d.excluded && labels.has(d.rootId))
    .map((doc) => {
      const inside = [labels.get(doc.rootId)!, ...doc.relPath.split(sep)].join("/");
      return {
        doc,
        libraryPath: `${LIBRARY_DIR}/${inside}`,
        textPath: doc.kind === "text" ? null : `${TEXT_DIR}/${inside}.md`,
      };
    });
}

// one sync at a time per folder: two requests would trip over each other's files
const running = new Map<string, Promise<unknown>>();

function exclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
  const next = (running.get(key) ?? Promise.resolve()).catch(() => {}).then(task);
  running.set(key, next);
  const clear = () => {
    if (running.get(key) === next) running.delete(key);
  };
  next.then(clear, clear);
  return next;
}

/**
 * Remove everything that no longer belongs. Cheap, so it runs the moment a
 * file is unticked, unlinked or deleted rather than waiting for the next chat.
 */
export const pruneBox = (openbookId: string, workspaceDir: string) =>
  exclusive(workspaceDir, async () => {
    await prune(workspaceDir, await boxFiles(openbookId));
  });

/** Make the box match the ticked files exactly. Runs before every agent turn. */
export const syncBox = (openbookId: string, workspaceDir: string) =>
  exclusive(workspaceDir, async () => {
    const files = await boxFiles(openbookId);
    await prune(workspaceDir, files);

    const roots = await getDb()
      .select()
      .from(schema.libraryRoots)
      .where(eq(schema.libraryRoots.openbookId, openbookId));
    const rootPaths = roots.map((r) => r.path);

    for (const file of files) {
      try {
        // text first: it comes from the index, so it is there to search even
        // when the original is on an unplugged drive and cannot be copied
        await placeText(file, workspaceDir);
        await placeCopy(file, workspaceDir, rootPaths);
      } catch (err) {
        const { code } = err as NodeJS.ErrnoException;
        if (code === "ENOSPC") {
          throw new Error(
            "There is not enough free disk space to prepare this library for the agent",
          );
        }
        // one unreadable file must not stop the student studying the rest
        console.warn(`[box] skipped ${file.doc.relPath}:`, (err as Error).message);
      }
    }
  });

async function prune(workspaceDir: string, files: BoxFile[]): Promise<void> {
  const keep = new Set<string>();
  for (const f of files) {
    keep.add(f.libraryPath);
    if (f.textPath) keep.add(f.textPath);
  }

  /** Returns true when the directory ended up empty and was removed. */
  const walk = async (rel: string): Promise<boolean> => {
    const abs = join(workspaceDir, rel);
    let entries;
    try {
      entries = await readdir(abs, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return true;
      throw err;
    }
    let left = entries.length;
    for (const entry of entries) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (await walk(child)) left--;
      } else if (!entry.isFile() || !keep.has(child)) {
        // anything that is not a plain file (a symlink, say) never belongs
        await rm(join(workspaceDir, child), { force: true });
        left--;
      }
    }
    if (left > 0) return false;
    await rmdir(abs);
    return true;
  };

  await walk(LIBRARY_DIR);
  await walk(TEXT_DIR);
}

/** Dates survive a copy only to the millisecond, so allow for rounding. */
const sameTime = (a: number, b: number) => Math.abs(a - b) < 2;

/** Write through a temporary name so an agent never sees half a file. */
async function replace(target: string, write: (tmp: string) => Promise<unknown>) {
  await mkdir(dirname(target), { recursive: true });
  const tmp = join(dirname(target), `.${randomUUID()}.tmp`);
  try {
    await write(tmp);
    await rename(tmp, target);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

async function placeCopy(file: BoxFile, workspaceDir: string, rootPaths: string[]) {
  const target = join(workspaceDir, file.libraryPath);
  const current = await stat(target).catch(() => null);

  let source: string;
  try {
    // re-checked here because a file can be swapped for a link after indexing
    source = assertWithinRoots(file.doc.absPath, rootPaths);
  } catch (err) {
    // The original is out of reach, e.g. its drive is unplugged. A copy made
    // earlier is still the student's ticked file, so keep using it.
    if (current) return;
    throw err;
  }

  const from = await stat(source);
  if (current && current.size === from.size && sameTime(current.mtimeMs, from.mtimeMs)) {
    return;
  }
  await replace(target, async (tmp) => {
    await copyFile(source, tmp, constants.COPYFILE_FICLONE);
    await utimes(tmp, from.atime, from.mtime);
    await chmod(tmp, 0o444);
  });
}

async function placeText(file: BoxFile, workspaceDir: string) {
  if (!file.textPath) return;
  const target = join(workspaceDir, file.textPath);
  const { doc } = file;
  const current = await stat(target).catch(() => null);
  if (current && sameTime(current.mtimeMs, doc.indexedAt.getTime())) return;

  const pages = await getDb()
    .select()
    .from(schema.chunks)
    .where(eq(schema.chunks.documentId, doc.id))
    .orderBy(asc(schema.chunks.pageNumber));

  // page markers are what let an agent cite [file — Page N]
  const body = pages
    .map((p) => `<!-- page ${p.pageNumber} -->\n${p.content}`)
    .join("\n\n");
  await replace(target, async (tmp) => {
    await writeFile(tmp, `# ${doc.relPath}\n\n${body}\n`, { mode: 0o444 });
    await utimes(tmp, doc.indexedAt, doc.indexedAt);
  });
}

/** Delete a whole box, once nothing is still writing to it. */
export const removeBox = (workspaceDir: string) =>
  exclusive(workspaceDir, () => rm(workspaceDir, { recursive: true, force: true }));

/**
 * Startup housekeeping: boxes whose OpenBook is gone are deleted, and the rest
 * lose anything that no longer belongs (older versions kept the text of
 * unlinked folders).
 */
export async function tidyBoxes(workspacesDir: string): Promise<void> {
  const names = await readdir(workspacesDir).catch(() => [] as string[]);
  const books = await getDb().select({ id: schema.openbooks.id }).from(schema.openbooks);
  const known = new Set(books.map((b) => b.id));
  for (const name of names) {
    const dir = join(workspacesDir, name);
    if (known.has(name)) await pruneBox(name, dir);
    else await removeBox(dir);
  }
}

/**
 * Whether copies of this file into `dir` would share its disk space. Asked by
 * trying it: that covers every drive and filesystem without guessing.
 */
export async function sharesSpace(file: string, dir: string): Promise<boolean> {
  const probe = join(dir, `.probe-${randomUUID()}`);
  try {
    await mkdir(dir, { recursive: true });
    await copyFile(file, probe, constants.COPYFILE_FICLONE_FORCE);
    return true;
  } catch {
    return false;
  } finally {
    await rm(probe, { force: true });
  }
}
