import { serve, type ServerType } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";

import { aiRoute } from "./routes/ai.js";
import { libraryRoute } from "./routes/library.js";
import { notesRoute } from "./routes/notes.js";
import { openbooksRoute } from "./routes/openbooks.js";
import { providersRoute } from "./routes/providers.js";
import { studyRoute } from "./routes/study.js";
import { ttsRoute } from "./routes/tts.js";
import { handleToolRequest, setToolOrigin } from "./services/agentTools.js";

export interface ServerHandle {
  port: number;
  token: string;
  close: () => Promise<void>;
}

/**
 * A loopback HTTP server rather than IPC, so the renderer's existing fetch +
 * SSE client works unchanged and `npm run dev` still works in a plain browser.
 *
 * Any page in any browser can reach 127.0.0.1, so every request must carry a
 * token minted fresh each launch and handed to the renderer via preload.
 */
export async function startServer(rendererDir: string): Promise<ServerHandle> {
  // Fixed values in dev let a plain browser at :5173 talk to this server;
  // in production both are unpredictable per launch.
  const token = process.env.OPENBOOK_TOKEN || randomBytes(32).toString("hex");
  const requestedPort = Number(process.env.OPENBOOK_PORT ?? 0);
  const app = new Hono();

  app.use(
    "*",
    cors({
      origin: (o) => o ?? "*",
      allowHeaders: ["Content-Type", "X-OpenBook-Token"],
      allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    }),
  );

  app.get("/health", (c) => c.json({ status: "ok" }));

  app.use("/api/*", async (c, next) => {
    // the PDF viewer and note download are plain navigations that cannot set
    // headers, so they carry the token as a query param instead.
    const provided =
      c.req.header("X-OpenBook-Token") ?? c.req.query("token") ?? "";
    if (provided !== token) {
      throw new HTTPException(401, { message: "Unauthorised" });
    }
    await next();
  });

  app.route("/api/openbooks", openbooksRoute);
  app.route("/api/library", libraryRoute);
  app.route("/api/notes", notesRoute);
  app.route("/api/study", studyRoute);
  app.route("/api/tts", ttsRoute);
  app.route("/api/ai", aiRoute);
  app.route("/api/providers", providersRoute);

  // Codex's PDF page tool. Outside /api because it has its own short-lived
  // tokens: an agent must never hold the one that opens the whole app.
  app.all("/mcp", (c) => handleToolRequest(c.req.raw));

  // The renderer is served from this same origin so that TanStack Router's
  // history-based routing works — a file:// SPA breaks on deep links.
  /**
   * Caching. index.html must never be cached: it names the current hashed
   * bundle, and a cached copy kept loading an old build after rebuilds (the
   * dev port is fixed, so old cache entries match). Hashed assets are the
   * opposite — a new build gets new filenames, so they can be cached forever.
   */
  app.use("/*", async (c, next) => {
    await next();
    if (c.req.path.startsWith("/api/")) return;
    if (c.req.path.startsWith("/assets/") && c.res.status === 200) {
      c.header("Cache-Control", "public, max-age=31536000, immutable");
    } else {
      c.header("Cache-Control", "no-store");
    }
  });

  app.use(
    "/*",
    serveStatic({ root: relative(process.cwd(), rendererDir) || "." }),
  );

  // SPA fallback: any unmatched non-API path renders the app shell. Unmatched
  // /api paths must still 404 as JSON, or a typo'd endpoint looks like it
  // returned a page.
  app.get("/*", (c) => {
    if (c.req.path.startsWith("/api/")) {
      return c.json({ detail: "Not found" }, 404);
    }
    // a missing bundle file must 404, not quietly return the HTML shell
    if (c.req.path.startsWith("/assets/")) {
      return c.text("Not found", 404);
    }
    try {
      return c.html(readFileSync(join(rendererDir, "index.html"), "utf8"));
    } catch {
      return c.text("Renderer not built — run `npm run build:renderer`", 500);
    }
  });

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      return c.json({ detail: err.message }, err.status);
    }
    console.error("[server]", err);
    return c.json({ detail: (err as Error).message }, 500);
  });

  /**
   * FastAPI tolerated collection URLs with a trailing slash by redirecting;
   * the renderer still sends `/api/openbooks/`. Hono treats that as a distinct
   * path and 404s, and a 301 would turn the POSTs into GETs — so normalise the
   * path before routing instead.
   */
  const fetchHandler = (request: Request, ...rest: unknown[]) => {
    const url = new URL(request.url);
    if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
      url.pathname = url.pathname.replace(/\/+$/, "");
      const rewritten = new Request(url, {
        method: request.method,
        headers: request.headers,
        body: request.body,
        // required by undici whenever a streaming body is passed through
        duplex: "half",
      } as RequestInit);
      return (app.fetch as any)(rewritten, ...rest);
    }
    return (app.fetch as any)(request, ...rest);
  };

  const server: ServerType = await new Promise((resolve) => {
    // port 0 = let the OS pick a free one, so two instances never collide
    const s = serve(
      { fetch: fetchHandler, hostname: "127.0.0.1", port: requestedPort },
      () => resolve(s),
    );
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to bind loopback server");
  }
  setToolOrigin(`http://127.0.0.1:${address.port}`);

  return {
    port: address.port,
    token,
    close: () =>
      new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
  };
}
