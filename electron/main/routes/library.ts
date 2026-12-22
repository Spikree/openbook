import { randomUUID } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { Readable } from "node:stream";
import { and, asc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { getDb, schema } from "../db/index.js";
import { libraryDirFor, workspaceDirFor } from "../paths.js";
import { reindex } from "../services/indexer.js";
import { writeWorkspace } from "../services/workspace.js";
import {
  assertWithinRoots,
  kindOf,
  previewRoot,
  saveWithoutReplacing,
} from "../services/library.js";
import { serializeDocument, serializeRoot } from "./serialize.js";

export const libraryRoute = new Hono();

const CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  text: "text/plain; charset=utf-8",
};

/**
 * Header values may only hold Latin characters, so the real name goes in
 * `filename*` (RFC 5987) and `filename` is a plain stand-in.
 */
function inlineDisposition(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  // through Buffer because encodeURIComponent throws on broken UTF-16, which
  // Windows allows in file names
  const encoded = encodeURIComponent(Buffer.from(name).toString()).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `inline; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

async function rootsOf(openbookId: string) {
  return getDb()
    .select()
    .from(schema.libraryRoots)
    .where(eq(schema.libraryRoots.openbookId, openbookId));
}

/** Create the managed folder + row an OpenBook always has. */
export async function ensureManagedRoot(openbookId: string) {
  const db = getDb();
  const dir = libraryDirFor(openbookId);
  mkdirSync(dir, { recursive: true });

  const [existing] = await db
    .select()
    .from(schema.libraryRoots)
    .where(
      and(
        eq(schema.libraryRoots.openbookId, openbookId),
        eq(schema.libraryRoots.kind, "managed"),
      ),
    );
  if (existing) return existing;

  const [created] = await db
    .insert(schema.libraryRoots)
    .values({ id: randomUUID(), openbookId, path: dir, kind: "managed" })
    .returning();
  return created;
}

libraryRoute.get("/:openbookId", async (c) => {
  const openbookId = c.req.param("openbookId");
  const db = getDb();

  const [roots, files] = await Promise.all([
    rootsOf(openbookId),
    db
      .select()
      .from(schema.documents)
      .where(eq(schema.documents.openbookId, openbookId))
      .orderBy(asc(schema.documents.relPath)),
  ]);

  return c.json({
    roots: roots.map(serializeRoot),
    files: files.map(serializeDocument),
  });
});

/**
 * Link an existing folder. The path comes from the native picker in main, so
 * it is already user-chosen — but it is re-validated here because this is an
 * HTTP endpoint on loopback, not a private IPC channel.
 */
libraryRoute.post("/:openbookId/folders", async (c) => {
  const openbookId = c.req.param("openbookId");
  const { path } = await c.req.json<{ path: string }>();

  if (!path || !existsSync(path) || !statSync(path).isDirectory()) {
    throw new HTTPException(400, { message: "Not a readable folder" });
  }

  const db = getDb();
  const existing = await rootsOf(openbookId);
  if (existing.some((r) => r.path === path)) {
    throw new HTTPException(409, { message: "That folder is already linked" });
  }

  const [root] = await db
    .insert(schema.libraryRoots)
    .values({ id: randomUUID(), openbookId, path, kind: "linked" })
    .returning();

  const result = await reindex(openbookId, workspaceDirFor(openbookId));
  return c.json({ root: serializeRoot(root), index: result });
});

libraryRoute.delete("/:openbookId/folders/:rootId", async (c) => {
  const openbookId = c.req.param("openbookId");
  const db = getDb();

  const [root] = await db
    .select()
    .from(schema.libraryRoots)
    .where(eq(schema.libraryRoots.id, c.req.param("rootId")));

  if (!root) throw new HTTPException(404, { message: "Folder not found" });
  if (root.kind === "managed") {
    throw new HTTPException(400, {
      message: "The uploads folder cannot be removed",
    });
  }

  // documents cascade from the root row; nothing on disk is touched
  await db.delete(schema.libraryRoots).where(eq(schema.libraryRoots.id, root.id));

  const result = await reindex(openbookId, workspaceDirFor(openbookId));
  return c.json({ message: "Folder unlinked", index: result });
});

/**
 * Tick or untick files. Body: { document_ids: [...], included: bool }, or
 * { all: true, included: bool } for select-all / select-none.
 */
libraryRoute.patch("/:openbookId/selection", async (c) => {
  const openbookId = c.req.param("openbookId");
  const body = await c.req.json<{
    document_ids?: string[];
    all?: boolean;
    included: boolean;
  }>();

  const where = body.all
    ? eq(schema.documents.openbookId, openbookId)
    : and(
        eq(schema.documents.openbookId, openbookId),
        inArray(schema.documents.id, body.document_ids ?? []),
      );

  await getDb()
    .update(schema.documents)
    .set({ excluded: !body.included })
    .where(where);

  // INDEX.md marks what is in scope, so the agents see it too
  await writeWorkspace(openbookId, workspaceDirFor(openbookId));
  return c.json({ ok: true });
});

/** What the folder would contribute, shown before the user commits to linking. */
libraryRoute.get("/:openbookId/preview", (c) => {
  const path = c.req.query("path");
  if (!path || !existsSync(path) || !statSync(path).isDirectory()) {
    throw new HTTPException(400, { message: "Not a readable folder" });
  }
  return c.json(previewRoot(path));
});

libraryRoute.post("/:openbookId/reindex", async (c) => {
  const openbookId = c.req.param("openbookId");
  await ensureManagedRoot(openbookId);
  return c.json(await reindex(openbookId, workspaceDirFor(openbookId)));
});

/**
 * Upload copies files into the managed folder, then reindexes. It never
 * replaces a file; the response says which were renamed or already there.
 */
libraryRoute.post("/:openbookId/upload", async (c) => {
  const openbookId = c.req.param("openbookId");
  const managed = await ensureManagedRoot(openbookId);

  const body = await c.req.parseBody({ all: true });
  const raw = body.file;
  const incoming = (Array.isArray(raw) ? raw : [raw]).filter(
    (f): f is File => f instanceof File,
  );
  if (!incoming.length) {
    throw new HTTPException(400, { message: "No file provided" });
  }

  const renamed: { from: string; to: string }[] = [];
  const duplicates: string[] = [];

  for (const file of incoming) {
    if (!kindOf(file.name)) {
      throw new HTTPException(400, {
        message: `Unsupported file type: ${file.name}`,
      });
    }
    // never let a crafted filename write outside the managed folder
    const safeName = file.name.replace(/[/\\]/g, "_");
    const saved = saveWithoutReplacing(
      managed.path,
      safeName,
      new Uint8Array(await file.arrayBuffer()),
    );
    if (saved.duplicate) duplicates.push(saved.name);
    else if (saved.name !== safeName) {
      renamed.push({ from: safeName, to: saved.name });
    }
  }

  const result = await reindex(openbookId, workspaceDirFor(openbookId));
  return c.json({ ...result, renamed, duplicates });
});

libraryRoute.get("/file/:documentId", async (c) => {
  const db = getDb();
  const [doc] = await db
    .select()
    .from(schema.documents)
    .where(eq(schema.documents.id, c.req.param("documentId")));
  if (!doc) throw new HTTPException(404, { message: "File not found" });

  const roots = await rootsOf(doc.openbookId);

  let realPath: string;
  try {
    // the stored path is only a hint; re-check it still resolves inside a root
    realPath = assertWithinRoots(doc.absPath, roots.map((r) => r.path));
  } catch (err) {
    throw new HTTPException(404, { message: (err as Error).message });
  }

  const stream = Readable.toWeb(createReadStream(realPath)) as ReadableStream;
  return new Response(stream, {
    headers: {
      "Content-Type": CONTENT_TYPES[doc.kind] ?? "application/octet-stream",
      "Content-Length": String(statSync(realPath).size),
      "Content-Disposition": inlineDisposition(doc.name),
    },
  });
});

/** Only files the app owns can be deleted; linked folders are read-only. */
libraryRoute.delete("/file/:documentId", async (c) => {
  const db = getDb();
  const [doc] = await db
    .select()
    .from(schema.documents)
    .where(eq(schema.documents.id, c.req.param("documentId")));
  if (!doc) throw new HTTPException(404, { message: "File not found" });

  const [root] = await db
    .select()
    .from(schema.libraryRoots)
    .where(eq(schema.libraryRoots.id, doc.rootId));

  if (root?.kind !== "managed") {
    throw new HTTPException(400, {
      message: "This file lives in a linked folder — unlink the folder instead",
    });
  }

  assertWithinRoots(doc.absPath, [root.path]);
  if (existsSync(doc.absPath)) unlinkSync(doc.absPath);

  const result = await reindex(doc.openbookId, workspaceDirFor(doc.openbookId));
  return c.json({ message: "File deleted", index: result });
});
