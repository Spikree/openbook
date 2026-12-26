import { asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { getDb, schema } from "../db/index.js";
import {
  serializeExamSession,
  serializeFlashcard,
  serializeMCQSession,
  serializeMessage,
  serializeSummary,
  serializeVideo,
} from "./serialize.js";

/**
 * Everything a student produced while studying an OpenBook: the conversation,
 * flashcards, exams, MCQs, videos and summaries. Rows are created by the AI routes as
 * they generate; this route reads them back and records the student's
 * progress (answers, selections, marking) against them.
 */
export const studyRoute = new Hono();

// ───────── per-entity routes ─────────
// Registered before the `/:openbookId/...` routes so a literal first segment
// is never read as an OpenBook id.

studyRoute.delete("/flashcards/:id", async (c) => {
  const [row] = await getDb()
    .delete(schema.flashcards)
    .where(eq(schema.flashcards.id, c.req.param("id")))
    .returning();
  if (!row) throw new HTTPException(404, { message: "Flashcard not found" });
  return c.json({ message: "Flashcard deleted" });
});

studyRoute.delete("/summaries/:id", async (c) => {
  const [row] = await getDb()
    .delete(schema.summaries)
    .where(eq(schema.summaries.id, c.req.param("id")))
    .returning();
  if (!row) throw new HTTPException(404, { message: "Summary not found" });
  return c.json({ message: "Summary deleted" });
});

/**
 * Record an exam attempt. Only the student's answers and the marking result
 * are writable — the questions and model answers stay as generated.
 * `result: null` clears a previous marking (Try Again).
 */
studyRoute.patch("/exams/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{
    answers?: Record<string, string>;
    result?: unknown;
  }>();
  const answers = body.answers ?? {};

  // read-modify-write in one synchronous transaction: an await between the
  // read and the write would let two saves interleave and drop one
  const updated = getDb().transaction((tx) => {
    const session = tx
      .select()
      .from(schema.examSessions)
      .where(eq(schema.examSessions.id, id))
      .get();
    if (!session) return undefined;
    return tx
      .update(schema.examSessions)
      .set({
        questions: session.questions.map((q) =>
          typeof answers[q.id] === "string"
            ? { ...q, userAnswer: answers[q.id] }
            : q,
        ),
        ...(body.result !== undefined ? { result: body.result } : {}),
        updatedAt: new Date(),
      })
      .where(eq(schema.examSessions.id, id))
      .returning()
      .get();
  });

  if (!updated) throw new HTTPException(404, { message: "Exam not found" });
  return c.json(serializeExamSession(updated));
});

studyRoute.delete("/exams/:id", async (c) => {
  const [row] = await getDb()
    .delete(schema.examSessions)
    .where(eq(schema.examSessions.id, c.req.param("id")))
    .returning();
  if (!row) throw new HTTPException(404, { message: "Exam not found" });
  return c.json({ message: "Exam deleted" });
});

/** Record MCQ picks: `{ questionId: optionIndex | null }`. */
studyRoute.patch("/mcqs/:id", async (c) => {
  const id = c.req.param("id");
  const { selections = {} } = await c.req.json<{
    selections?: Record<string, number | null>;
  }>();
  // synchronous for the same reason as exams — picks arrive in quick bursts
  const updated = getDb().transaction((tx) => {
    const session = tx
      .select()
      .from(schema.mcqSessions)
      .where(eq(schema.mcqSessions.id, id))
      .get();
    if (!session) return undefined;
    return tx
      .update(schema.mcqSessions)
      .set({
        questions: session.questions.map((q) => {
          if (!(q.id in selections)) return q;
          const pick = selections[q.id];
          const valid =
            pick === null ||
            (Number.isInteger(pick) && pick >= 0 && pick < q.options.length);
          return valid ? { ...q, selectedIndex: pick } : q;
        }),
        updatedAt: new Date(),
      })
      .where(eq(schema.mcqSessions.id, id))
      .returning()
      .get();
  });

  if (!updated) throw new HTTPException(404, { message: "MCQ not found" });
  return c.json(serializeMCQSession(updated));
});

studyRoute.delete("/mcqs/:id", async (c) => {
  const [row] = await getDb()
    .delete(schema.mcqSessions)
    .where(eq(schema.mcqSessions.id, c.req.param("id")))
    .returning();
  if (!row) throw new HTTPException(404, { message: "MCQ not found" });
  return c.json({ message: "MCQ deleted" });
});

studyRoute.delete("/videos/:id", async (c) => {
  const [row] = await getDb()
    .delete(schema.videos)
    .where(eq(schema.videos.id, c.req.param("id")))
    .returning();
  if (!row) throw new HTTPException(404, { message: "Video not found" });
  return c.json({ message: "Video deleted" });
});

// ───────── per-OpenBook routes ─────────

/** Everything for one OpenBook, oldest first — loaded when it is opened. */
studyRoute.get("/:openbookId", async (c) => {
  const id = c.req.param("openbookId");
  const db = getDb();

  const book = await db.query.openbooks.findFirst({
    where: eq(schema.openbooks.id, id),
  });
  if (!book) throw new HTTPException(404, { message: "OpenBook not found" });

  const [messages, flashcards, examSessions, mcqSessions, summaries, videos] =
    await Promise.all([
      db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.openbookId, id))
        .orderBy(asc(schema.messages.createdAt)),
      db
        .select()
        .from(schema.flashcards)
        .where(eq(schema.flashcards.openbookId, id))
        .orderBy(asc(schema.flashcards.createdAt)),
      db
        .select()
        .from(schema.examSessions)
        .where(eq(schema.examSessions.openbookId, id))
        .orderBy(asc(schema.examSessions.createdAt)),
      db
        .select()
        .from(schema.mcqSessions)
        .where(eq(schema.mcqSessions.openbookId, id))
        .orderBy(asc(schema.mcqSessions.createdAt)),
      db
        .select()
        .from(schema.summaries)
        .where(eq(schema.summaries.openbookId, id))
        .orderBy(asc(schema.summaries.createdAt)),
      db
        .select()
        .from(schema.videos)
        .where(eq(schema.videos.openbookId, id))
        .orderBy(asc(schema.videos.createdAt)),
    ]);

  return c.json({
    messages: messages.map(serializeMessage),
    flashcards: flashcards.map(serializeFlashcard),
    exam_sessions: examSessions.map(serializeExamSession),
    mcq_sessions: mcqSessions.map(serializeMCQSession),
    summaries: summaries.map(serializeSummary),
    videos: videos.map(serializeVideo),
  });
});

/** Clear the conversation. Ours is the only copy, so this forgets it fully. */
studyRoute.delete("/:openbookId/messages", async (c) => {
  const id = c.req.param("openbookId");
  await getDb()
    .delete(schema.messages)
    .where(eq(schema.messages.openbookId, id));
  return c.json({ message: "Conversation cleared" });
});

studyRoute.delete("/:openbookId/flashcards", async (c) => {
  await getDb()
    .delete(schema.flashcards)
    .where(eq(schema.flashcards.openbookId, c.req.param("openbookId")));
  return c.json({ message: "Flashcards deleted" });
});
