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
