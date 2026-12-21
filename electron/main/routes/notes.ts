import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { getDb, schema } from "../db/index.js";
import { serializeNote } from "./serialize.js";

export const notesRoute = new Hono();

notesRoute.post("/", async (c) => {
  const { openbook_id, title } = await c.req.json<{
    openbook_id: string;
    title: string;
  }>();
  const db = getDb();

  const book = await db.query.openbooks.findFirst({
    where: eq(schema.openbooks.id, openbook_id),
  });
  if (!book) throw new HTTPException(404, { message: "OpenBook not found" });

  const [note] = await db
    .insert(schema.notes)
    .values({ id: randomUUID(), openbookId: openbook_id, title, content: "" })
    .returning();

  return c.json(serializeNote(note));
});

notesRoute.get("/:openbookId", async (c) => {
  const rows = await getDb()
    .select()
    .from(schema.notes)
    .where(eq(schema.notes.openbookId, c.req.param("openbookId")))
    .orderBy(desc(schema.notes.updatedAt));
  return c.json(rows.map(serializeNote));
});

notesRoute.patch("/:noteId", async (c) => {
  const { title, content } = await c.req.json<{
    title?: string;
    content?: string;
  }>();

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (title !== undefined) patch.title = title;
  if (content !== undefined) patch.content = content;

  const [note] = await getDb()
    .update(schema.notes)
    .set(patch)
    .where(eq(schema.notes.id, c.req.param("noteId")))
    .returning();

  if (!note) throw new HTTPException(404, { message: "Note not found" });
  return c.json(serializeNote(note));
});

notesRoute.delete("/:noteId", async (c) => {
  const [note] = await getDb()
    .delete(schema.notes)
    .where(eq(schema.notes.id, c.req.param("noteId")))
    .returning();

  if (!note) throw new HTTPException(404, { message: "Note not found" });
  return c.json({ message: "Note deleted" });
});

notesRoute.get("/:noteId/download", async (c) => {
  const note = await getDb().query.notes.findFirst({
    where: eq(schema.notes.id, c.req.param("noteId")),
  });
  if (!note) throw new HTTPException(404, { message: "Note not found" });

  const filename = `${note.title.replace(/[^\w.-]+/g, "_") || "note"}.md`;

  return new Response(`# ${note.title}\n\n${note.content}`, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
});
