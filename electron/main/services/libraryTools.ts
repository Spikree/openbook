import { and, asc, eq, inArray } from "drizzle-orm";

import { getDb, schema } from "../db/index.js";
import { libraryScope } from "./scope.js";

/**
 * Read-only tools that let any function-calling model browse the library the
 * way Claude Code does, without touching the filesystem at all: every tool
 * answers from the index (the chunks table), filtered to ticked files. There
 * is no path to traverse and nothing outside the library to reach, so unlike
 * the CLI agents, scope here is enforced rather than requested.
 */

export const LIBRARY_TOOLS = [
  {
    type: "function",
    function: {
      name: "list_files",
      description:
        "List every file in the student's library that you may use, with its type and number of pages.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "search_library",
      description:
        "Search the text of all library files. Returns matching passages with file path and page number. Use this first to find where a topic is covered.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Words or phrase to look for",
          },
          limit: {
            type: "integer",
            description: "Maximum passages to return (default 8)",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description:
        "Read pages of one library file. Pages are numbered from 1; files without real pages are split into numbered blocks.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "File path exactly as shown by list_files",
          },
          from_page: { type: "integer", description: "First page (default 1)" },
          to_page: {
            type: "integer",
            description: "Last page (default: as many as fit)",
          },
        },
        required: ["path"],
      },
    },
  },
] as const;

const MAX_READ_CHARS = 24_000;
const SNIPPET_CHARS = 320;

const terms = (q: string) =>
  [...new Set(q.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2))];

export async function runLibraryTool(
  openbookId: string,
  name: string,
  args: Record<string, unknown>,
): Promise<{ output: string; summary: string }> {
  const scope = await libraryScope(openbookId);
  const docs = scope.included;
  const byId = new Map(docs.map((d) => [d.id, d]));
  const db = getDb();

  if (name === "list_files") {
    const counts = new Map<string, number>();
    if (docs.length) {
      const rows = await db
        .select({ documentId: schema.chunks.documentId })
        .from(schema.chunks)
        .where(inArray(schema.chunks.documentId, docs.map((d) => d.id)));
      for (const r of rows) counts.set(r.documentId, (counts.get(r.documentId) ?? 0) + 1);
    }
    const lines = docs.map(
      (d) => `${d.relPath} (${d.kind}, ${counts.get(d.id) ?? 0} pages)`,
    );
    return {
      output: lines.length ? lines.join("\n") : "The library has no files in scope.",
      summary: "the library",
    };
  }

  if (name === "search_library") {
    const query = String(args.query ?? "");
    const limit = Math.min(Math.max(Number(args.limit) || 8, 1), 20);
    const wanted = terms(query);
    if (!wanted.length || !docs.length) {
      return { output: "No matches.", summary: `"${query}"` };
    }

    const rows = await db
      .select()
      .from(schema.chunks)
      .where(inArray(schema.chunks.documentId, docs.map((d) => d.id)));

    const scored = rows
      .map((r) => {
        const text = r.content.toLowerCase();
        const hits = wanted.filter((t) => text.includes(t)).length;
        return { r, hits, text };
      })
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits)
      .slice(0, limit);

    const output = scored
      .map(({ r, text }) => {
        const at = Math.max(
          0,
          Math.min(...wanted.map((t) => text.indexOf(t)).filter((i) => i >= 0)) - 80,
        );
        const snippet = r.content.slice(at, at + SNIPPET_CHARS).replace(/\s+/g, " ");
        return `[${byId.get(r.documentId)?.relPath} — Page ${r.pageNumber}] …${snippet}…`;
      })
      .join("\n\n");

    return { output: output || "No matches.", summary: `"${query}"` };
  }

  if (name === "read_file") {
    const path = String(args.path ?? "");
    const doc =
      docs.find((d) => d.relPath === path) ??
      docs.find((d) => d.name === path || d.relPath.endsWith(`/${path}`));
    if (!doc) {
      const excluded = scope.all.some((d) => d.relPath === path);
      return {
        output: excluded
          ? `${path} is not ticked by the student, so it is not available.`
          : `No file named ${path}. Call list_files to see what exists.`,
        summary: path,
      };
    }

    const pages = await db
      .select()
      .from(schema.chunks)
      .where(and(eq(schema.chunks.documentId, doc.id)))
      .orderBy(asc(schema.chunks.pageNumber));

    const from = Math.max(Number(args.from_page) || 1, 1);
    const to = Number(args.to_page) || Number.POSITIVE_INFINITY;
    let out = "";
    let lastPage = from - 1;
    for (const p of pages) {
      if (p.pageNumber < from || p.pageNumber > to) continue;
      const block = `<!-- page ${p.pageNumber} -->\n${p.content}\n\n`;
      if (out.length + block.length > MAX_READ_CHARS && out) break;
      out += block;
      lastPage = p.pageNumber;
    }
    const total = pages.length ? pages[pages.length - 1].pageNumber : 0;
    if (lastPage < Math.min(to, total)) {
      out += `[Stopped at page ${lastPage} of ${total}. Call read_file again with from_page=${lastPage + 1}.]`;
    }
    return { output: out || "That page range is empty.", summary: doc.relPath };
  }

  return { output: `Unknown tool ${name}`, summary: name };
}

export const LIBRARY_TOOL_GUIDANCE = `## Your tools

You cannot see the student's files directly. Use your tools:
- list_files — what is available
- search_library — find where a topic appears (use this first)
- read_file — read the pages you need

Search before answering. Never invent content that is not in the files.`;
