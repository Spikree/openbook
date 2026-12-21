import { asc, eq } from "drizzle-orm";

import { getDb, schema } from "../db/index.js";
import type { DocumentRow } from "../db/schema.js";

/**
 * Which files the student has ticked. How strictly this is honoured depends on
 * the provider:
 *
 * - Ollama and custom API providers only ever see material we hand them or
 *   that our own tools return, so unticked files are genuinely unreadable.
 * - Claude Code and Codex read the disk themselves, so for them the scope is
 *   an instruction (scopeNote), not an enforcement.
 */
export interface LibraryScope {
  all: DocumentRow[];
  included: DocumentRow[];
  hasExclusions: boolean;
}

export async function libraryScope(openbookId: string): Promise<LibraryScope> {
  const all = await getDb()
    .select()
    .from(schema.documents)
    .where(eq(schema.documents.openbookId, openbookId))
    .orderBy(asc(schema.documents.relPath));
  const included = all.filter((d) => !d.excluded);
  return { all, included, hasExclusions: included.length < all.length };
}

/**
 * Stated on every agent turn, not only when files are unticked: a resumed CLI
 * session remembers an earlier, narrower scope and would keep obeying it.
 */
export function scopeNote(scope: LibraryScope): string {
  if (!scope.hasExclusions) {
    return "[Scope: every file in the library is available for this request.]";
  }
  const list = scope.included.map((d) => `- ${d.relPath}`).join("\n");
  return `[Scope: the student has limited this request to the files below. Do not read, search or cite any other file, even if you used it earlier in this conversation.]\n${list}`;
}
