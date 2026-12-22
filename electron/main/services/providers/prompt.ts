import type { ChatMessage, ChatRequest } from "./types.js";

/** Enough to find the material again without repeating a long search. */
const MAX_FILES_NAMED = 10;

/**
 * An agent remembers nothing between questions, including the files it read,
 * so each earlier answer says what was opened to write it.
 */
function speaker(m: ChatMessage): string {
  if (m.role === "user") return "Student";
  const opened = (m.tools ?? [])
    .filter((t) => (t.name === "Read" || t.name === "ViewPage") && t.summary)
    .map((t) => t.summary.replace(/\s+/g, " "));
  const files = [...new Set(opened)].slice(0, MAX_FILES_NAMED);
  return files.length ? `You (after opening: ${files.join("; ")})` : "You";
}

/** Claude and Codex take one prompt per run, so the chat travels inside it. */
export function promptWithHistory(req: ChatRequest): string {
  if (!req.history.length) return req.message;

  const transcript = req.history
    .map((m) => `${speaker(m)}: ${m.content}`)
    .join("\n\n");

  return `Earlier in this conversation (open a file again if you need what was in it):\n\n${transcript}\n\n---\n\nStudent: ${req.message}`;
}

/** "week3.pdf, page 4" — for the tool trace, whichever agent asked. */
export function describePage(input: Record<string, unknown>): string {
  const name = String(input.file ?? "").split("/").pop();
  return `${name}, page ${input.page}`;
}
