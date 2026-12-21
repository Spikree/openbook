import { eq } from "drizzle-orm";

import { getDb, schema } from "../db/index.js";

/**
 * Ollama cannot browse a filesystem, so it needs material selected for it.
 * Previously every chunk of every selected document was concatenated into the
 * system prompt, which is what limitation.md is about — with a linked folder of
 * hundreds of files that is hopeless.
 *
 * The agent providers do not use any of this: they grep the folder themselves.
 */

/** ~16k token context, minus room for the prompt and the reply. */
const DEFAULT_BUDGET_CHARS = 40_000;
/** Stop any one file from crowding out the rest of the library. */
const MAX_CHUNKS_PER_DOCUMENT = 6;

const STOPWORDS = new Set([
  "the", "and", "for", "are", "but", "not", "you", "all", "can", "her", "was",
  "one", "our", "out", "his", "has", "had", "how", "its", "who", "did", "yes",
  "what", "when", "why", "this", "that", "with", "from", "they", "them", "then",
  "than", "have", "been", "were", "does", "into", "about", "explain", "tell",
]);

const tokenize = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));

interface ScoredChunk {
  documentId: string;
  pageNumber: number;
  content: string;
  score: number;
}

async function loadChunks(openbookId: string, documentIds?: string[]) {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.chunks)
    .where(eq(schema.chunks.openbookId, openbookId));

  if (documentIds?.length) {
    const allowed = new Set(documentIds);
    return rows.filter((r) => allowed.has(r.documentId));
  }
  return rows;
}

/**
 * Rank chunks by how much of the query they contain, then fill the budget
 * best-first while capping how much any single document contributes.
 */
export async function selectContext(
  openbookId: string,
  query: string,
  options: { documentIds?: string[]; budgetChars?: number } = {},
): Promise<string> {
  const budget = options.budgetChars ?? DEFAULT_BUDGET_CHARS;
  const rows = await loadChunks(openbookId, options.documentIds);
  if (!rows.length) return "";

  const db = getDb();
  const docs = await db
    .select()
    .from(schema.documents)
    .where(eq(schema.documents.openbookId, openbookId));
  const nameById = new Map(docs.map((d) => [d.id, d.relPath || d.name]));

  const terms = tokenize(query);

  let ranked: ScoredChunk[];
  if (terms.length) {
    const unique = [...new Set(terms)];
    ranked = rows
      .map((r) => {
        const haystack = r.content.toLowerCase();
        let score = 0;
        for (const term of unique) {
          // distinct terms matter more than repetition of one term
          const hits = haystack.split(term).length - 1;
          if (hits > 0) score += 1 + Math.min(hits, 5) * 0.2;
        }
        return {
          documentId: r.documentId,
          pageNumber: r.pageNumber,
          content: r.content,
          score,
        };
      })
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score);
  } else {
    ranked = [];
  }

  // No query, or nothing matched: fall back to an even spread so the model
  // still sees the shape of the material rather than nothing at all.
  if (!ranked.length) return spreadContext(rows, nameById, budget);

  const perDocument = new Map<string, number>();
  const picked: ScoredChunk[] = [];
  let used = 0;

  for (const chunk of ranked) {
    const count = perDocument.get(chunk.documentId) ?? 0;
    if (count >= MAX_CHUNKS_PER_DOCUMENT) continue;

    const cost = chunk.content.length + 80; // marker overhead
    if (used + cost > budget) continue;

    picked.push(chunk);
    perDocument.set(chunk.documentId, count + 1);
    used += cost;
  }

  // read in document order, not relevance order
  picked.sort(
    (a, b) =>
      a.documentId.localeCompare(b.documentId) || a.pageNumber - b.pageNumber,
  );

  return render(picked, nameById);
}

/** Round-robin across documents — used when there is no query to rank against. */
function spreadContext(
  rows: { documentId: string; pageNumber: number; content: string }[],
  nameById: Map<string, string>,
  budget: number,
): string {
  const byDocument = new Map<string, typeof rows>();
  for (const r of rows) {
    const list = byDocument.get(r.documentId) ?? [];
    list.push(r);
    byDocument.set(r.documentId, list);
  }
  for (const list of byDocument.values()) {
    list.sort((a, b) => a.pageNumber - b.pageNumber);
  }

  const picked: typeof rows = [];
  let used = 0;
  let round = 0;
  let addedThisRound = true;

  while (addedThisRound && used < budget) {
    addedThisRound = false;
    for (const list of byDocument.values()) {
      const chunk = list[round];
      if (!chunk) continue;
      const cost = chunk.content.length + 80;
      if (used + cost > budget) continue;
      picked.push(chunk);
      used += cost;
      addedThisRound = true;
    }
    round++;
  }

  picked.sort(
    (a, b) =>
      a.documentId.localeCompare(b.documentId) || a.pageNumber - b.pageNumber,
  );
  return render(picked, nameById);
}

const render = (
  chunks: { documentId: string; pageNumber: number; content: string }[],
  nameById: Map<string, string>,
): string =>
  chunks
    .map(
      (c) =>
        `\n[${nameById.get(c.documentId) ?? "Unknown Document"} — Page ${c.pageNumber}]\n${c.content}\n`,
    )
    .join("")
    .trim();
