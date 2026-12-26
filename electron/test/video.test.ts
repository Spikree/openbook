import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";

import { getDb, initDb, schema } from "../main/db/index.js";
import type { VideoScene } from "../main/db/schema.js";
import { workspaceDirFor } from "../main/paths.js";
import { aiRoute } from "../main/routes/ai.js";
import { studyRoute } from "../main/routes/study.js";
import { reindex } from "../main/services/indexer.js";
import { readVideo } from "../main/services/video.js";

const BOOK = "video-book";
const data = process.env.OPENBOOK_TEST_DATA!;

/** A stand-in for an AI service that says whatever the test wants. */
let server: Server;
let reply = "";
let asked = "";

before(async () => {
  initDb(join(data, "video-test.db"), resolve("drizzle"));
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      asked = JSON.parse(body).messages.at(-1).content;
      const chunk = { choices: [{ delta: { content: reply } }] };
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const notes = join(mkdtempSync(join(data, "video-")), "Notes");
  mkdirSync(notes);
  writeFileSync(join(notes, "cells.md"), "cells are small");
  const db = getDb();
  db.insert(schema.openbooks).values({ id: BOOK, name: "b" }).run();
  db.insert(schema.libraryRoots)
    .values({ id: "video-root", openbookId: BOOK, path: notes, kind: "linked" })
    .run();
  const { port } = server.address() as AddressInfo;
  db.insert(schema.customProviders)
    .values({ id: "ai", name: "ai", baseUrl: `http://127.0.0.1:${port}/v1`, badge: "local" })
    .run();
  await reindex(BOOK, workspaceDirFor(BOOK));
});
after(() => void server.close());
beforeEach(() => void getDb().delete(schema.videos).run());

const make = (topic?: string) =>
  aiRoute.request("/video", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ openbook_id: BOOK, provider: "custom:ai", model: "test", topic }),
  });
const saved = async () => {
  const res = await studyRoute.request(`/${BOOK}`);
  return ((await res.json()) as { videos: { id: string; title: string; scenes: VideoScene[] }[] })
    .videos;
};

test("a video is saved with the OpenBook, and can be deleted", async () => {
  // fenced, and with real line breaks inside a string, as small models write it
  reply = `Here you go:
\`\`\`json
{"title": "Cells", "scenes": [{"heading": "What a cell is", "points": ["Tiny", "Alive"],
"diagram": "flowchart LR
  A[Cell] --> B[Body]", "narration": "A cell is tiny. Your body is made of them.",
"source": {"file": "Notes/cells.md", "page": 1}}]}
\`\`\``;
  const res = await make("what a cell is");
  assert.equal(res.status, 200, await res.clone().text());
  assert.match(asked, /"what a cell is"/);

  const [video] = await saved();
  assert.equal(video.title, "Cells");
  assert.equal(video.scenes[0].diagram, "flowchart LR\n  A[Cell] --> B[Body]");
  assert.equal(video.scenes[0].source?.page, 1);
  assert.match(video.scenes[0].source!.file, /cells\.md$/);

  await studyRoute.request(`/videos/${video.id}`, { method: "DELETE" });
  assert.deepEqual(await saved(), []);
});

test("a topic the files do not cover makes no video, and says so", async () => {
  reply = '{"not_covered": true}';
  const res = await make("the moon landing");
  assert.equal(res.status, 422);
  assert.match(await res.text(), /don't seem to cover that/);
  reply = '{"title": "Empty", "scenes": []}';
  assert.equal((await make()).status, 500);
  assert.deepEqual(await saved(), []);
});

test("scenes are tidied, and the ones with nothing to say are dropped", () => {
  const video = readVideo(
    {
      scenes: [
        null,
        { heading: "Silent", narration: " " },
        {
          heading: "  Two\n words ",
          points: ["a", 5, "", "b", "c", "d", "e"],
          diagram: ["```mermaid", "timeline", "  1914 : War", "```"],
          narration: "Hello.\nThere.",
        },
        { narration: "No picture.", diagram: "null", points: "none" },
      ],
    },
    [],
  );
  assert.ok(video && video !== "not covered");
  assert.equal(video.title, "Two words");
  assert.deepEqual(
    video.scenes.map(({ id: _id, ...scene }) => scene),
    [
      {
        heading: "Two words",
        points: ["a", "b", "c", "d"],
        diagram: "timeline\n  1914 : War",
        narration: "Hello. There.",
        source: null,
      },
      { heading: "", points: [], diagram: null, narration: "No picture.", source: null },
    ],
  );
});

test("a scene only names a file the AI was given", () => {
  const files = ["bio/week1.pdf", "chem/week1.pdf", "bio/cells.docx"];
  const source = (file: unknown, page: unknown = 2) => {
    const video = readVideo({ scenes: [{ narration: "x", source: { file, page } }] }, files);
    assert.ok(video && video !== "not covered");
    return video.scenes[0].source;
  };
  assert.deepEqual(source("bio/week1.pdf"), { file: "bio/week1.pdf", page: 2 });
  assert.deepEqual(source("text/chem/week1.pdf.md", "3-4"), { file: "chem/week1.pdf", page: 3 });
  assert.deepEqual(source("[cells.docx]", null), { file: "bio/cells.docx", page: null });
  // two files have this name, so it could be either
  assert.equal(source("week1.pdf"), null);
  assert.equal(source("invented.pdf"), null);
  assert.equal(source(undefined), null);
});
