import { eq } from "drizzle-orm";

import { getDb, schema } from "../../db/index.js";
import { claudeProvider } from "./claude.js";
import { codexProvider } from "./codex.js";
import { ollamaProvider } from "./ollama.js";
import { createOpenAICompatibleProvider } from "./openaiCompatible.js";
import type { LLMProvider, ProviderId } from "./types.js";

const BUILT_IN: Record<string, LLMProvider> = {
  ollama: ollamaProvider,
  claude: claudeProvider,
  codex: codexProvider,
};

export const DEFAULT_PROVIDER: ProviderId = "claude";

/**
 * Built-ins are singletons; user-added endpoints are rebuilt from their row on
 * each request, so edits in Settings apply immediately.
 */
export async function getProvider(id: string | null | undefined): Promise<LLMProvider> {
  if (id?.startsWith("custom:")) {
    const [row] = await getDb()
      .select()
      .from(schema.customProviders)
      .where(eq(schema.customProviders.id, id.slice("custom:".length)));
    if (row) return createOpenAICompatibleProvider(row);
  }
  return BUILT_IN[id ?? ""] ?? BUILT_IN[DEFAULT_PROVIDER];
}

export async function allProviders(): Promise<LLMProvider[]> {
  const rows = await getDb().select().from(schema.customProviders);
  return [...Object.values(BUILT_IN), ...rows.map(createOpenAICompatibleProvider)];
}

export * from "./types.js";
