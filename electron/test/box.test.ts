import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { before, beforeEach, test } from "node:test";
import { eq } from "drizzle-orm";

import { getDb, initDb, schema } from "../main/db/index.js";
import {
  createToolServer,
  grantTools,
  handleToolRequest,
  setToolOrigin,
} from "../main/services/agentTools.js";
import { boxFiles, tidyBoxes } from "../main/services/box.js";
import { reindex } from "../main/services/indexer.js";
import { lockWorks } from "../main/services/providers/codexLock.js";
import { codexExecutablePath } from "../main/services/runtime.js";
import { prepareWorkspace, writeWorkspace } from "../main/services/workspace.js";
import { makePdf } from "./makePdf.js";

const data = process.env.OPENBOOK_TEST_DATA!;
const BOOK = "book";
let dir: string;
let notes: string;
let ws: string;

before(() => void initDb(join(data, "test.db"), resolve("drizzle")));

beforeEach(async () => {
  dir = mkdtempSync(join(data, "case-"));
  notes = join(dir, "Biology");
  ws = join(dir, "workspaces", BOOK);
  mkdirSync(join(notes, "lectures"), { recursive: true });
  writeFileSync(join(notes, "cells.md"), "cells are small");
  writeFileSync(join(notes, "private.md"), "my diary");
  writeFileSync(join(notes, "lectures", "week1.pdf"), makePdf(["OLD FACT", "page two"]));

  const db = getDb();
  db.delete(schema.openbooks).run();
  db.insert(schema.openbooks).values({ id: BOOK, name: "b" }).run();
  link("root", notes);
  await reindex(BOOK, ws);
});

function link(id: string, path: string) {
  getDb().insert(schema.libraryRoots).values({ id, openbookId: BOOK, path, kind: "linked" }).run();
}
function tick(name: string, included: boolean) {
  getDb()
    .update(schema.documents)
    .set({ excluded: !included })
    .where(eq(schema.documents.name, name))
    .run();
}
/** Every file in the box that came from the library. */
function contents(): string[] {
  const list = (d: string) =>
    existsSync(join(ws, d))
      ? readdirSync(join(ws, d), { recursive: true, withFileTypes: true })
          .filter((e) => !e.isDirectory())
          .map((e) => join(e.parentPath, e.name).slice(ws.length + 1))
      : [];
  return [...list("library"), ...list("text")].sort();
}
const boxed = (path: string) => readFileSync(join(ws, path), "utf8");

test("only ticked files are in the folder", async () => {
  tick("private.md", false);
  await prepareWorkspace(BOOK, ws);
  assert.deepEqual(contents(), [
    "library/Biology/cells.md",
    "library/Biology/lectures/week1.pdf",
    "text/Biology/lectures/week1.pdf.md",
  ]);
  assert.ok(!boxed("INDEX.md").includes("private.md"));
});

test("unticking removes a file at once, and ticking brings it back", async () => {
  await prepareWorkspace(BOOK, ws);
  assert.ok(contents().includes("library/Biology/private.md"));
  tick("private.md", false);
  await writeWorkspace(BOOK, ws);
  assert.ok(!contents().includes("library/Biology/private.md"));
  tick("private.md", true);
  await prepareWorkspace(BOOK, ws);
  assert.equal(boxed("library/Biology/private.md"), "my diary");
});

test("unlinking a folder leaves nothing behind", async () => {
  await prepareWorkspace(BOOK, ws);
  getDb().delete(schema.libraryRoots).run();
  await reindex(BOOK, ws);
  assert.deepEqual(contents(), []);
});

test("an edited PDF replaces its old text, even without a rescan", async () => {
  await prepareWorkspace(BOOK, ws);
  const pdf = join(notes, "lectures", "week1.pdf");
  writeFileSync(pdf, makePdf(["NEW FACT"]));
  utimesSync(pdf, new Date(), new Date(Date.now() + 5000));
  await prepareWorkspace(BOOK, ws);
  assert.deepEqual(contents().filter((f) => f.startsWith("text/")), [
    "text/Biology/lectures/week1.pdf.md",
  ]);
  const text = boxed("text/Biology/lectures/week1.pdf.md");
  assert.match(text, /NEW FACT/);
  assert.doesNotMatch(text, /OLD FACT/);
});

test("the originals cannot be changed through the copies", async () => {
  await prepareWorkspace(BOOK, ws);
  const copy = join(ws, "library/Biology/cells.md");
  assert.throws(() => writeFileSync(copy, "changed"), /EACCES|EPERM/);
  rmSync(copy, { force: true });
  assert.equal(readFileSync(join(notes, "cells.md"), "utf8"), "cells are small");
});

test("a file swapped for a link to somewhere private is not followed", async () => {
  writeFileSync(join(dir, "secret.md"), "SECRET");
  rmSync(join(notes, "cells.md"));
  symlinkSync(join(dir, "secret.md"), join(notes, "cells.md"));
  await prepareWorkspace(BOOK, ws);
  assert.ok(!contents().includes("library/Biology/cells.md"));
  const stored = getDb().select().from(schema.chunks).all();
  assert.ok(!stored.some((c) => c.content.includes("SECRET")));
});

test("folders with the same name are kept apart", async () => {
  const other = join(dir, "other", "biology");
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, "cells.md"), "a different file");
  link("root2", other);
  await reindex(BOOK, ws);
  await prepareWorkspace(BOOK, ws);
  const paths = (await boxFiles(BOOK)).filter((f) => f.doc.name === "cells.md");
  assert.equal(new Set(paths.map((f) => f.libraryPath.toLowerCase())).size, 2);
  assert.deepEqual(
    paths.map((f) => boxed(f.libraryPath)).sort(),
    ["a different file", "cells are small"],
  );
});

test("copies survive the original's drive being unplugged", async () => {
  await prepareWorkspace(BOOK, ws);
  renameSync(notes, `${notes}-gone`);
  await prepareWorkspace(BOOK, ws);
  assert.equal(boxed("library/Biology/cells.md"), "cells are small");
});

test("startup removes folders of deleted books and old leftovers", async () => {
  const workspaces = join(dir, "workspaces");
  mkdirSync(join(workspaces, "deleted-book", "text"), { recursive: true });
  mkdirSync(join(ws, "text"), { recursive: true });
  writeFileSync(join(ws, "text", "unlinked.pdf.md"), "old text");
  await tidyBoxes(workspaces);
  assert.deepEqual(readdirSync(workspaces), [BOOK]);
  assert.deepEqual(contents(), []);
});

// ───────── the PDF page tool, called the way Codex calls it ─────────

async function viewPage(token: string, file: string, page: number) {
  const res = await handleToolRequest(
    new Request("http://127.0.0.1/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "view_pdf_page", arguments: { file, page } },
      }),
    }),
  );
  return { status: res.status, body: res.ok ? ((await res.json()) as any).result : null };
}

test("the page tool draws ticked PDFs and nothing else", async () => {
  await prepareWorkspace(BOOK, ws);
  setToolOrigin("http://127.0.0.1:1");
  const { token, revoke } = grantTools(BOOK, ws);
  const pdf = "library/Biology/lectures/week1.pdf";

  const ok = await viewPage(token, pdf, 2);
  const image = ok.body.content.find((c: any) => c.type === "image");
  assert.equal(Buffer.from(image.data, "base64").subarray(0, 2).toString("hex"), "ffd8");
  assert.match(ok.body.content[0].text, /week1\.pdf — Page 2 of 2/);

  assert.ok((await viewPage(token, pdf, 9)).body.isError);
  assert.ok((await viewPage(token, "../../../../etc/passwd", 1)).body.isError);
  assert.ok((await viewPage(token, join(notes, "lectures/week1.pdf"), 1)).body.isError);
  tick("week1.pdf", false);
  assert.ok((await viewPage(token, pdf, 1)).body.isError);

  assert.equal((await viewPage("wrong", pdf, 1)).status, 401);
  revoke();
  assert.equal((await viewPage(token, pdf, 1)).status, 401);
  assert.ok(createToolServer(BOOK, ws));
});

const codex = codexExecutablePath();
test("Codex's sandbox passes the lock check", { skip: !codex && "Codex not installed" }, async () => {
  assert.equal(await lockWorks(codex!), true);
  assert.ok(!readdirSync(data).some((f) => f.startsWith("lock-check-")));
});

test("something that is not Codex fails the lock check", async () => {
  assert.equal(await lockWorks("/bin/echo"), false);
  assert.equal(await lockWorks("/usr/bin/true"), false);
});
