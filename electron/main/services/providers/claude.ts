import { mkdir } from "node:fs/promises";
import type {
  EffortLevel,
  query as QueryFn,
} from "@anthropic-ai/claude-agent-sdk";

import { paths } from "../../paths.js";
import {
  createToolServer,
  TOOL_SERVER,
  VIEW_PAGE_TOOL,
} from "../agentTools.js";
import { claudeRuntimeStatus } from "../runtime.js";
import { describePage, promptWithHistory } from "./prompt.js";

/**
 * The SDK is ESM. esbuild would turn a normal `import()` in a CJS bundle into
 * `require()`, which cannot load it — so the import is hidden behind a
 * constructed function that the bundler leaves alone.
 */
const importSdk = new Function(
  'return import("@anthropic-ai/claude-agent-sdk")',
) as () => Promise<{ query: typeof QueryFn }>;

let sdk: { query: typeof QueryFn } | null = null;

async function query(...args: Parameters<typeof QueryFn>) {
  sdk ??= await importSdk();
  return sdk.query(...args);
}
import type {
  AgentEvent,
  ChatRequest,
  GenerateRequest,
  LLMProvider,
  ModelInfo,
  ProviderRequest,
  ProviderStatus,
} from "./types.js";

const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/**
 * Anthropic requires 30-day data retention for Fable-tier models (they are
 * not offered under zero data retention). Matched by id so it also covers
 * versions the runtime adds later.
 */
const retentionNotice = (id: string) =>
  /^claude-(fable|mythos)-/.test(id)
    ? "Requires 30-day data retention — Anthropic keeps these requests for 30 days"
    : undefined;

/**
 * Used only when the runtime cannot be asked (not installed, or the probe
 * failed). A snapshot of what Agent SDK 0.3.357 reported on 2026-12-24 — the
 * live list can differ by account, which is why it is normally asked for.
 */
const FALLBACK_MODELS: ModelInfo[] = [
  { id: "claude-opus-5-6", label: "Claude Opus 5.6", efforts: EFFORTS },
  { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", efforts: EFFORTS },
  {
    id: "claude-fable-5-2",
    label: "Claude Fable 5.2",
    efforts: EFFORTS,
    dataNotice: retentionNotice("claude-fable-5-2"),
  },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", efforts: EFFORTS },
];

const DEFAULT_MODEL = "claude-sonnet-5-6";

/** "claude-opus-5-5" → "Claude Opus 5.5"; drops date and context suffixes. */
function labelFor(id: string): string {
  const bare = id
    .replace(/\[.*\]$/, "")
    .replace(/^claude-/, "")
    .replace(/-\d{8}$/, "");
  const [family, ...version] = bare.split("-");
  if (!family) return id;
  return `Claude ${family[0].toUpperCase()}${family.slice(1)} ${version.join(".")}`.trim();
}

/** Per program file, so an updated Claude is asked again. */
let modelCache: { binary: string | null; models: ModelInfo[] } | null = null;

/**
 * The model list comes from the Claude Code runtime itself, so it follows SDK
 * updates instead of going stale in this file. A prompt stream that never
 * yields opens a session without starting a turn — no API call is made.
 */
async function listModels(): Promise<ModelInfo[]> {
  const runtime = claudeRuntimeStatus();
  const binary = runtime.executablePath;
  if (modelCache?.binary === binary) return modelCache.models;
  if (!runtime.installed) return FALLBACK_MODELS;

  let release = () => {};
  const idle = (async function* () {
    await new Promise<void>((resolve) => (release = resolve));
  })() as AsyncIterable<never>;

  try {
    await mkdir(paths.empty, { recursive: true });
    const q = await query({
      prompt: idle,
      options: {
        // Claude looks through the folder it starts in. Without one it gets the
        // app's own, which is the whole disk when opened from Finder, and macOS
        // asks the student for access to their music, downloads and so on.
        cwd: paths.empty,
        settingSources: [],
        tools: [],
        persistSession: false,
        ...(runtime.executablePath
          ? { pathToClaudeCodeExecutable: runtime.executablePath }
          : {}),
      },
    });
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("timed out")), 20_000),
    );
    const reported = await Promise.race([q.supportedModels(), timeout]);
    release();
    q.close();

    const seen = new Set<string>();
    const models: ModelInfo[] = [];
    for (const m of reported) {
      // aliases ("opus", "default") resolve to a real id; full ids may carry
      // a context suffix like [1m] that must be passed through unchanged
      const resolved = m.resolvedModel ?? m.value;
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      models.push({
        id: m.value.startsWith("claude-") ? m.value : resolved,
        label: labelFor(resolved),
        ...(m.supportsEffort && m.supportedEffortLevels?.length
          ? { efforts: m.supportedEffortLevels }
          : {}),
        ...(retentionNotice(resolved)
          ? { dataNotice: retentionNotice(resolved) }
          : {}),
      });
    }
    if (models.length) modelCache = { binary, models };
    return models.length ? models : FALLBACK_MODELS;
  } catch (err) {
    release();
    console.warn("[claude] could not list models:", (err as Error).message);
    return FALLBACK_MODELS;
  }
}

/**
 * Read-only by construction. `tools` is the base tool set — not `allowedTools`,
 * which only auto-approves. A study assistant has no business writing files or
 * running shell commands, so Bash/Write/Edit simply do not exist for it.
 * Web tools exist only for a request the student allowed the internet on.
 *
 * The file tools must never be listed in `allowedTools`: approving them by name
 * approves them for every path on the computer.
 */
const READ_ONLY_TOOLS = ["Read", "Grep", "Glob"];
const WEB_TOOLS = ["WebSearch", "WebFetch"];

const isEffort = (e: string | null | undefined): e is EffortLevel =>
  !!e && EFFORTS.includes(e);

function optionsFor(req: ProviderRequest) {
  const runtime = claudeRuntimeStatus();
  const web = req.allowWeb ? WEB_TOOLS : [];
  return {
    // the private folder: the ticked files and nothing else
    cwd: req.workspaceDir,
    tools: [...READ_ONLY_TOOLS, ...web],
    allowedTools: [...web, `mcp__${TOOL_SERVER}__${VIEW_PAGE_TOOL}`],
    // the lock: reads outside cwd are refused, following symlinks, and anything
    // not approved above is denied rather than waiting on a prompt nobody sees
    permissionMode: "dontAsk" as const,
    settings: { permissions: { blockReadsOutsideWorkingDirectories: true } },
    // the way every version understands, so an older Claude cannot miss the lock
    settingsDelivery: "argv" as const,
    mcpServers: {
      [TOOL_SERVER]: {
        type: "sdk" as const,
        name: TOOL_SERVER,
        instance: createToolServer(req.openbookId, req.workspaceDir),
      },
    },
    // without this the student's own claude.ai connectors are offered too
    strictMcpConfig: true,
    // the runtime downgrades a level the model does not support
    ...(isEffort(req.effort) ? { effort: req.effort } : {}),
    // load CLAUDE.md from the workspace without inheriting the user's own
    // global Claude Code config into a study session
    settingSources: ["project" as const],
    model: req.model || DEFAULT_MODEL,
    ...(runtime.executablePath
      ? { pathToClaudeCodeExecutable: runtime.executablePath }
      : {}),
    // our database is the only copy of the chat; see history.ts
    persistSession: false,
    ...(req.signal ? { abortController: toController(req.signal) } : {}),
  };
}

function toController(signal: AbortSignal): AbortController {
  const controller = new AbortController();
  if (signal.aborted) controller.abort();
  else signal.addEventListener("abort", () => controller.abort(), { once: true });
  return controller;
}

/** A short, human phrase for what the agent is doing right now. */
function describeTool(name: string, input: Record<string, unknown>): string {
  const file = (input.file_path ?? input.path) as string | undefined;
  const pattern = input.pattern as string | undefined;

  if (name.endsWith(VIEW_PAGE_TOOL) && typeof input.file === "string")
    return describePage(input);
  if (name === "Read" && file) return file.split("/").slice(-2).join("/");
  if (name === "Grep" && pattern) return `"${pattern}"`;
  if (name === "Glob" && pattern) return pattern;
  if (name === "WebSearch" && typeof input.query === "string")
    return `"${input.query}"`;
  if (name === "WebFetch" && typeof input.url === "string") {
    try {
      return new URL(input.url).hostname;
    } catch {
      return input.url;
    }
  }
  return "";
}

export const claudeProvider: LLMProvider = {
  id: "claude",
  // reads its private folder itself via Grep/Glob/Read
  consumesContext: false,
  readsWorkspace: true,
  supportsWeb: true,

  async status(): Promise<ProviderStatus> {
    const runtime = claudeRuntimeStatus();
    return {
      id: "claude",
      label: "Claude Code",
      available: runtime.installed && runtime.authenticated,
      reason: runtime.reason,
      badge: "cloud",
      supportsWeb: true,
      models: await listModels(),
    };
  },

  async *streamChat(req: ChatRequest): AsyncGenerator<AgentEvent> {
    const runtime = claudeRuntimeStatus();
    if (!runtime.installed || !runtime.authenticated) {
      yield { type: "error", message: runtime.reason ?? "Claude Code unavailable" };
      return;
    }

    let full = "";

    try {
      const stream = await query({
        prompt: promptWithHistory(req),
        options: { ...optionsFor(req), includePartialMessages: true },
      });

      for await (const msg of stream) {
        // token-level deltas, so text appears as it is generated
        if (msg.type === "stream_event") {
          const event = msg.event as {
            type: string;
            delta?: { type?: string; text?: string };
          };
          if (
            event.type === "content_block_delta" &&
            event.delta?.type === "text_delta" &&
            event.delta.text
          ) {
            full += event.delta.text;
            yield { type: "text", delta: event.delta.text };
          }
          continue;
        }

        // surface file reads and searches so the student sees it working
        if (msg.type === "assistant") {
          for (const block of msg.message.content) {
            if (block.type === "tool_use") {
              yield {
                type: "tool",
                name: block.name.endsWith(VIEW_PAGE_TOOL) ? "ViewPage" : block.name,
                summary: describeTool(
                  block.name,
                  block.input as Record<string, unknown>,
                ),
              };
            }
          }
          continue;
        }

        if (msg.type === "result") {
          if (msg.subtype === "success") {
            // if partial streaming produced nothing, fall back to the result
            if (!full) full = msg.result;
            yield {
              type: "done",
              full,
              costUsd: msg.total_cost_usd,
            };
          } else {
            yield {
              type: "error",
              message:
                "Claude Code could not complete that request. Please try again.",
            };
          }
          return;
        }
      }

      // stream ended without a result message
      yield { type: "done", full };
    } catch (err) {
      yield { type: "error", message: (err as Error).message };
    }
  },

  async generate(req: GenerateRequest): Promise<string> {
    const runtime = claudeRuntimeStatus();
    if (!runtime.installed || !runtime.authenticated) {
      throw new Error(runtime.reason ?? "Claude Code unavailable");
    }

    let out = "";
    const stream = await query({
      prompt: req.prompt,
      options: optionsFor(req),
    });

    for await (const msg of stream) {
      if (msg.type === "result") {
        if (msg.subtype !== "success") {
          throw new Error("Claude Code could not complete that request");
        }
        out = msg.result;
      }
    }
    return out;
  },
};
