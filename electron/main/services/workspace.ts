import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { boxFiles, pruneBox, syncBox } from "./box.js";
import { refreshEdited } from "./indexer.js";
import { PERSONA } from "./prompts.js";

/**
 * The files that explain the agent's private folder to it: its rules (as the
 * instruction files both CLIs load automatically) and an index of what it can
 * read. The material itself is placed there by box.ts.
 */

const AGENT_INSTRUCTIONS = `${PERSONA}

## Your working directory

This directory holds everything the student has shared with you:

- \`INDEX.md\` — every file you can use, and where it is
- \`library/\` — the student's files, as copies. They are read-only.
- \`text/\` — the text of each PDF and Word document, with
  \`<!-- page N -->\` markers

Files outside this directory are blocked, so do not try to read them. If the
student asks about a file that is not in INDEX.md, tell them to tick it in the
library panel.

Each request states whether internet sources are allowed. Follow that line
for the request it arrives with, even if an earlier request said otherwise.

## Finding things

Search \`text/\` and \`library/\` rather than reading every file. The
student's material may be large; search first, then read what matters.

To see how a PDF page looks — diagrams, handwriting, equations, or a scan with
no text — use the \`view_pdf_page\` tool with the file's location from
INDEX.md and a page number.

## Citing

Cite inline, right after the sentence or bullet that uses the information —
never in a Sources list at the end. Use the name in the File column of INDEX.md,
not its location, and the page number from the \`<!-- page N -->\` marker
nearest the text:

  Osmosis moves water across a membrane [lectures/week3.pdf — Page 12].

For files with no natural pages, the marker still gives a stable block number.
`;

/**
 * Both CLIs read their instruction file from the workspace on every run, but
 * the workspace is only rebuilt on (re)index — so a workspace made by an older
 * build would keep outdated rules. Called before each agent run; writes only
 * when the content actually changed.
 */
function ensureInstructions(workspaceDir: string): void {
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

/** Rewrite the index and drop anything no longer ticked. */
export async function writeWorkspace(
  openbookId: string,
  workspaceDir: string,
): Promise<void> {
  ensureInstructions(workspaceDir);
  await pruneBox(openbookId, workspaceDir);

  const files = await boxFiles(openbookId);
  const lines = [
    "# Library index",
    "",
    `${files.length} file${files.length === 1 ? "" : "s"}:`,
    "",
    "| File | Type | Location | Text |",
    "| --- | --- | --- | --- |",
    ...files.map(
      ({ doc, libraryPath, textPath }) =>
        `| \`${doc.relPath}\` | ${doc.kind} | \`${libraryPath}\` | ${textPath ? `\`${textPath}\`` : "—"} |`,
    ),
  ];
  writeFileSync(join(workspaceDir, "INDEX.md"), lines.join("\n") + "\n");
}

/** Everything an agent needs in place before it runs. */
export async function prepareWorkspace(
  openbookId: string,
  workspaceDir: string,
): Promise<void> {
  await refreshEdited(openbookId);
  await writeWorkspace(openbookId, workspaceDir);
  await syncBox(openbookId, workspaceDir);
}
