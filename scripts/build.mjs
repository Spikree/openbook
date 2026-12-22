import { build } from "esbuild";
import { rmSync } from "node:fs";

const dev = process.argv.includes("--dev");

rmSync("dist", { recursive: true, force: true });

const shared = {
  bundle: true,
  platform: "node",
  // Electron 44 ships Node 22
  target: "node22",
  sourcemap: dev,
  minify: !dev,
  logLevel: "info",
};

await Promise.all([
  // CJS, not ESM: Electron's built-in `electron` module is CJS and exposes no
  // named ESM exports, so `import { app } from "electron"` fails at runtime in
  // an ESM bundle. better-sqlite3 stays external so Node loads its .node addon.
  build({
    ...shared,
    entryPoints: ["electron/main/index.ts"],
    outfile: "dist/main/index.cjs",
    format: "cjs",
    external: [
      "electron",
      "better-sqlite3",
      // ESM, and uses createRequire(import.meta.url) to locate its own
      // vendored Claude Code binary — bundling it into CJS breaks both
      "@anthropic-ai/claude-agent-sdk",
    ],
  }),
  // Read-aloud runs in a worker thread (services/tts/worker.ts), loaded by
  // path beside index.cjs. Kokoro and transformers are ESM with native
  // onnxruntime underneath, so they stay external like the Agent SDK.
  build({
    ...shared,
    entryPoints: ["electron/main/services/tts/worker.ts"],
    outfile: "dist/main/tts-worker.cjs",
    format: "cjs",
    external: ["kokoro-js", "@huggingface/transformers", "onnxruntime-node"],
  }),
  // Draws PDF pages for the agents, in a worker for the same reason.
  build({
    ...shared,
    entryPoints: ["electron/main/services/pages/worker.ts"],
    outfile: "dist/main/page-worker.cjs",
    format: "cjs",
    external: ["pdfjs-dist", "@napi-rs/canvas"],
  }),
  // Preload must be CJS: Electron only allows ESM preload with sandbox off.
  build({
    ...shared,
    entryPoints: ["electron/preload/index.ts"],
    outfile: "dist/preload/index.cjs",
    format: "cjs",
    external: ["electron"],
  }),
]);
