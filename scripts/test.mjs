import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import electron from "electron";

// Tests run in Electron's own Node, because better-sqlite3 is compiled for it.
// Bundles go in dist/test so that packages resolve from node_modules.
const out = "dist/test";
rmSync(out, { recursive: true, force: true });

const external = [
  "better-sqlite3",
  "@anthropic-ai/claude-agent-sdk",
  "pdfjs-dist",
  "@napi-rs/canvas",
];
const shared = { bundle: true, platform: "node", target: "node22", format: "cjs", external };

const tests = readdirSync("electron/test").filter((f) => f.endsWith(".test.ts"));
await build({
  ...shared,
  entryPoints: tests.map((f) => join("electron/test", f)),
  outdir: out,
  outExtension: { ".js": ".cjs" },
  alias: { electron: resolve("electron/test/electronStub.ts") },
});
await build({
  ...shared,
  entryPoints: ["electron/main/services/pages/worker.ts"],
  outfile: join(out, "page-worker.cjs"),
});

// not the temp folder: Codex is allowed to read that, so it would prove nothing
const data = mkdtempSync(join(homedir(), ".openbook-test-"));
try {
  const { status } = spawnSync(
    electron,
    ["--test", ...tests.map((f) => join(out, f.replace(/\.ts$/, ".cjs")))],
    {
      stdio: "inherit",
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", OPENBOOK_TEST_DATA: data },
    },
  );
  process.exitCode = status ?? 1;
} finally {
  rmSync(data, { recursive: true, force: true });
}
