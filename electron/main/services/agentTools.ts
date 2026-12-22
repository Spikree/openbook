import { randomBytes } from "node:crypto";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";

import { boxFiles } from "./box.js";
import { drawPage } from "./pages/index.js";

/**
 * The one thing agents cannot do with files alone: look at a PDF page. Claude
 * gets this server in-process; Codex, a separate program, reaches the same
 * server over loopback with a token that only works for one OpenBook and only
 * while its turn is running.
 */

export const TOOL_SERVER = "openbook";
export const VIEW_PAGE_TOOL = "view_pdf_page";

const failure = (text: string) => ({
  isError: true,
  content: [{ type: "text" as const, text }],
});

export function createToolServer(openbookId: string, workspaceDir: string): McpServer {
  const server = new McpServer({ name: TOOL_SERVER, version: "1.0.0" });

  server.registerTool(
    VIEW_PAGE_TOOL,
    {
      description:
        "See one page of a PDF in the student's library as an image. Use it for diagrams, handwriting, equations and scanned pages.",
      inputSchema: {
        file: z.string().describe("The PDF's location exactly as shown in INDEX.md"),
        page: z.number().int().min(1).describe("Page number, starting at 1"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ file, page }) => {
      // Matched against the ticked files, never opened as a path, so there is
      // nothing to escape from.
      const pdfs = (await boxFiles(openbookId)).filter((f) => f.doc.kind === "pdf");
      const exact = pdfs.find((f) => f.libraryPath === file);
      const named = pdfs.filter((f) => f.doc.relPath === file || f.doc.name === file);
      const match = exact ?? (named.length === 1 ? named[0] : undefined);
      if (!match) {
        return failure(
          named.length > 1
            ? `Several PDFs are called ${file}. Use the location from INDEX.md.`
            : `No PDF at ${file}. INDEX.md lists what is available.`,
        );
      }

      const path = join(workspaceDir, match.libraryPath);
      if (!(await stat(path).catch(() => null))) {
        return failure(`${match.doc.relPath} cannot be opened right now.`);
      }
      try {
        const { jpeg, pageCount } = await drawPage(path, page);
        return {
          content: [
            {
              type: "text" as const,
              text: `${match.doc.relPath} — Page ${page} of ${pageCount}`,
            },
            { type: "image" as const, data: jpeg, mimeType: "image/jpeg" },
          ],
        };
      } catch (err) {
        return failure((err as Error).message);
      }
    },
  );

  return server;
}

// ───────── the loopback door for Codex ─────────

const grants = new Map<string, { openbookId: string; workspaceDir: string }>();
let origin: string | null = null;

/** Called once by the server, which only learns its port when it starts. */
export const setToolOrigin = (value: string) => (origin = value);

export function grantTools(openbookId: string, workspaceDir: string) {
  if (!origin) throw new Error("The local server has not started");
  const token = randomBytes(32).toString("hex");
  grants.set(token, { openbookId, workspaceDir });
  return { url: `${origin}/mcp`, token, revoke: () => void grants.delete(token) };
}

export async function handleToolRequest(request: Request): Promise<Response> {
  const token = request.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
  const grant = grants.get(token);
  if (!grant) return new Response("Unauthorised", { status: 401 });

  // stateless: each request gets its own server, so nothing outlives the turn
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await createToolServer(grant.openbookId, grant.workspaceDir).connect(transport);
  return transport.handleRequest(request);
}
