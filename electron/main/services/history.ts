import { and, desc, eq, ne, sql } from "drizzle-orm";

import { getDb, schema } from "../db/index.js";
import type { ChatMessage } from "./providers/types.js";

/**
 * The chat so far, from our own database. This is the only memory any model
 * has: Claude and Codex are run without saving their own copy, so a chat reads
 * the same whichever of them answers next, and clearing it really clears it.
 */

/**
 * The whole chat travels with every question, so it needs a limit. Roughly
 * 15,000 tokens: a long study session, without eating the student's allowance.
 */
const MAX_CHARS = 60_000;
/** More rows than ever fit, so a huge chat is not loaded to be thrown away. */
const MAX_MESSAGES = 200;

/**
 * Recent messages, oldest first. `currentId` is the question being asked now:
 * on a retry it is already saved, and must not appear as its own history.
 */
export async function recentChat(
  openbookId: string,
  currentId = "",
): Promise<ChatMessage[]> {
  const rows = await getDb()
    .select({
      role: schema.messages.role,
      content: schema.messages.content,
      tools: schema.messages.tools,
    })
    .from(schema.messages)
    .where(
      and(
        eq(schema.messages.openbookId, openbookId),
        ne(schema.messages.id, currentId),
        ne(schema.messages.content, ""),
      ),
    )
    // rowid settles messages saved in the same millisecond
    .orderBy(desc(schema.messages.createdAt), desc(sql`rowid`))
    .limit(MAX_MESSAGES);

  const kept: ChatMessage[] = [];
  let room = MAX_CHARS;
  for (const { role, content, tools } of rows) {
    if (content.length > room) {
      // the latest message always counts, even if only its start fits
      if (!kept.length) kept.push({ role, content: content.slice(0, room), tools });
      break;
    }
    room -= content.length;
    kept.push({ role, content, tools });
  }
  kept.reverse();

  // some models refuse a chat that opens with their own reply
  while (kept.length > 1 && kept[0].role === "assistant") kept.shift();
  return kept;
}
