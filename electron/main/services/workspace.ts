import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asc, eq } from "drizzle-orm";

import { getDb, schema } from "../db/index.js";
import { PERSONA } from "./prompts.js";

/**
 * The agent's working directory. It deliberately does NOT contain the study
 * material — the library folders are granted as additional read roots instead,
 * so linked folders are read in place and never duplicated.
 *
 * What lives here is the stuff the agent needs that disk doesn't provide:
 * the persona and citation rules (as the instruction files both CLIs load
 * automatically), a manifest, and plaintext mirrors of formats Codex can't read.
 */

/**
 * Mirrors are named after the source file's relative path so that an agent
 * reading `text/lectures/week3.pdf.md` already knows the citation to use.
 * Naming them by document id cost an extra Grep on every question.
 */
export const mirrorRelPathFor = (relPath: string) => join("text", `${relPath}.md`);

export const mirrorAbsPath = (workspaceDir: string, mirrorRelPath: string) =>
  join(workspaceDir, mirrorRelPath);

const AGENT_INSTRUCTIONS = `${PERSONA}

## Your working directory

This directory is not the study material. It contains:

- \`INDEX.md\` — every file in the student's library, with its real path
- \`text/\` — plaintext extractions of PDFs and Word documents. Each mirrors
  the source file's path, so \`text/lectures/week3.pdf.md\` came from
  \`lectures/week3.pdf\`. Each carries \`<!-- page N -->\` markers.

The library folders themselves are readable directly. Prefer reading the
original file; fall back to \`text/\` when the original is a PDF or .docx you
cannot parse.

## Stay inside the library

Only read files in this directory and in the library folders listed in
INDEX.md. Never read, list or search anything else on this computer — the
student has not shared it with you. Never modify any file.

Each request states whether internet sources are allowed. Follow that line
for the request it arrives with, even if an earlier request said otherwise.

## Finding things

Use Grep and Glob across the library folders rather than reading every file.
The student's material may be large; search first, then read what matters.

## Citing

Cite inline, right after the sentence or bullet that uses the information —
never in a Sources list at the end. Use the file's path as shown in INDEX.md
and the page number from the \`<!-- page N -->\` marker nearest the text:

  Osmosis moves water across a membrane [lectures/week3.pdf — Page 12].

For files with no natural pages, the marker still gives a stable block number.
`;

/**
 * Both CLIs read their instruction file from the workspace on every run, but
 * the workspace is only rebuilt on (re)index — so a workspace made by an older
 * build would keep outdated rules. Called before each agent run; writes only
 * when the content actually changed.
 */
export function ensureInstructions(workspaceDir: string): void {
  mkdirSync(workspaceDir, { recursive: true });
  for (const name of ["CLAUDE.md", "AGENTS.md"]) {
    const file = join(workspaceDir, name);
    let current: string | null = null;
    try {
      current = readFileSync(file, "utf8");
    } catch {
      /* not written yet */
    }
    if (current !== AGENT_INSTRUCTIONS) writeFileSync(file, AGENT_INSTRUCTIONS);
  }
}

export async function writeWorkspace(
  openbookId: string,
  workspaceDir: string,
): Promise<void> {
  const db = getDb();

  mkdirSync(join(workspaceDir, "text"), { recursive: true });

  const roots = await db
    .select()
    .from(schema.libraryRoots)
    .where(eq(schema.libraryRoots.openbookId, openbookId));

  const docs = await db
    .select()
    .from(schema.documents)
    .where(eq(schema.documents.openbookId, openbookId))
    .orderBy(asc(schema.documents.relPath));

  // both CLIs auto-load their own convention; same content in each
  writeFileSync(join(workspaceDir, "CLAUDE.md"), AGENT_INSTRUCTIONS);
  writeFileSync(join(workspaceDir, "AGENTS.md"), AGENT_INSTRUCTIONS);

  const lines: string[] = [
    "# Library index",
    "",
    "Folders available to you:",
    "",
    ...roots.map((r) => `- \`${r.path}\`${r.kind === "managed" ? " (uploads)" : ""}`),
    "",
    `${docs.length} indexed file${docs.length === 1 ? "" : "s"}:`,
    "",
    "| File | Type | In scope | Full path | Mirror |",
    "| --- | --- | --- | --- | --- |",
  ];

  for (const d of docs) {
    const mirror = d.mirrorPath ? `\`${d.mirrorPath}\`` : "—";
    lines.push(
      `| \`${d.relPath}\` | ${d.kind} | ${d.excluded ? "no — unticked by the student" : "yes"} | \`${d.absPath}\` | ${mirror} |`,
    );
  }

  writeFileSync(join(workspaceDir, "INDEX.md"), lines.join("\n") + "\n");
}
