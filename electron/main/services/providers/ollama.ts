import {
  generate as ollamaGenerate,
  listModels,
  streamChat as ollamaStreamChat,
} from "../ollama.js";
import { diagramPolicy } from "../prompts.js";
import type {
  AgentEvent,
  ChatRequest,
  GenerateRequest,
  LLMProvider,
  ProviderStatus,
} from "./types.js";

/**
 * Adapter over the existing Ollama service. Ollama cannot browse a filesystem,
 * so it ignores workspaceDir/readRoots entirely and consumes the pre-selected
 * `context` that retrieval.ts builds.
 */
export const ollamaProvider: LLMProvider = {
  id: "ollama",
  consumesContext: true,
  // no search tool; answers come from the selected context only
  supportsWeb: false,

  async status(ollamaUrl): Promise<ProviderStatus> {
    try {
      const models = await listModels({ url: ollamaUrl });
      return {
        id: "ollama",
        label: "Ollama",
        available: models.length > 0,
        reason: models.length
          ? undefined
          : "Running, but no models are installed",
        badge: "local",
        supportsWeb: false,
        models: models.map((m) => ({
          id: m.name,
          label: m.name,
          capabilities: m.capabilities,
        })),
      };
    } catch {
      return {
        id: "ollama",
        label: "Ollama",
        available: false,
        reason: "Not running — start Ollama to use local models",
        badge: "local",
        supportsWeb: false,
        models: [],
      };
    }
  },

  async *streamChat(req: ChatRequest): AsyncGenerator<AgentEvent> {
    const userMessage = {
      role: "user",
      content: req.message,
      ...(req.images?.length ? { images: req.images } : {}),
    };

    let full = "";
    try {
      for await (const chunk of ollamaStreamChat(
        [
          ...req.history.map(({ role, content }) => ({ role, content })),
          userMessage,
        ],
        req.context,
        { url: req.ollamaUrl, model: req.model },
        diagramPolicy(req.visuals?.diagrams === true),
      )) {
        full += chunk;
        yield { type: "text", delta: chunk };
      }
      yield { type: "done", full };
    } catch (err) {
      yield { type: "error", message: (err as Error).message };
    }
  },

  generate: (req: GenerateRequest) =>
    ollamaGenerate(req.prompt, req.context, {
      url: req.ollamaUrl,
      model: req.model,
    }),
};
