import { spawn } from "node:child_process";
import { once } from "node:events";
import electron from "electron";

const PORT = process.env.OPENBOOK_PORT ?? "8123";
const TOKEN = process.env.OPENBOOK_TOKEN ?? "dev-token";
const VITE_URL = process.env.OPENBOOK_DEV_SERVER_URL ?? "http://localhost:5173";

const children = [];
const run = (cmd, args, opts = {}) => {
  const child = spawn(cmd, args, { stdio: "inherit", ...opts });
  children.push(child);
  return child;
};

const shutdown = () => {
  for (const c of children) if (!c.killed) c.kill("SIGTERM");
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("exit", shutdown);

// renderer dev server, with the loopback API details baked in so the app also
// works when opened directly in a browser at :5173
run("npm", ["--prefix", "openbook-frontend", "run", "dev"], {
  env: {
    ...process.env,
    VITE_API_URL: `http://127.0.0.1:${PORT}/api`,
    VITE_API_TOKEN: TOKEN,
  },
});

await waitForServer(VITE_URL);

const electronEnv = {
  ...process.env,
  OPENBOOK_PORT: PORT,
  OPENBOOK_TOKEN: TOKEN,
  OPENBOOK_DEV_SERVER_URL: VITE_URL,
};
// Electron-based terminals (VS Code, Claude Code) export this, which makes the
// electron binary boot as plain Node — `require("electron")` then returns a
// path string and `app` is undefined.
delete electronEnv.ELECTRON_RUN_AS_NODE;

const app = run(electron, ["."], { env: electronEnv });
const [code] = await once(app, "exit");
shutdown();
process.exit(code ?? 0);

async function waitForServer(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw new Error(`Vite dev server did not start at ${url}`);
}
