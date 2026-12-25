import type { CustomProviderRow } from "../../db/schema.js";
import { LIBRARY_TOOL_GUIDANCE, LIBRARY_TOOLS, runLibraryTool } from "../libraryTools.js";
import { diagramPolicy, PERSONA } from "../prompts.js";
import { libraryScope } from "../scope.js";
import { selectContext } from "../retrieval.js";
import { decryptSecret } from "../secrets.js";
import type {
  AgentEvent,
  ChatRequest,
  GenerateRequest,
  LLMProvider,
  ModelInfo,
  ProviderRequest,
  ProviderStatus,
} from "./types.js";

/**
 * Any endpoint that speaks the OpenAI Chat Completions API: OpenRouter, OpenAI,
 * Groq, Together, Mistral, DeepSeek, LM Studio, llama.cpp, vLLM…
 *
 * Models that support function calling browse the library through our own
 * read-only tools (libraryTools.ts). Models that do not are detected on the
 * first failed request and fall back to pre-selected context, like Ollama.
 */

const MAX_TOOL_ROUNDS = 8;
const MODEL_CACHE_MS = 5 * 60_000;

type Message = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
};
type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

const modelCache = new Map<string, { at: number; models: ModelInfo[] }>();
/** endpoint+model pairs that rejected `tools` — skip straight to fallback */
const noToolSupport = new Set<string>();

const trimSlash = (url: string) => url.replace(/\/+$/, "");

function headers(apiKey: string | null): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    // OpenRouter uses these for attribution; other endpoints ignore them
    "X-Title": "OpenBook",
    "HTTP-Referer": "https://github.com/openbook",
  };
}

export async function fetchModels(
  baseUrl: string,
  apiKey: string | null,
): Promise<ModelInfo[]> {
  const res = await fetch(`${trimSlash(baseUrl)}/models`, {
    headers: headers(apiKey),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error("The API key was rejected");
  }
  if (!res.ok) throw new Error(`The endpoint returned ${res.status}`);
  const body = (await res.json()) as { data?: { id: string; name?: string }[] };
  return (body.data ?? [])
    .map((m) => ({ id: m.id, label: m.name ?? m.id }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * One streamed completion. Yields text deltas as they arrive and returns the
 * assembled assistant message, including any tool calls (whose arguments
 * arrive in fragments keyed by index).
 */
async function* streamCompletion(
  baseUrl: string,
  apiKey: string | null,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): AsyncGenerator<string, Message> {
  const res = await fetch(`${trimSlash(baseUrl)}/chat/completions`, {
    method: "POST",
    headers: headers(apiKey),
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    const err = new Error(
      `${res.status}: ${detail.slice(0, 300) || res.statusText}`,
    ) as Error & { status?: number; detail?: string };
    err.status = res.status;
    err.detail = detail;
    throw err;
  }

  let content = "";
  const calls: ToolCall[] = [];
  const decoder = new TextDecoder();
  let buffer = "";

  const reader = res.body!.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      const data = line.trim();
      if (!data.startsWith("data:")) continue;
      const payload = data.slice(5).trim();
      if (payload === "[DONE]") continue;

      let chunk: any;
      try {
        chunk = JSON.parse(payload);
      } catch {
        continue;
      }
      if (chunk.error) throw new Error(chunk.error.message ?? "Provider error");

      const delta = chunk.choices?.[0]?.delta ?? {};
      if (typeof delta.content === "string" && delta.content) {
        content += delta.content;
        yield delta.content;
      }
      for (const tc of delta.tool_calls ?? []) {
        const i = tc.index ?? 0;
        calls[i] ??= { id: "", type: "function", function: { name: "", arguments: "" } };
        if (tc.id) calls[i].id = tc.id;
        if (tc.function?.name) calls[i].function.name += tc.function.name;
        if (tc.function?.arguments) calls[i].function.arguments += tc.function.arguments;
      }
    }
  }

  const toolCalls = calls.filter(Boolean).map((c, i) => ({
    ...c,
    id: c.id || `call_${i}`,
  }));
  return {
    role: "assistant",
    content: content || null,
    ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
  };
}

/** Does this error mean "this model cannot do function calling"? */
const isToolRejection = (err: unknown) => {
  const e = err as { status?: number; detail?: string; message?: string };
  const text = `${e.detail ?? ""} ${e.message ?? ""}`.toLowerCase();
  return (
    (e.status === 400 || e.status === 404 || e.status === 422) &&
    /tool|function/.test(text)
  );
};

export function createOpenAICompatibleProvider(row: CustomProviderRow): LLMProvider {
  const id = `custom:${row.id}` as const;
  const apiKey = () => decryptSecret(row.apiKeyEncrypted);

  async function* runLoop(
    req: ProviderRequest,
    turns: Message[],
  ): AsyncGenerator<AgentEvent> {
    const model = req.model;
    if (!model) {
      yield { type: "error", message: `Choose a ${row.name} model first` };
      return;
    }
    const key = apiKey();
    const toolKey = `${row.id}:${model}`;
    const persona =
      req.diagrams === undefined
        ? PERSONA
        : `${PERSONA}\n\n${diagramPolicy(req.diagrams)}`;

    // fallback path for models without function calling
    const withContext = async (): Promise<Message[]> => {
      const scope = await libraryScope(req.openbookId);
      const context = await selectContext(req.openbookId, turns.at(-1)?.content ?? "", {
        documentIds: scope.hasExclusions ? scope.included.map((d) => d.id) : undefined,
      });
      return [
        { role: "system", content: `${persona}\n\nDOCUMENT CONTEXT:\n${context}` },
        ...turns,
      ];
    };

    let useTools = !noToolSupport.has(toolKey);
    let messages: Message[] = useTools
      ? [{ role: "system", content: `${persona}\n\n${LIBRARY_TOOL_GUIDANCE}` }, ...turns]
      : await withContext();

    let full = "";
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      // on the last round, withhold tools so the model has to answer
      const offerTools = useTools && round < MAX_TOOL_ROUNDS;
      let assistant: Message;
      try {
        const stream = streamCompletion(
          row.baseUrl,
          key,
          { model, messages, ...(offerTools ? { tools: LIBRARY_TOOLS } : {}) },
          req.signal,
        );
        while (true) {
          const next = await stream.next();
          if (next.done) {
            assistant = next.value;
            break;
          }
          full += next.value;
          yield { type: "text", delta: next.value };
        }
      } catch (err) {
        if (useTools && round === 0 && isToolRejection(err)) {
          noToolSupport.add(toolKey);
          useTools = false;
          messages = await withContext();
          round = -1; // restart without tools
          continue;
        }
        const e = err as { status?: number; message: string };
        yield {
          type: "error",
          message:
            e.status === 401 || e.status === 403
              ? `${row.name} rejected the API key — check it in Settings`
              : `${row.name}: ${e.message}`,
        };
        return;
      }

      if (!assistant!.tool_calls?.length) {
        yield { type: "done", full };
        return;
      }

      messages.push(assistant!);
      for (const call of assistant!.tool_calls) {
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(call.function.arguments || "{}");
        } catch {
          /* malformed arguments — run with none */
        }
        const { output, summary } = await runLibraryTool(
          req.openbookId,
          call.function.name,
          args,
        );
        yield {
          type: "tool",
          name:
            call.function.name === "read_file"
              ? "Read"
              : call.function.name === "list_files"
                ? "Glob"
                : "Grep",
          summary,
        };
        messages.push({ role: "tool", tool_call_id: call.id, content: output });
      }
      // text produced alongside tool calls was a preamble, not the answer
      full = "";
    }
    yield { type: "done", full };
  }

  return {
    id,
    // reads the library through our tools; the no-tools fallback builds its own
    consumesContext: false,
    // the Chat Completions API has no standard web search tool
    supportsWeb: false,

    async status(): Promise<ProviderStatus> {
      const base: Omit<ProviderStatus, "available" | "models"> = {
        id,
        label: row.name,
        badge: row.badge,
        supportsWeb: false,
      };
      const cached = modelCache.get(row.id);
      if (cached && Date.now() - cached.at < MODEL_CACHE_MS) {
        return { ...base, available: cached.models.length > 0, models: cached.models };
      }
      try {
        const models = await fetchModels(row.baseUrl, apiKey());
        modelCache.set(row.id, { at: Date.now(), models });
        return {
          ...base,
          available: models.length > 0,
          reason: models.length ? undefined : "The endpoint lists no models",
          models,
        };
      } catch (err) {
        return {
          ...base,
          available: false,
          reason: `Could not reach ${row.name}: ${(err as Error).message}`,
          models: [],
        };
      }
    },

    async *streamChat(req: ChatRequest): AsyncGenerator<AgentEvent> {
      const turns: Message[] = [
        ...req.history
          .filter((m) => m.role === "user" || m.role === "assistant")
          .map((m) => ({ role: m.role as "user" | "assistant", content: m.content })),
        { role: "user", content: req.message },
      ];
      yield* runLoop(req, turns);
    },

    async generate(req: GenerateRequest): Promise<string> {
      let out = "";
      for await (const e of runLoop(req, [{ role: "user", content: req.prompt }])) {
        if (e.type === "done") out = e.full;
        if (e.type === "error") throw new Error(e.message);
      }
      return out;
    },
  };
}

export const forgetModels = (providerRowId: string) => modelCache.delete(providerRowId);
