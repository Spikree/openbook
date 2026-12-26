import { create } from "zustand";
import { persist } from "zustand/middleware";

// Provider IDs, added a custom provider at the end
export type ProviderId = "ollama" | "claude" | "codex" | `custom:${string}`;

// Interface for settings store
interface SettingsStore {
  // MODEL SELECTION
  // for selecting model provider
  provider: ProviderId;
  // remember models choosen by the provider, so when we switch providers we remember which model was
  // used before
  modelByProvider: Partial<Record<ProviderId, string>>;
  /** keyed `${provider}:${model}`; unset = the model's own default */
  effortByModel: Record<string, string>;
  // The models can use the file library as well as the internet (only with supported models)
  allowWeb: boolean;
  /** the AI may draw a diagram when it helps explain something */
  diagrams: boolean;
  /** and something to play with, when changing a value helps */
  interactive: boolean;
  /** when the student last said "Not now" to an update; 0 = never */
  updateSnoozedAt: number;

  // ── ollama ──
  ollamaUrl: string;
  selectedModelCapabilities: string[];

  // ── read aloud ──
  // Read aloud models, kokoro is a opensource text to speech model and system is the OS speech model
  ttsEngine: "kokoro" | "system";
  ttsVoice: string;
  // 1 = normal, applies to both engines
  ttsSpeed: number;
  /** show the words of a video as they are said */
  captions: boolean;

  // ── layout ──
  /** the library panel on the left of an OpenBook */
  libraryOpen: boolean;
  /** the generate and history panel on the right */
  toolsOpen: boolean;

  // ── accessibility ──
  dyslexiaFont: boolean;
  fontSize: number;
  lineHeight: number;
  highContrast: boolean;
  readingRuler: boolean;

  setProvider: (provider: ProviderId) => void;
  setModel: (provider: ProviderId, model: string) => void;
  setEffort: (provider: ProviderId, model: string, effort: string | null) => void;
  setAllowWeb: (allow: boolean) => void;
  toggleDiagrams: () => void;
  toggleInteractive: () => void;
  snoozeUpdates: () => void;
  setTtsEngine: (engine: "kokoro" | "system") => void;
  setTtsVoice: (voice: string) => void;
  setTtsSpeed: (speed: number) => void;
  toggleCaptions: () => void;
  setOllamaUrl: (url: string) => void;
  setSelectedModelCapabilities: (caps: string[]) => void;
  toggleLibrary: () => void;
  toggleTools: () => void;
  toggleDyslexiaFont: () => void;
  setFontSize: (size: number) => void;
  setLineHeight: (height: number) => void;
  toggleHighContrast: () => void;
  toggleReadingRuler: () => void;
}

export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set) => ({
      provider: "claude",
      modelByProvider: { claude: "claude-sonnet-5-6" },
      effortByModel: {},
      // library-only by default, nothing leaves for the open web unasked
      allowWeb: false,
      diagrams: true,
      interactive: true,
      updateSnoozedAt: 0,

      ollamaUrl: "http://localhost:11434",
      ollamaModel: "",
      selectedModelCapabilities: [],

      ttsEngine: "kokoro",
      ttsVoice: "af_heart",
      // a little slower than normal
      ttsSpeed: 0.9,
      captions: true,

      libraryOpen: true,
      toolsOpen: true,

      dyslexiaFont: false,
      fontSize: 16,
      lineHeight: 1.6,
      highContrast: false,
      readingRuler: false,

      // This sets the provider,
      setProvider: (provider) => set({ provider }),
      setModel: (provider, model) =>
        set((s) => ({
          modelByProvider: { ...s.modelByProvider, [provider]: model }
        })),
      setEffort: (provider, model, effort) =>
        set((s) => {
          const key = `${provider}:${model}`;
          const next = { ...s.effortByModel };
          if (effort) next[key] = effort;
          else delete next[key];
          return { effortByModel: next };
        }),
      setAllowWeb: (allow) => set({ allowWeb: allow }),
      toggleDiagrams: () => set((s) => ({ diagrams: !s.diagrams })),
      toggleInteractive: () => set((s) => ({ interactive: !s.interactive })),
      snoozeUpdates: () => set({ updateSnoozedAt: Date.now() }),
      setTtsEngine: (engine) => set({ ttsEngine: engine }),
      setTtsVoice: (voice) => set({ ttsVoice: voice }),
      setTtsSpeed: (speed) => set({ ttsSpeed: speed }),
      toggleCaptions: () => set((s) => ({ captions: !s.captions })),
      setOllamaUrl: (url) => set({ ollamaUrl: url }),

      setSelectedModelCapabilities: (caps) =>
        set({ selectedModelCapabilities: caps }),

      toggleLibrary: () => set((s) => ({ libraryOpen: !s.libraryOpen })),
      toggleTools: () => set((s) => ({ toolsOpen: !s.toolsOpen })),
      toggleDyslexiaFont: () => set((s) => ({ dyslexiaFont: !s.dyslexiaFont })),
      setFontSize: (size) => set({ fontSize: size }),
      setLineHeight: (height) => set({ lineHeight: height }),
      toggleHighContrast: () => set((s) => ({ highContrast: !s.highContrast })),
      toggleReadingRuler: () => set((s) => ({ readingRuler: !s.readingRuler })),
    }),
    {
      name: "openbook-settings",
      // v2 adds provider selection; a v1 blob has no provider and would
      // otherwise leave the picker empty
      version: 0,
    },
  ),
);

/** The model currently in effect for the selected provider. */
export const useActiveModel = () =>
  useSettingsStore((s) => s.modelByProvider[s.provider] ?? "");
