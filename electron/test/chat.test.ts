import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { asc, eq } from "drizzle-orm";

import { getDb, initDb, schema } from "../main/db/index.js";
import type { ToolActivity } from "../main/db/schema.js";
import { workspaceDirFor } from "../main/paths.js";
import { aiRoute } from "../main/routes/ai.js";
import { studyRoute } from "../main/routes/study.js";
import { recentChat } from "../main/services/history.js";
import { reindex } from "../main/services/indexer.js";
import { promptWithHistory } from "../main/services/providers/prompt.js";
import type { ChatRequest } from "../main/services/providers/types.js";

const BOOK = "chat-book";
const data = process.env.OPENBOOK_TEST_DATA!;

/** A stand-in for an AI service that records what it was sent. */
let server: Server;
let received: { role: string; content: string }[][] = [];

before(async () => {
  initDb(join(data, "chat-test.db"), resolve("drizzle"));
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      received.push(JSON.parse(body).messages);
      const chunk = { choices: [{ delta: { content: `answer ${received.length}` } }] };
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
});
after(() => void server.close());

beforeEach(async () => {
  received = [];
  const notes = join(mkdtempSync(join(data, "chat-")), "Notes");
  mkdirSync(notes);
  writeFileSync(join(notes, "cells.md"), "cells are small");
  const db = getDb();
  db.delete(schema.openbooks).run();
  db.delete(schema.customProviders).run();
  db.insert(schema.openbooks).values({ id: BOOK, name: "b" }).run();
  db.insert(schema.libraryRoots)
    .values({ id: "chat-root", openbookId: BOOK, path: notes, kind: "linked" })
    .run();
  const { port } = server.address() as AddressInfo;
  for (const id of ["one", "two"]) {
    db.insert(schema.customProviders)
      .values({ id, name: id, baseUrl: `http://127.0.0.1:${port}/v1`, badge: "local" })
      .run();
  }
  await reindex(BOOK, workspaceDirFor(BOOK));
});

let clock = 0;
function say(role: "user" | "assistant", content: string, tools?: ToolActivity[]) {
  getDb()
    .insert(schema.messages)
    .values({
      id: `m${++clock}`,
      openbookId: BOOK,
      role,
      content,
      tools,
      createdAt: new Date(clock * 1000),
    })
    .run();
}
async function ask(provider: string, message: string, extra = {}) {
  const res = await aiRoute.request("/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      openbook_id: BOOK,
      provider: `custom:${provider}`,
      model: "test",
      message,
      ...extra,
    }),
  });
  assert.equal(res.status, 200);
  const events = await res.text();
  assert.match(events, /"type":"done"/, events);
}
/** What the AI was sent last, without the instructions around it. */
const lastTurns = () =>
  received
    .at(-1)!
    .filter((m) => m.role !== "system")
    .map((m) => m.content.split("\n\n").at(-1));

test("a different AI picks up the chat where the last one left it", async () => {
  await ask("one", "first question");
  await ask("two", "second question");
  await ask("one", "third question");
  assert.deepEqual(lastTurns(), [
    "first question",
    "answer 1",
    "second question",
    "answer 2",
    "third question",
  ]);
});

test("rules for visuals follow the settings, and never reach the generators", async () => {
  const rules = () =>
    received.at(-1)!.map((m) => m.content).join("\n").match(/(?:DIAGRAMS|INTERACTIVE EXPLANATIONS): .{20}/g);
  await ask("one", "with", { diagrams: true, interactive: false });
  assert.deepEqual(rules(), [
    "DIAGRAMS: The app draws Mermai",
    "INTERACTIVE EXPLANATIONS: The student has turn",
  ]);
  await ask("one", "without", { diagrams: false, interactive: true });
  assert.deepEqual(rules(), [
    "DIAGRAMS: The student has turn",
    "INTERACTIVE EXPLANATIONS: The app turns an ```",
  ]);
  await aiRoute.request("/flashcards", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ openbook_id: BOOK, provider: "custom:one", model: "test" }),
  });
  assert.equal(received.length, 3);
  assert.equal(rules(), null);
});

test("clearing the chat leaves the AI nothing to remember", async () => {
  await ask("one", "first question");
  const res = await studyRoute.request(`/${BOOK}/messages`, { method: "DELETE" });
  assert.equal(res.status, 200);
  await ask("one", "after clearing");
  assert.deepEqual(lastTurns(), ["after clearing"]);
});

test("a question that is retried is not also sent as history", async () => {
  await ask("one", "same question", { message_id: "q1" });
  getDb().delete(schema.messages).where(eq(schema.messages.role, "assistant")).run();
  await ask("one", "same question", { message_id: "q1" });
  assert.deepEqual(lastTurns(), ["same question"]);
  const saved = getDb()
    .select()
    .from(schema.messages)
    .orderBy(asc(schema.messages.createdAt))
    .all();
  assert.deepEqual(saved.map((m) => m.role), ["user", "assistant"]);
});

test("a long chat keeps its newest messages", async () => {
  for (let i = 0; i < 40; i++) {
    say("user", `question ${i}`);
    say("assistant", `answer ${i} ${"x".repeat(5000)}`);
  }
  const chat = await recentChat(BOOK);
  assert.ok(chat.length > 10 && chat.length < 80, String(chat.length));
  assert.ok(chat.reduce((n, m) => n + m.content.length, 0) <= 60_000);
  assert.equal(chat[0].role, "user");
  assert.match(chat.at(-1)!.content, /^answer 39 /);
});

test("one enormous message is shortened, not dropped", async () => {
  say("user", "y".repeat(100_000));
  const chat = await recentChat(BOOK);
  assert.equal(chat.length, 1);
  assert.equal(chat[0].content.length, 60_000);
});

test("agents are told which files each earlier answer came from", async () => {
  say("user", "what is on page 4?");
  say("assistant", "a diagram", [
    { name: "Grep", summary: '"diagram"' },
    { name: "ViewPage", summary: "week1.pdf, page 4" },
    { name: "ViewPage", summary: "week1.pdf, page 4" },
    { name: "Read", summary: "text/week1.pdf.md" },
  ]);
  const history = await recentChat(BOOK);
  const prompt = promptWithHistory({ message: "explain it again", history } as ChatRequest);
  assert.match(prompt, /Student: what is on page 4\?/);
  assert.match(
    prompt,
    /You \(after opening: week1\.pdf, page 4; text\/week1\.pdf\.md\): a diagram/,
  );
  assert.ok(prompt.endsWith("Student: explain it again"));
  assert.equal(
    promptWithHistory({ message: "hi", history: [] as ChatRequest["history"] } as ChatRequest),
    "hi",
  );
});
