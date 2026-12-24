import assert from "node:assert/strict";
import { test } from "node:test";

import { outsideArchive } from "../main/services/runtime.js";

test("programs are started from outside the packed app file", () => {
  assert.equal(
    outsideArchive("/Applications/OpenBook.app/Contents/Resources/app.asar/node_modules/x/claude"),
    "/Applications/OpenBook.app/Contents/Resources/app.asar.unpacked/node_modules/x/claude",
  );
  assert.equal(
    outsideArchive("C:\\OpenBook\\resources\\app.asar\\node_modules\\x\\codex.exe"),
    "C:\\OpenBook\\resources\\app.asar.unpacked\\node_modules\\x\\codex.exe",
  );
  // already outside, or running from the code: left alone
  for (const path of [
    "/A/Resources/app.asar.unpacked/node_modules/x/claude",
    "/Users/me/openbook/node_modules/x/claude",
  ]) {
    assert.equal(outsideArchive(path), path);
  }
});
