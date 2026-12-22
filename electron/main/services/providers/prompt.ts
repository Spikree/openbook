import type { ChatRequest } from "./types.js";

/**
 * When there is no resumable CLI session (first turn, or the CLI has since
 * dropped it) the prior conversation has to travel in the prompt instead.
 */
export function promptWithHistory(req: ChatRequest): string {
  if (req.sessionId || !req.history.length) return req.message;

  const transcript = req.history
    .slice(-10)
    .map((m) => `${m.role === "user" ? "Student" : "You"}: ${m.content}`)
    .join("\n\n");

  return `Earlier in this conversation:\n\n${transcript}\n\n---\n\nStudent: ${req.message}`;
}

/** "week3.pdf, page 4" — for the tool trace, whichever agent asked. */
export function describePage(input: Record<string, unknown>): string {
  const name = String(input.file ?? "").split("/").pop();
  return `${name}, page ${input.page}`;
}
