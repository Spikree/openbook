import type { ToolActivity } from "../../db/schema.js";
import type { Visuals } from "../prompts.js";

/** Providers emit a typed event stream — agents do more than emit text. */
export type AgentEvent =
  | { type: "text"; delta: string }
  | { type: "tool"; name: string; summary: string }
  | { type: "done"; full: string; costUsd?: number }
  | { type: "error"; message: string };

export type ProviderId = "ollama" | "claude" | "codex" | `custom:${string}`;

export interface ModelInfo {
  id: string;
  label: string;
  /** e.g. "vision" — drives whether the image button shows */
  capabilities?: string[];
  /**
   * Effort levels the model accepts, as reported by its runtime. Absent when
   * the model has no effort control, which hides the effort picker.
   */
  efforts?: string[];
  /** A fact about how the provider handles data sent to this model. */
  dataNotice?: string;
}

export interface ProviderStatus {
  id: ProviderId;
  label: string;
  /** false when the runtime is missing or unreachable */
  available: boolean;
  /** why not, in words a student can act on */
  reason?: string;
  /** a caveat worth seeing even when available */
  note?: string;
  /** local models keep material on the machine; cloud ones do not */
  badge: "local" | "cloud";
  /** can search the internet when the student allows it */
  supportsWeb: boolean;
  models: ModelInfo[];
}

export interface ChatMessage {
  role: string;
  content: string;
  images?: string[];
  /** files opened or searched to write this answer */
  tools?: ToolActivity[] | null;
}

export interface ProviderRequest {
  openbookId: string;
  model?: string | null;
  /** the private folder an agent runs in and is locked to — see box.ts */
  workspaceDir: string;
  /** pre-selected material, for providers that cannot browse a filesystem */
  context: string;
  signal?: AbortSignal;
  /** Ollama only */
  ollamaUrl?: string | null;
  /** reasoning effort; null leaves the runtime's own default */
  effort?: string | null;
  /** the student allowed internet sources — only honoured if supportsWeb */
  allowWeb?: boolean;
  /** what it may add to an answer; chat only, so unset for the generators */
  visuals?: Visuals;
}

export interface ChatRequest extends ProviderRequest {
  message: string;
  history: ChatMessage[];
  images?: string[];
}

export interface GenerateRequest extends ProviderRequest {
  prompt: string;
}

export interface LLMProvider {
  id: ProviderId;
  /**
   * True when the provider cannot browse a filesystem and needs material
   * selected for it up front. Agents read the library themselves, so building
   * context for them is wasted work.
   */
  consumesContext: boolean;
  /** Runs inside the OpenBook's private folder, which must be ready first. */
  readsWorkspace?: boolean;
  /** Has a web search tool it can be granted. Without one, chat is library-only. */
  supportsWeb: boolean;
  status(ollamaUrl?: string | null): Promise<ProviderStatus>;
  streamChat(req: ChatRequest): AsyncGenerator<AgentEvent>;
  generate(req: GenerateRequest): Promise<string>;
}
