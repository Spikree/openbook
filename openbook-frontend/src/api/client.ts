import { useSettingsStore } from "@/store/settingsStore";

// Since the app is going to be a electron app, the desktop shell attaches an object to window
// typescript doesent know about it, so window.openbook would be a type error without this declaration
declare global {
  interface Window {
    openbook?: {
      apiBaseUrl: string | null;
      token: string | null;
      platform: string;
      pickFolder: () => Promise<FolderPreview | null>;
      setAppearance?: (appearance: {
        color: string;
        symbolColor: string;
        mode: "light" | "dark" | "system";
      }) => void;
    };
  }
}

// The FolderPreview describes whtat pickFolder gives back after the user chooses a folder
// its a summary of folders content
// eg :
// {
//   path: "/Users/avi/Notes/Algorithms",
//   fileCount: 42,
//   totalBytes: 18_400_000,
//   byKind: { pdf: 30, docx: 5, text: 7 },
//   truncated: false,
//   skipped: 3,
// }
export interface FolderPreview {
  path: string;
  fileCount: number;
  totalBytes: number;
  byKind: { pdf: number; docx: number; text: number };
  truncated: boolean;
  skipped: number;
  /** on another drive: the copies Claude and Codex use take up real space */
  copiesTakeSpace?: boolean;
  error?: string;
}

// checks if the app is running locally as a platform app(electron) or on a web browser
const bridge = typeof window !== "undefined" ? window.openbook : undefined;

// checks if the app is running locally as a platform app (electron), and if it is canPickFolder becomes true
// since we can use native folder picker, it checks that bridge has pickFolder function
export const canPickFolder = (): boolean => typeof bridge?.pickFolder === "function";

// opens the native folder picker; resolves to the chosen folder's preview,
// or null if the user cancels or there's no picker (plain browser)
export const pickFolder = () => bridge?.pickFolder() ?? Promise.resolve(null);

// we either get the base URL from the global interface Window, or we fall back to the one form env variables
// or in the end we use a hardcoded value
const BASE_URL =
  bridge?.apiBaseUrl ||
  import.meta.env.VITE_API_URL ||
  "http://127.0.0.1:8123/api";

// we get the token from the global interface window if not we get it from the enviornment vairables
const TOKEN = bridge?.token || import.meta.env.VITE_API_TOKEN || "";

// TODO : find where it is used and update the comments
// here we pass in the URI (url of the request) and requestInit as empty object
// we make a copy of current headers into a Headers object so .set() works
// we check if the token exists anf if it does we set a new token in headers "X-OpenBook-Token"
// then we return a promise from fetch, which resolves the response. The request callers orignal options
// except headers is replaced with the version that has the token
const apiFetch = (url: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  if (TOKEN) headers.set("X-OpenBook-Token", TOKEN);
  return fetch(url, { ...init, headers });
};

// for URLs the browser loads directly (PDF viewer, note downloads), which can't send
// custom headers: appends the API token as a ?token= query param instead.
// eg : http://127.0.0.1:8123/api/notes/5/download?token=abc123
const withToken = (url: string) =>
  TOKEN
    ? `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(TOKEN)}`
    : url;

// gets the model config from the store
// eg : which provider is selected, which model is selected and which effort mode is selected
const getModelConfig = () => {
  const { provider, modelByProvider, effortByModel, ollamaUrl } =
    useSettingsStore.getState();
  const model = modelByProvider[provider] ?? null;
  return {
    provider,
    model,
    // absent = the runtime's own default for that model
    effort: model ? (effortByModel[`${provider}:${model}`] ?? null) : null,
    // overengineered??
    // we could send the ollamaURL everytime it wouldnt matter this condition saves only around 30 bytes
    ...(provider === "ollama" ? { ollama_url: ollamaUrl } : {}),
  };
};

// CHECKPOINT
export interface ProviderModel {
  id: string;
  label: string;
  capabilities?: string[];
  /** effort levels the model accepts; absent = no effort control */
  efforts?: string[];
  /** how the provider handles data sent to this model */
  dataNotice?: string;
}

export interface ProviderStatus {
  id: string;
  label: string;
  available: boolean;
  reason?: string;
  note?: string;
  badge: "local" | "cloud";
  /** has a web search tool, so "Library + web" can be offered */
  supportsWeb: boolean;
  models: ProviderModel[];
}

export interface CustomProvider {
  id: string;
  name: string;
  base_url: string;
  badge: "local" | "cloud";
  has_key: boolean;
  created_at: string;
}

export interface TtsVoice {
  id: string;
  label: string;
  accent: string;
  grade: string;
}

export interface TtsStatus {
  /** "ready" = downloaded; it loads on first use */
  state: "absent" | "downloading" | "ready" | "error";
  progress?: number;
  loadedBytes?: number;
  totalBytes?: number;
  /** space the downloaded model takes */
  diskBytes?: number;
  error?: string;
  voices: TtsVoice[];
  defaultVoice: string;
}

export interface ProviderTestResult {
  ok: boolean;
  model_count: number;
  sample: string[];
  error?: string;
}

/** One event from an agent turn. Agents do more than emit text. */
export type AgentEvent =
  | { type: "text"; delta: string }
  | { type: "tool"; name: string; summary: string }
  | {
      type: "done";
      full: string;
      costUsd?: number;
      /** id the reply was saved under */
      messageId?: string;
    }
  | { type: "error"; message: string };

export interface ChatHandlers {
  onText: (delta: string) => void;
  onTool?: (tool: { name: string; summary: string }) => void;
  onDone: (full: string, messageId?: string) => void;
  onError?: (message: string) => void;
}

/** Mirrors UpdateStatus in electron/main/services/updates.ts. */
export interface ProgramUpdate {
  id: "claude" | "codex";
  label: string;
  installed: string | null;
  latest: string | null;
  updateAvailable: boolean;
  /** old enough to be worth mentioning outside settings */
  tooOld: boolean;
  sizeBytes: number | null;
  canGoBack: boolean;
  state: "idle" | "downloading" | "installing";
  loadedBytes: number;
  totalBytes: number | null;
  error: string | null;
}

export const api = {
  // OpenBooks
  createOpenBook: async (name: string) => {
    const res = await apiFetch(`${BASE_URL}/openbooks/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) throw new Error("Failed to create OpenBook");
    return res.json();
  },

  getOpenBookFull: async (id: string) => {
    const res = await apiFetch(`${BASE_URL}/openbooks/${id}/full`);
    if (!res.ok) throw new Error("Failed to fetch OpenBook");
    return res.json();
  },

  getOpenBooks: async () => {
    const res = await apiFetch(`${BASE_URL}/openbooks/`);
    if (!res.ok) throw new Error("Failed to fetch OpenBooks");
    return res.json();
  },

  deleteOpenBook: async (id: string) => {
    const res = await apiFetch(`${BASE_URL}/openbooks/${id}`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error("Failed to delete OpenBook");
    return res.json();
  },

  renameOpenBook: async (id: string, name: string) => {
    const res = await apiFetch(`${BASE_URL}/openbooks/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) throw new Error("Failed to rename OpenBook");
    return res.json();
  },

  // Library — an OpenBook's material is a set of folders, not uploads
  getLibrary: async (openBookId: string) => {
    const res = await apiFetch(`${BASE_URL}/library/${openBookId}`);
    if (!res.ok) throw new Error("Failed to load library");
    return res.json();
  },

  linkFolder: async (openBookId: string, path: string) => {
    const res = await apiFetch(`${BASE_URL}/library/${openBookId}/folders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    });
    if (!res.ok) throw new Error((await res.json()).detail ?? "Failed to link folder");
    return res.json();
  },

  unlinkFolder: async (openBookId: string, rootId: string) => {
    const res = await apiFetch(
      `${BASE_URL}/library/${openBookId}/folders/${rootId}`,
      { method: "DELETE" },
    );
    if (!res.ok) throw new Error((await res.json()).detail ?? "Failed to unlink folder");
    return res.json();
  },

  uploadFiles: async (openBookId: string, files: File[]) => {
    const formData = new FormData();
    for (const file of files) formData.append("file", file);
    const res = await apiFetch(`${BASE_URL}/library/${openBookId}/upload`, {
      method: "POST",
      body: formData,
    });
    if (!res.ok) throw new Error((await res.json()).detail ?? "Failed to add files");
    return res.json();
  },

  reindexLibrary: async (openBookId: string) => {
    const res = await apiFetch(`${BASE_URL}/library/${openBookId}/reindex`, {
      method: "POST",
    });
    if (!res.ok) throw new Error("Failed to rescan library");
    return res.json();
  },

  removeFile: async (documentId: string) => {
    const res = await apiFetch(`${BASE_URL}/library/file/${documentId}`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error((await res.json()).detail ?? "Failed to remove file");
    return res.json();
  },

  /** Tick/untick files. Pass `all: true` for select-all / select-none. */
  setSelection: async (
    openBookId: string,
    selection: { documentIds?: string[]; all?: boolean; included: boolean },
  ) => {
    const res = await apiFetch(`${BASE_URL}/library/${openBookId}/selection`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        document_ids: selection.documentIds,
        all: selection.all,
        included: selection.included,
      }),
    });
    if (!res.ok) throw new Error("Failed to update selection");
    return res.json();
  },

  getFileUrl: (documentId: string) =>
    withToken(`${BASE_URL}/library/file/${documentId}`),

  // AI
  summarise: async (openBookId: string) => {
    const res = await apiFetch(`${BASE_URL}/ai/summarise`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        openbook_id: openBookId,
        ...getModelConfig(),
      }),
    });
    if (!res.ok) throw new Error("Failed to generate summary");
    return res.json();
  },

  generateFlashcards: async (openBookId: string) => {
    const res = await apiFetch(`${BASE_URL}/ai/flashcards`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        openbook_id: openBookId,
        ...getModelConfig(),
      }),
    });
    if (!res.ok) throw new Error("Failed to generate flashcards");
    return res.json();
  },

  generateExam: async (openBookId: string) => {
    const res = await apiFetch(`${BASE_URL}/ai/exam`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        openbook_id: openBookId,
        ...getModelConfig(),
      }),
    });
    if (!res.ok) throw new Error("Failed to generate exam");
    return res.json();
  },

  generateMCQ: async (openBookId: string) => {
    const res = await apiFetch(`${BASE_URL}/ai/mcq`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        openbook_id: openBookId,
        ...getModelConfig(),
      }),
    });
    if (!res.ok) throw new Error("Failed to generate MCQ");
    return res.json();
  },

  /** `topic` empty = the main ideas in the ticked files. */
  generateVideo: async (openBookId: string, topic: string) => {
    const res = await apiFetch(`${BASE_URL}/ai/video`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        openbook_id: openBookId,
        topic,
        ...getModelConfig(),
      }),
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => ({}));
      throw new Error(detail.detail ?? "Try again");
    }
    return res.json();
  },

  chat: async (
    openBookId: string,
    message: string,
    handlers: ChatHandlers,
    images?: string[],
    /** the id the renderer shows the question under; the backend saves it as-is */
    messageId?: string,
  ) => {
    const res = await apiFetch(`${BASE_URL}/ai/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        openbook_id: openBookId,
        message,
        message_id: messageId,
        // the backend ignores this for providers without a search tool
        allow_web: useSettingsStore.getState().allowWeb,
        diagrams: useSettingsStore.getState().diagrams,
        interactive: useSettingsStore.getState().interactive,
        images,
        ...getModelConfig(),
      }),
    });

    if (!res.ok) throw new Error("Failed to chat");

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    // SSE frames can split across reads, so hold the remainder
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        const line = frame
          .split("\n")
          .find((l) => l.startsWith("data: "));
        if (!line) continue;

        const event = JSON.parse(line.slice(6)) as AgentEvent;
        switch (event.type) {
          case "text":
            handlers.onText(event.delta);
            break;
          case "tool":
            handlers.onTool?.(event);
            break;
          case "done":
            handlers.onDone(event.full, event.messageId);
            break;
          case "error":
            if (handlers.onError) handlers.onError(event.message);
            else throw new Error(event.message);
            break;
        }
      }
    }
  },

  markExam: async (
    openBookId: string,
    questionsAndAnswers: {
      question: string;
      model_answer: string;
      user_answer: string;
    }[],
  ) => {
    const res = await apiFetch(`${BASE_URL}/ai/mark-exam`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        openbook_id: openBookId,
        questions_and_answers: questionsAndAnswers,
        ...getModelConfig(),
      }),
    });
    if (!res.ok) throw new Error("Failed to mark exam");
    return res.json();
  },

  // Study history — everything generated for an OpenBook. The AI routes
  // create these rows; these calls read them back and record progress.
  getStudy: async (openBookId: string) => {
    const res = await apiFetch(`${BASE_URL}/study/${openBookId}`);
    if (!res.ok) throw new Error("Failed to load study history");
    return res.json();
  },

  clearConversation: async (openBookId: string) => {
    const res = await apiFetch(`${BASE_URL}/study/${openBookId}/messages`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error("Failed to clear conversation");
    return res.json();
  },

  deleteFlashcard: async (flashcardId: string) => {
    const res = await apiFetch(`${BASE_URL}/study/flashcards/${flashcardId}`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error("Failed to delete flashcard");
    return res.json();
  },

  deleteAllFlashcards: async (openBookId: string) => {
    const res = await apiFetch(`${BASE_URL}/study/${openBookId}/flashcards`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error("Failed to delete flashcards");
    return res.json();
  },

  /** `result: null` clears a previous marking. */
  updateExam: async (
    sessionId: string,
    data: { answers?: Record<string, string>; result?: unknown },
  ) => {
    const res = await apiFetch(`${BASE_URL}/study/exams/${sessionId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error("Failed to save exam");
    return res.json();
  },

  deleteExam: async (sessionId: string) => {
    const res = await apiFetch(`${BASE_URL}/study/exams/${sessionId}`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error("Failed to delete exam");
    return res.json();
  },

  updateMCQ: async (
    sessionId: string,
    selections: Record<string, number | null>,
  ) => {
    const res = await apiFetch(`${BASE_URL}/study/mcqs/${sessionId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selections }),
    });
    if (!res.ok) throw new Error("Failed to save answers");
    return res.json();
  },

  deleteMCQ: async (sessionId: string) => {
    const res = await apiFetch(`${BASE_URL}/study/mcqs/${sessionId}`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error("Failed to delete MCQ");
    return res.json();
  },

  deleteVideo: async (videoId: string) => {
    const res = await apiFetch(`${BASE_URL}/study/videos/${videoId}`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error("Failed to delete video");
    return res.json();
  },

  deleteSummary: async (summaryId: string) => {
    const res = await apiFetch(`${BASE_URL}/study/summaries/${summaryId}`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error("Failed to delete summary");
    return res.json();
  },

  // Notes
  createNote: async (openBookId: string, title: string) => {
    const res = await apiFetch(`${BASE_URL}/notes/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ openbook_id: openBookId, title }),
    });
    if (!res.ok) throw new Error("Failed to create note");
    return res.json();
  },

  getNotes: async (openBookId: string) => {
    const res = await apiFetch(`${BASE_URL}/notes/${openBookId}`);
    if (!res.ok) throw new Error("Failed to fetch notes");
    return res.json();
  },

  updateNote: async (
    noteId: string,
    data: { title?: string; content?: string },
  ) => {
    const res = await apiFetch(`${BASE_URL}/notes/${noteId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error("Failed to update note");
    return res.json();
  },

  deleteNote: async (noteId: string) => {
    const res = await apiFetch(`${BASE_URL}/notes/${noteId}`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error("Failed to delete note");
    return res.json();
  },

  downloadNoteUrl: (noteId: string) =>
    withToken(`${BASE_URL}/notes/${noteId}/download`),

  getProviders: async (): Promise<{ providers: ProviderStatus[] }> => {
    const { ollamaUrl } = useSettingsStore.getState();
    const res = await apiFetch(
      `${BASE_URL}/ai/providers?ollama_url=${encodeURIComponent(ollamaUrl)}`,
    );
    if (!res.ok) throw new Error("Failed to load providers");
    return res.json();
  },

  /** Installed and newest versions of Claude and Codex, and any download. */
  getUpdates: async (): Promise<{ programs: ProgramUpdate[] }> => {
    const res = await apiFetch(`${BASE_URL}/providers/updates`);
    if (!res.ok) throw new Error("Failed to check for updates");
    return res.json();
  },

  startUpdate: async (id: ProgramUpdate["id"]): Promise<ProgramUpdate> => {
    const res = await apiFetch(`${BASE_URL}/providers/updates/${id}`, { method: "POST" });
    if (!res.ok) throw new Error("Failed to start the update");
    return res.json();
  },

  /** Go back to the version that came with OpenBook. */
  undoUpdate: async (id: ProgramUpdate["id"]): Promise<ProgramUpdate> => {
    const res = await apiFetch(`${BASE_URL}/providers/updates/${id}`, { method: "DELETE" });
    if (!res.ok) throw new Error((await res.json()).detail ?? "Failed to go back");
    return res.json();
  },

  // Custom providers (Settings → AI Providers). Keys go to the main process
  // once and are never returned — responses only report `has_key`.
  listCustomProviders: async (): Promise<{ providers: CustomProvider[] }> => {
    const res = await apiFetch(`${BASE_URL}/providers/custom`);
    if (!res.ok) throw new Error("Failed to load providers");
    return res.json();
  },

  testProvider: async (input: {
    baseUrl: string;
    apiKey?: string;
    id?: string;
  }): Promise<ProviderTestResult> => {
    const res = await apiFetch(`${BASE_URL}/providers/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ base_url: input.baseUrl, api_key: input.apiKey, id: input.id }),
    });
    if (!res.ok) throw new Error((await res.json()).detail ?? "Test failed");
    return res.json();
  },

  addCustomProvider: async (input: {
    name: string;
    baseUrl: string;
    apiKey?: string;
  }): Promise<CustomProvider> => {
    const res = await apiFetch(`${BASE_URL}/providers/custom`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: input.name, base_url: input.baseUrl, api_key: input.apiKey }),
    });
    if (!res.ok) throw new Error((await res.json()).detail ?? "Failed to add provider");
    return res.json();
  },

  updateCustomProvider: async (
    id: string,
    input: { name?: string; baseUrl?: string; apiKey?: string },
  ): Promise<CustomProvider> => {
    const res = await apiFetch(`${BASE_URL}/providers/custom/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: input.name, base_url: input.baseUrl, api_key: input.apiKey }),
    });
    if (!res.ok) throw new Error((await res.json()).detail ?? "Failed to update provider");
    return res.json();
  },

  deleteCustomProvider: async (id: string) => {
    const res = await apiFetch(`${BASE_URL}/providers/custom/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error("Failed to remove provider");
    return res.json();
  },

  // Read-aloud (local Kokoro voice, generated in the main process)
  ttsStatus: async (): Promise<TtsStatus> => {
    const res = await apiFetch(`${BASE_URL}/tts/status`);
    if (!res.ok) throw new Error("Failed to check the voice");
    return res.json();
  },

  ttsPrepare: async (): Promise<TtsStatus> => {
    const res = await apiFetch(`${BASE_URL}/tts/prepare`, { method: "POST" });
    if (!res.ok) throw new Error("Failed to start the voice download");
    return res.json();
  },

  /** Remove the downloaded voice model. Refused (409) while downloading. */
  ttsDelete: async (): Promise<TtsStatus> => {
    const res = await apiFetch(`${BASE_URL}/tts/model`, { method: "DELETE" });
    if (!res.ok) {
      const detail = await res.json().catch(() => ({}));
      throw new Error(detail.detail ?? "Could not delete the voice");
    }
    return res.json();
  },

  ttsSpeak: async (
    text: string,
    voice: string,
    speed: number,
    signal?: AbortSignal,
  ): Promise<Blob> => {
    const res = await apiFetch(`${BASE_URL}/tts/speak`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice, speed }),
      signal,
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => ({}));
      throw new Error(detail.detail ?? "Could not generate speech");
    }
    return res.blob();
  },

  getModels: async () => {
    // the old backend read OLLAMA_URL from its own env here and ignored the
    // user's setting; pass it explicitly so Settings actually takes effect
    const { ollamaUrl } = useSettingsStore.getState();
    const res = await apiFetch(
      `${BASE_URL}/ai/models?ollama_url=${encodeURIComponent(ollamaUrl)}`,
    );
    if (!res.ok) throw new Error("Failed to fetch models");
    return res.json();
  },
};
