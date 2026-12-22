import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { before, beforeEach, test } from "node:test";
import { eq } from "drizzle-orm";

import { getDb, initDb, schema } from "../main/db/index.js";
import { libraryDirFor, workspaceDirFor } from "../main/paths.js";
import { libraryRoute } from "../main/routes/library.js";
import { prepareWorkspace } from "../main/services/workspace.js";
import { makePdf } from "./makePdf.js";

const BOOK = "library-book";
const data = process.env.OPENBOOK_TEST_DATA!;
const uploads = libraryDirFor(BOOK);
let drive: string;

before(() => void initDb(join(data, "library-test.db"), resolve("drizzle")));

beforeEach(() => {
  rmSync(uploads, { recursive: true, force: true });
  rmSync(workspaceDirFor(BOOK), { recursive: true, force: true });
  drive = join(mkdtempSync(join(data, "library-")), "Drive");
  mkdirSync(join(drive, "week1"), { recursive: true });
  writeFileSync(join(drive, "cells.md"), "cells");
  writeFileSync(join(drive, "week1", "private.md"), "diary");
  const db = getDb();
  db.delete(schema.openbooks).run();
  db.insert(schema.openbooks).values({ id: BOOK, name: "b" }).run();
});

async function call(path: string, init?: RequestInit) {
  const res = await libraryRoute.request(path, init);
  assert.equal(res.status, 200, await res.clone().text());
  return (await res.json()) as any;
}
const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
function upload(...files: [name: string, body: string | Buffer][]) {
  const form = new FormData();
  for (const [name, body] of files) {
    form.append("file", new File([new Uint8Array(Buffer.from(body))], name));
  }
  return call(`/${BOOK}/upload`, { method: "POST", body: form });
}
const linkDrive = () => call(`/${BOOK}/folders`, json("POST", { path: drive }));
const rescan = () => call(`/${BOOK}/reindex`, { method: "POST" });
const library = () => call(`/${BOOK}`);
/** name → ticked, for every file in the library */
const ticks = async () =>
  Object.fromEntries((await library()).files.map((f: any) => [f.name, f.included]));
async function untick(name: string) {
  const { files } = await library();
  const id = files.find((f: any) => f.name === name).id;
  await call(`/${BOOK}/selection`, json("PATCH", { document_ids: [id], included: false }));
}
const saved = (name: string) => readFileSync(join(uploads, name), "utf8");

// ───────── uploads never replace a file ─────────

test("a different file with the same name is kept beside the old one", async () => {
  await upload(["notes.md", "first"]);
  const second = await upload(["notes.md", "second"]);
  await upload(["notes.md", "third"]);
  assert.deepEqual(second.renamed, [{ from: "notes.md", to: "notes (2).md" }]);
  assert.equal(saved("notes.md"), "first");
  assert.equal(saved("notes (2).md"), "second");
  assert.equal(saved("notes (3).md"), "third");
  assert.equal((await library()).files.length, 3);
});

test("two files with the same name in one upload are both kept", async () => {
  await upload(["notes.md", "from Biology"], ["notes.md", "from Physics"]);
  assert.equal(saved("notes.md"), "from Biology");
  assert.equal(saved("notes (2).md"), "from Physics");
});

test("uploading the exact same file again adds nothing", async () => {
  await upload(["notes.md", "first"], ["notes.md", "second"]);
  const again = await upload(["notes.md", "second"]);
  assert.deepEqual(again.duplicates, ["notes (2).md"]);
  assert.deepEqual(again.renamed, []);
  assert.equal(readdirSync(uploads).length, 2);
});

test("names that differ only in capitals do not replace each other", async () => {
  await upload(["Notes.md", "first"], ["notes.md", "second"]);
  const contents = readdirSync(uploads).map(saved).sort();
  assert.deepEqual(contents, ["first", "second"]);
});

// ───────── unplugged drives ─────────

test("an unplugged drive keeps its files and ticks", async () => {
  await linkDrive();
  await untick("private.md");
  renameSync(drive, `${drive}-unplugged`);

  const result = await rescan();
  assert.equal(result.removed, 0);
  assert.deepEqual(result.unavailable, ["Drive"]);
  await upload(["other.md", "an upload rescans too"]);
  assert.deepEqual(await ticks(), {
    "cells.md": true,
    "private.md": false,
    "other.md": true,
  });
  const linked = (await library()).roots.find((r: any) => r.kind === "linked");
  assert.equal(linked.available, false);

  renameSync(`${drive}-unplugged`, drive);
  const back = await rescan();
  assert.deepEqual(back.unavailable, []);
  assert.equal(back.removed, 0);
  assert.equal((await ticks())["private.md"], false);
});

test("a file deleted from a connected folder is still removed", async () => {
  await linkDrive();
  rmSync(join(drive, "week1"), { recursive: true });
  assert.equal((await rescan()).removed, 1);
  assert.deepEqual(await ticks(), { "cells.md": true });
});

test("a subfolder that cannot be read keeps its files", async () => {
  await linkDrive();
  chmodSync(join(drive, "week1"), 0o000);
  try {
    assert.equal((await rescan()).removed, 0);
    assert.deepEqual(await ticks(), { "cells.md": true, "private.md": true });
  } finally {
    chmodSync(join(drive, "week1"), 0o755);
  }
});

test("an unplugged folder can still be unlinked", async () => {
  await linkDrive();
  renameSync(drive, `${drive}-unplugged`);
  const linked = (await library()).roots.find((r: any) => r.kind === "linked");
  await call(`/${BOOK}/folders/${linked.id}`, { method: "DELETE" });
  assert.deepEqual(await ticks(), {});
});

test("agents can search a PDF's text while its drive is unplugged", async () => {
  writeFileSync(join(drive, "slides.pdf"), makePdf(["OSMOSIS"]));
  await linkDrive();
  renameSync(drive, `${drive}-unplugged`);
  await prepareWorkspace(BOOK, workspaceDirFor(BOOK));
  const text = join(workspaceDirFor(BOOK), "text", "Drive", "slides.pdf.md");
  assert.ok(existsSync(text));
  assert.match(readFileSync(text, "utf8"), /OSMOSIS/);
});

// ───────── opening files ─────────

test("files open whatever characters are in their name", async () => {
  const names = [
    "Лекция 1.pdf",
    "Week 1 — Cells.pdf",
    "生物学.pdf",
    "e\u0301tude.pdf",
    "it's (final) 100%*.pdf",
    'a "quoted" name.pdf',
    "plain.pdf",
  ];
  const pdf = makePdf(["hello"]);
  mkdirSync(uploads, { recursive: true });
  for (const name of names) writeFileSync(join(uploads, name), pdf);
  await rescan();

  const { files } = await library();
  assert.equal(files.length, names.length);
  for (const name of names) {
    const doc = getDb()
      .select()
      .from(schema.documents)
      .where(eq(schema.documents.name, name))
      .get();
    assert.ok(doc, name);
    const res = await libraryRoute.request(`/file/${doc.id}`);
    assert.equal(res.status, 200, name);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), Buffer.from(pdf));
    const header = res.headers.get("Content-Disposition")!;
    const encoded = header.match(/^inline; filename="[^"]*"; filename\*=UTF-8''([^'()*\s]+)$/);
    assert.ok(encoded, header);
    assert.equal(decodeURIComponent(encoded[1]), name);
  }
});
