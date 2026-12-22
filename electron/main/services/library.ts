import { createHash } from "node:crypto";
import {
  opendirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, extname, join, relative, resolve, sep } from "node:path";

/**
 * An OpenBook's material is a set of folders, not a list of uploaded files:
 * one managed folder that uploads land in, plus any folders the user links
 * with the native picker. Agents read these folders directly; Ollama reads the
 * index built from them.
 */

/** Read as-is — no extraction step needed. */
const TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".markdown", ".rst", ".csv", ".tsv", ".json", ".yaml", ".yml",
  ".xml", ".html", ".htm", ".css", ".js", ".jsx", ".ts", ".tsx", ".py", ".rb",
  ".go", ".rs", ".java", ".kt", ".c", ".h", ".cpp", ".hpp", ".cs", ".php",
  ".sh", ".bash", ".zsh", ".sql", ".r", ".m", ".swift", ".toml", ".ini",
]);

/** Need extracting before Ollama or Codex can use them. */
const PDF_EXTENSIONS = new Set([".pdf"]);
const DOCX_EXTENSIONS = new Set([".docx"]);

const IGNORED_DIRS = new Set([
  "node_modules", "venv", ".venv", "__pycache__", ".git", ".svn", ".hg",
  "dist", "build", "target", "out", ".next", ".cache", ".idea", ".vscode",
  "Pods", ".gradle", "vendor", "coverage", ".pytest_cache", ".mypy_cache",
]);

/** Beyond this a "text" file is almost certainly generated or binary-ish. */
const MAX_TEXT_BYTES = 5 * 1024 * 1024;
const MAX_BINARY_BYTES = 200 * 1024 * 1024;
/** Guard against a user linking their entire home directory. */
const MAX_FILES_PER_ROOT = 5000;
const MAX_DEPTH = 12;

export type FileKind = "pdf" | "docx" | "text";

export interface LibraryFile {
  /** stable id derived from the absolute path, so rescans keep the same ids */
  id: string;
  absPath: string;
  /** path relative to its root, for display and citations */
  relPath: string;
  name: string;
  kind: FileKind;
  size: number;
  modifiedAt: Date;
  /**
   * The root exactly as the caller supplied it, NOT the resolved realpath —
   * callers key their own records by that string (e.g. /tmp, which on macOS
   * resolves to /private/tmp).
   */
  rootPath: string;
}

export interface ScanResult {
  files: LibraryFile[];
  /** true when a root hit MAX_FILES_PER_ROOT and was cut short */
  truncated: boolean;
  skipped: number;
  /** roots (as supplied) that could not be opened, e.g. on an unplugged drive */
  unreachable: string[];
  /** folders inside a root that exist but could not be read */
  unreadable: string[];
}

/** Whether a folder is there and can be listed right now. */
export function canOpenFolder(path: string): boolean {
  try {
    opendirSync(path).closeSync();
    return true;
  } catch {
    return false;
  }
}

export const fileIdFor = (absPath: string) =>
  createHash("sha256").update(absPath).digest("hex").slice(0, 32);

export function kindOf(path: string): FileKind | null {
  const ext = extname(path).toLowerCase();
  if (PDF_EXTENSIONS.has(ext)) return "pdf";
  if (DOCX_EXTENSIONS.has(ext)) return "docx";
  if (TEXT_EXTENSIONS.has(ext)) return "text";
  return null;
}

/**
 * Walk one root. Symlinked directories are not followed — a link inside a
 * linked folder must not silently widen what the agent can read.
 */
function walkRoot(
  realRoot: string,
  originalRoot: string,
  out: LibraryFile[],
  unreadable: string[],
): { truncated: boolean; skipped: number } {
  let skipped = 0;
  let count = 0;

  const walk = (dir: string, depth: number): boolean => {
    if (depth > MAX_DEPTH) return false;

    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      // Skip rather than fail the scan. Only a folder that is really gone may
      // lose its files, so any other error is reported to the caller.
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") unreadable.push(dir);
      return false;
    }

    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const abs = join(dir, entry.name);

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        if (walk(abs, depth + 1)) return true;
        continue;
      }
      if (!entry.isFile()) continue; // symlinks, sockets, devices

      const kind = kindOf(entry.name);
      if (!kind) {
        skipped++;
        continue;
      }

      let stat;
      try {
        stat = statSync(abs);
      } catch {
        continue;
      }
      const cap = kind === "text" ? MAX_TEXT_BYTES : MAX_BINARY_BYTES;
      if (stat.size > cap) {
        skipped++;
        continue;
      }

      out.push({
        id: fileIdFor(abs),
        absPath: abs,
        relPath: relative(realRoot, abs),
        name: basename(abs),
        kind,
        size: stat.size,
        modifiedAt: stat.mtime,
        rootPath: originalRoot,
      });

      if (++count >= MAX_FILES_PER_ROOT) return true;
    }
    return false;
  };

  const truncated = walk(realRoot, 0);
  return { truncated, skipped };
}

export function scanRoots(rootPaths: string[]): ScanResult {
  const files: LibraryFile[] = [];
  const seen = new Set<string>();
  let truncated = false;
  let skipped = 0;
  const unreachable: string[] = [];
  const unreadable: string[] = [];

  for (const root of rootPaths) {
    let real: string;
    try {
      real = realpathSync(root);
    } catch {
      unreachable.push(root);
      continue;
    }
    if (!canOpenFolder(real)) {
      unreachable.push(root);
      continue;
    }

    const found: LibraryFile[] = [];
    const result = walkRoot(real, root, found, unreadable);
    // unplugged halfway through: what is missing from `found` proves nothing
    if (!canOpenFolder(real)) unreachable.push(root);
    truncated ||= result.truncated;
    skipped += result.skipped;

    // nested or duplicate roots must not yield the same file twice
    for (const f of found) {
      if (seen.has(f.absPath)) continue;
      seen.add(f.absPath);
      files.push(f);
    }
  }

  files.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return { files, truncated, skipped, unreachable, unreadable };
}

/**
 * Save an uploaded file without ever replacing one that is already there: a
 * different file with the same name becomes "notes (2).pdf". Returns the name
 * used, and whether this exact file was already there (nothing is written).
 */
export function saveWithoutReplacing(
  dir: string,
  name: string,
  bytes: Uint8Array,
): { name: string; duplicate: boolean } {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);

  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${stem} (${n})${ext}`;
    const target = join(dir, candidate);
    try {
      // "wx" fails if the name is taken, by the drive's own idea of "same
      // name" (macOS ignores case and how accents are encoded)
      writeFileSync(target, bytes, { flag: "wx" });
      return { name: candidate, duplicate: false };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    const taken = statSync(target, { throwIfNoEntry: false });
    if (
      taken?.isFile() &&
      taken.size === bytes.byteLength &&
      readFileSync(target).equals(bytes)
    ) {
      return { name: candidate, duplicate: true };
    }
  }
}

/** What the picker shows before a folder is linked. */
export interface ScopePreview {
  path: string;
  fileCount: number;
  totalBytes: number;
  byKind: Record<FileKind, number>;
  truncated: boolean;
  skipped: number;
  /** one file from the folder, for testing how copies of it behave */
  sample: string | null;
}

export function previewRoot(rootPath: string): ScopePreview {
  const { files, truncated, skipped } = scanRoots([rootPath]);
  const byKind: Record<FileKind, number> = { pdf: 0, docx: 0, text: 0 };
  let totalBytes = 0;
  for (const f of files) {
    byKind[f.kind]++;
    totalBytes += f.size;
  }
  return {
    path: rootPath,
    fileCount: files.length,
    totalBytes,
    byKind,
    truncated,
    skipped,
    sample: files[0]?.absPath ?? null,
  };
}

/**
 * Path-traversal guard for anything that serves a file by path. Resolves
 * symlinks on both sides so a link inside a root cannot point outside it.
 */
export function assertWithinRoots(absPath: string, rootPaths: string[]): string {
  let real: string;
  try {
    real = realpathSync(resolve(absPath));
  } catch {
    throw new Error("File not found");
  }

  for (const root of rootPaths) {
    let realRoot: string;
    try {
      realRoot = realpathSync(root);
    } catch {
      continue;
    }
    // the separator matters: /libraryEvil must not match root /library
    if (real === realRoot || real.startsWith(realRoot + sep)) return real;
  }
  throw new Error("Path is outside this OpenBook's library");
}
