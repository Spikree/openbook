import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { paths } from "../main/paths.js";
import { providersRoute } from "../main/routes/providers.js";
import { activeProgram, isNewer } from "../main/services/runtime.js";
import {
  goBackToBuiltIn,
  isTooOld,
  tidyDownloads,
  type UpdateStatus,
} from "../main/services/updates.js";

// only Claude here: other test files run the real Codex at the same time
const home = join(paths.runtimes, "claude");
const DAY = 24 * 60 * 60_000;
const realFetch = globalThis.fetch;

/** A package like npm's, whose program is a script that says its version. */
function writePackage(dir: string, version: string) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version }));
  writeFileSync(join(dir, "claude"), `#!/bin/sh\necho "${version} (Claude Code)"\n`);
  chmodSync(join(dir, "claude"), 0o755);
}

/** Stand in for npm, offering `version` and saying when others came out. */
function fakeNpm(version: string, { damaged = false, releasedDaysAgo = 1 } = {}) {
  const dir = mkdtempSync(join(process.env.OPENBOOK_TEST_DATA!, "npm-"));
  writePackage(join(dir, "package"), version);
  // npm does not mark the program as runnable; that is up to the installer
  chmodSync(join(dir, "package", "claude"), 0o644);
  execFileSync("tar", ["-czf", join(dir, "p.tgz"), "-C", dir, "package"]);
  const tarball = readFileSync(join(dir, "p.tgz"));
  const integrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;

  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "HEAD") {
      const date = new Date(Date.now() - releasedDaysAgo * DAY).toUTCString();
      return new Response(null, { headers: { "Last-Modified": date } });
    }
    if (url.endsWith("/latest")) {
      return Response.json({ version, claudeCodeVersion: version });
    }
    if (url.endsWith(`/${version}`)) {
      return Response.json({ dist: { tarball: "https://npm.test/p.tgz", integrity, unpackedSize: 5 } });
    }
    assert.equal(url, "https://npm.test/p.tgz");
    return new Response(damaged ? tarball.subarray(1) : tarball);
  }) as typeof fetch;
}

async function status(): Promise<UpdateStatus> {
  const res = await providersRoute.request("/updates");
  const { programs } = (await res.json()) as { programs: UpdateStatus[] };
  return programs.find((p) => p.id === "claude")!;
}
async function update(): Promise<UpdateStatus> {
  const res = await providersRoute.request("/updates/claude", { method: "POST" });
  assert.equal(res.status, 200);
  for (let i = 0; i < 200; i++) {
    const now = await status();
    if (now.state === "idle") return now;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("the update never finished");
}

let clock = Date.now();
const realNow = Date.now;
beforeEach(async () => {
  await goBackToBuiltIn("claude"); // also forgets the last failure
  // each test an hour and more after the last, so the check is made afresh
  clock += 2 * 60 * 60_000;
  const offset = clock - realNow();
  Date.now = () => realNow() + offset;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  Date.now = realNow;
});

test("versions are compared as numbers", () => {
  assert.ok(isNewer("2.1.100", "2.1.99"));
  assert.ok(isNewer("0.10.0", "0.9.9"));
  assert.ok(!isNewer("2.1.99", "2.1.99"));
  assert.ok(!isNewer("2.1.98", "2.1.99"));
  assert.ok(!isNewer("9.0.0-alpha.1", "1.0.0"));
});

test("a version is too old after 60 days, never when its age is unknown", () => {
  const now = realNow();
  assert.ok(isTooOld(now - 61 * DAY, now));
  assert.ok(!isTooOld(now - 59 * DAY, now));
  assert.ok(!isTooOld(null, now));
});

test("the newer of the built-in and downloaded versions is used", () => {
  const builtIn = activeProgram("claude")!;
  assert.equal(builtIn.downloaded, false);
  writePackage(join(home, "0.0.1"), "0.0.1");
  assert.deepEqual(activeProgram("claude"), builtIn);
  writePackage(join(home, "99.0.9"), "99.0.9");
  writePackage(join(home, "99.0.10"), "99.0.10");
  assert.equal(activeProgram("claude")!.binary, join(home, "99.0.10", "claude"));
});

test("updating installs the new version, and it can be undone", async () => {
  fakeNpm("99.1.0");
  const before = await status();
  assert.equal(before.updateAvailable, true);
  assert.equal(before.latest, "99.1.0");
  assert.equal(before.canGoBack, false);

  const after = await update();
  assert.equal(after.error, null);
  assert.equal(after.installed, "99.1.0");
  assert.equal(after.updateAvailable, false);
  assert.equal(after.canGoBack, true);
  assert.deepEqual(readdirSync(home), ["99.1.0"]);

  const res = await providersRoute.request("/updates/claude", { method: "DELETE" });
  assert.equal(res.status, 200);
  assert.equal(activeProgram("claude")!.downloaded, false);
  assert.equal((await status()).installed, before.installed);
});

test("a damaged download is refused", async () => {
  fakeNpm("99.2.0", { damaged: true });
  const after = await update();
  assert.match(after.error!, /damaged/);
  assert.equal(activeProgram("claude")!.downloaded, false);
  assert.deepEqual(readdirSync(home), []);
});

test("the student is told only when their version is really old", async () => {
  fakeNpm("99.3.0", { releasedDaysAgo: 90 });
  writePackage(join(home, "98.0.0"), "98.0.0");
  assert.equal((await status()).tooOld, true);
  fakeNpm("99.3.0", { releasedDaysAgo: 5 });
  writePackage(join(home, "98.0.1"), "98.0.1");
  const recent = await status();
  assert.equal(recent.updateAvailable, true);
  assert.equal(recent.tooOld, false);
});

test("being offline is reported, and the current version keeps working", async () => {
  globalThis.fetch = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  const now = await status();
  assert.match(now.error!, /online/);
  assert.equal(now.updateAvailable, false);
  assert.equal(now.tooOld, false);
  assert.ok(now.installed);
});

test("startup removes old versions and unfinished downloads", async () => {
  writePackage(join(home, "99.0.0"), "99.0.0");
  writePackage(join(home, "99.0.1"), "99.0.1");
  mkdirSync(join(home, ".partial-x"));
  await tidyDownloads();
  assert.deepEqual(readdirSync(home), ["99.0.1"]);
  assert.ok(existsSync(activeProgram("claude")!.binary));
});

test("an unknown program is refused", async () => {
  const res = await providersRoute.request("/updates/other", { method: "POST" });
  assert.equal(res.status, 404);
});
