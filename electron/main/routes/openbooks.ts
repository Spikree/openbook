import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { getDb, schema } from "../db/index.js";
import { libraryDirFor, workspaceDirFor } from "../paths.js";
import { removeBox } from "../services/box.js";
import { ensureManagedRoot } from "./library.js";
import {
  serializeDocument,
  serializeOpenBook,
  serializeRoot,
} from "./serialize.js";

export const openbooksRoute = new Hono();

openbooksRoute.post("/", async (c) => {
  const { name } = await c.req.json<{ name: string }>();
  const db = getDb();

  const [created] = await db
    .insert(schema.openbooks)
    .values({ id: randomUUID(), name })
    .returning();

  // every OpenBook owns a managed folder from the moment it exists
  await ensureManagedRoot(created.id);

  return c.json(serializeOpenBook(created));
});

openbooksRoute.get("/", async (c) => {
  const rows = await getDb().select().from(schema.openbooks);
  return c.json(rows.map(serializeOpenBook));
});

openbooksRoute.get("/:id", async (c) => {
  const row = await getDb().query.openbooks.findFirst({
    where: eq(schema.openbooks.id, c.req.param("id")),
  });
  if (!row) throw new HTTPException(404, { message: "OpenBook not found" });
  return c.json(serializeOpenBook(row));
});

openbooksRoute.get("/:id/full", async (c) => {
  const id = c.req.param("id");
  const db = getDb();

  const book = await db.query.openbooks.findFirst({
    where: eq(schema.openbooks.id, id),
  });
  if (!book) throw new HTTPException(404, { message: "OpenBook not found" });

  const [roots, docs] = await Promise.all([
    db
      .select()
      .from(schema.libraryRoots)
      .where(eq(schema.libraryRoots.openbookId, id)),
    db
      .select()
      .from(schema.documents)
      .where(eq(schema.documents.openbookId, id)),
  ]);

  return c.json({
    ...serializeOpenBook(book),
    roots: roots.map(serializeRoot),
    // extracted text is deliberately omitted — it can be megabytes and no
    // list view reads it
    documents: docs.map(serializeDocument),
  });
});

openbooksRoute.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const { name } = await c.req.json<{ name: string }>();

  const [updated] = await getDb()
    .update(schema.openbooks)
    .set({ name, updatedAt: new Date() })
    .where(eq(schema.openbooks.id, id))
    .returning();

  if (!updated) throw new HTTPException(404, { message: "OpenBook not found" });
  return c.json(serializeOpenBook(updated));
});

openbooksRoute.delete("/:id", async (c) => {
  const id = c.req.param("id");

  const [deleted] = await getDb()
    .delete(schema.openbooks)
    .where(eq(schema.openbooks.id, id))
    .returning();

  if (!deleted) throw new HTTPException(404, { message: "OpenBook not found" });

  // Its uploads and the agents' folder go too. Linked folders are only
  // referenced by path, so the student's own files are never touched.
  await removeBox(workspaceDirFor(deleted.id));
  await rm(libraryDirFor(deleted.id), { recursive: true, force: true });
  return c.json({ message: "OpenBook deleted" });
});
