import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { grantTools, TOOL_SERVER, VIEW_PAGE_TOOL } from "../agentTools.js";
import { SCRATCH_DIR } from "../box.js";
import { codexModels, codexRuntimeStatus } from "../runtime.js";
import { disableArgs, lockArgs, lockWorks } from "./codexLock.js";
import { describePage, promptWithHistory } from "./prompt.js";
import type {
  AgentEvent,
  ChatRequest,
  GenerateRequest,
  LLMProvider,
  ProviderRequest,
  ProviderStatus,
} from "./types.js";

/**
 * JSONL events from `codex exec --json`. Shapes taken from the type
 * definitions of @openai/codex-sdk at the same version as the CLI.
 */
type CodexItem =
  | { id: string; type: "agent_message"; text: string }
  | { id: string; type: "reasoning"; text: string }
  | {
      id: string;
      type: "command_execution";
      command: string;
      status: "in_progress" | "completed" | "failed";
    }
  | { id: string; type: string };

type CodexEvent =
  | { type: "thread.started"; thread_id: string }
  | { type: "turn.started" }
  | { type: "turn.completed"; usage: Record<string, number> }
  | { type: "turn.failed"; error: { message: string } }
  | { type: "item.started" | "item.updated" | "item.completed"; item: CodexItem }
  | { type: "error"; message: string };

/**
 * Global flags, placed before any `resume` subcommand — `exec resume` does not
 * accept -C itself. What its commands may touch is decided by codexLock.ts.
 */
function baseArgs(req: ProviderRequest): string[] {
  const args = [
    "exec",
    "--json",
    "--cd",
    req.workspaceDir,
    // the workspace is not a git repository
    "--skip-git-repo-check",
    // keep the user's own Codex setup (MCP servers, profiles, hooks) out of a
    // study session — the Claude side excludes user settings for the same reason
    "--ignore-user-config",
    "-c",
    'approval_policy="never"',
    // "live" is Codex's own search tool, run by OpenAI; the sandbox still
    // blocks network access from commands
    "-c",
    `web_search="${req.allowWeb ? "live" : "disabled"}"`,
  ];
  if (req.model) args.push("--model", req.model);
  // interpolated into a TOML value, so only a bare word is accepted
  if (req.effort && /^[a-z]+$/.test(req.effort)) {
    args.push("-c", `model_reasoning_effort="${req.effort}"`);
  }
  return args;
}

/** Name the command the way the UI's tool trace expects. */
function describeCommand(command: string): { name: string; summary: string } {
  // codex wraps commands as `bash -lc '<cmd>'`; show the inner command
  const inner = command.replace(/^(?:\/bin\/)?(?:ba|z)?sh -l?c\s+/, "").replace(/^['"]|['"]$/g, "");
  const short = inner.length > 80 ? `${inner.slice(0, 77)}...` : inner;

  if (/\b(rg|grep|ag)\b/.test(inner)) return { name: "Grep", summary: short };
  if (/\b(cat|sed|head|tail|nl|less)\b/.test(inner)) return { name: "Read", summary: short };
  if (/\b(ls|find|fd|tree)\b/.test(inner)) return { name: "Glob", summary: short };
  return { name: "Run", summary: short };
}

interface RunOptions {
  req: ProviderRequest;
  prompt: string;
  resumeId?: string | null;
  ephemeral?: boolean;
}

/**
 * Spawn one `codex exec` turn and yield its parsed events. The prompt goes over
 * stdin (`-`), which avoids argv length limits on long transcripts.
 */
async function* runCodex({
  req,
  prompt,
  resumeId,
  ephemeral,
}: RunOptions): AsyncGenerator<CodexEvent> {
  const runtime = codexRuntimeStatus();
  if (!runtime.executablePath) throw new Error(runtime.reason);

  // a folder per turn, so two turns on one OpenBook cannot disturb each other
  const scratchDir = join(req.workspaceDir, SCRATCH_DIR, randomUUID());
  await mkdir(scratchDir, { recursive: true });
  const tools = grantTools(req.openbookId, req.workspaceDir);

  const args = [
    ...baseArgs(req),
    ...lockArgs(runtime.executablePath, req.workspaceDir, scratchDir),
    ...(await disableArgs(runtime.executablePath)),
    "-c",
    `mcp_servers.${TOOL_SERVER}={url="${tools.url}",bearer_token_env_var="OPENBOOK_TOOLS",default_tools_approval_mode="approve"}`,
  ];
  if (ephemeral) args.push("--ephemeral");
  if (resumeId) args.push("resume", resumeId, "-");
  else args.push("-");

  const child = spawn(runtime.executablePath, args, {
    cwd: req.workspaceDir,
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      NO_COLOR: "1",
      TMPDIR: scratchDir,
      OPENBOOK_TOOLS: tools.token,
    },
  });

  const onAbort = () => child.kill("SIGTERM");
  req.signal?.addEventListener("abort", onAbort, { once: true });

  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += d.toString();
    if (stderr.length > 8000) stderr = stderr.slice(-8000);
  });

  let launchError: Error | undefined;
  const exited = new Promise<number | null>((resolve) => {
    // unhandled, a failed launch would bring down the whole app
    child.on("error", (err) => {
      launchError = err;
      resolve(null);
    });
    child.on("close", (code) => resolve(code));
  });

  // likewise if Codex exits before reading the prompt; its exit code says why
  child.stdin.on("error", () => {});
  child.stdin.end(prompt);

  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) continue;
      try {
        yield JSON.parse(trimmed) as CodexEvent;
      } catch {
        /* a non-JSON diagnostic line — ignore */
      }
    }

    const code = await exited;
    if (launchError) throw launchError;
    if (code !== 0 && !req.signal?.aborted) {
      const detail = stderr.trim().split("\n").slice(-3).join(" ");
      throw new Error(detail || `Codex exited with code ${code}`);
    }
  } finally {
    req.signal?.removeEventListener("abort", onAbort);
    if (child.exitCode === null) child.kill("SIGTERM");
    tools.revoke();
    await rm(scratchDir, { recursive: true, force: true });
  }
}

const UNLOCKED =
  "OpenBook could not confirm that Codex stays inside your ticked files on this computer, so it is turned off";

/** Why Codex cannot be used right now, or null when it can. */
async function blocker(): Promise<string | null> {
  const runtime = codexRuntimeStatus();
  if (!runtime.installed || !runtime.authenticated || !runtime.executablePath) {
    return runtime.reason ?? "Codex unavailable";
  }
  return (await lockWorks(runtime.executablePath)) ? null : UNLOCKED;
}

export const codexProvider: LLMProvider = {
  id: "codex",
  // reads its private folder itself via shell commands in its sandbox
  consumesContext: false,
  readsWorkspace: true,
  supportsWeb: true,

  async status(): Promise<ProviderStatus> {
    const reason = await blocker();
    return {
      id: "codex",
      label: "Codex",
      available: !reason,
      reason: reason ?? undefined,
      badge: "cloud",
      supportsWeb: true,
      models: codexModels(),
    };
  },

  async *streamChat(req: ChatRequest): AsyncGenerator<AgentEvent> {
    const reason = await blocker();
    if (reason) {
      yield { type: "error", message: reason };
      return;
    }

    let sessionId = req.sessionId ?? undefined;
    // Codex emits whole messages, not token deltas, and may send progress
    // notes before its answer — only the last message is the answer.
    let lastMessage = "";

    try {
      for await (const event of runCodex({
        req,
        prompt: promptWithHistory(req),
        resumeId: req.sessionId,
      })) {
        switch (event.type) {
          case "thread.started":
            sessionId = event.thread_id;
            break;

          case "item.started":
            if (event.item.type === "command_execution") {
              const cmd = event.item as Extract<CodexItem, { type: "command_execution" }>;
              yield { type: "tool", ...describeCommand(cmd.command) };
            } else if (event.item.type === "mcp_tool_call") {
              const call = event.item as { tool?: string; arguments?: unknown };
              if (call.tool === VIEW_PAGE_TOOL) {
                const input = (call.arguments ?? {}) as Record<string, unknown>;
                yield { type: "tool", name: "ViewPage", summary: describePage(input) };
              }
            } else if (event.item.type === "web_search") {
              const query = (event.item as { query?: unknown }).query;
              yield {
                type: "tool",
                name: "WebSearch",
                summary: typeof query === "string" && query ? `"${query}"` : "the web",
              };
            }
            break;

          case "item.completed":
            if (event.item.type === "agent_message") {
              lastMessage = (event.item as { text: string }).text;
            }
            break;

          case "turn.failed":
            yield { type: "error", message: event.error.message };
            return;

          case "error":
            yield { type: "error", message: event.message };
            return;

          case "turn.completed":
            if (lastMessage) yield { type: "text", delta: lastMessage };
            yield { type: "done", full: lastMessage, sessionId };
            return;
        }
      }

      // stream ended without turn.completed
      if (lastMessage) yield { type: "text", delta: lastMessage };
      yield { type: "done", full: lastMessage, sessionId };
    } catch (err) {
      yield { type: "error", message: (err as Error).message };
    }
  },

  async generate(req: GenerateRequest): Promise<string> {
    const reason = await blocker();
    if (reason) throw new Error(reason);

    let lastMessage = "";
    // one-shot task: never resume a chat thread, and leave no session behind
    for await (const event of runCodex({ req, prompt: req.prompt, ephemeral: true })) {
      if (event.type === "item.completed" && event.item.type === "agent_message") {
        lastMessage = (event.item as { text: string }).text;
      }
      if (event.type === "turn.failed") throw new Error(event.error.message);
      if (event.type === "error") throw new Error(event.message);
    }
    return lastMessage;
  },
};
