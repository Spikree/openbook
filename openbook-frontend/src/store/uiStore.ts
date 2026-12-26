import { create } from "zustand";

type ActiveDialog =
  | { type: "flashcards" }
  | { type: "exam"; sessionId: string }
  | { type: "mcq"; sessionId: string }
  /** no id: the form for making a new one */
  | { type: "video"; videoId: string | null }
  | { type: "note"; noteId: string | null }
  | null;

interface UIStore {
  pendingChatMessage: string | null;
  setPendingChatMessage: (msg: string | null) => void;

  /** what is typed in the home page search */
  homeSearch: string;
  setHomeSearch: (query: string) => void;

  activeReaderTab: string;
  setActiveReaderTab: (tab: string) => void;

  /** the OpenBook a video is being made for; one is made at a time */
  makingVideoFor: string | null;
  setMakingVideoFor: (openBookId: string | null) => void;

  activeDialog: ActiveDialog;
  setActiveDialog: (dialog: ActiveDialog) => void;
}

export const useUIStore = create<UIStore>()((set) => ({
  pendingChatMessage: null,
  setPendingChatMessage: (msg) => set({ pendingChatMessage: msg }),

  homeSearch: "",
  setHomeSearch: (query) => set({ homeSearch: query }),

  activeReaderTab: "chat",
  setActiveReaderTab: (tab) => set({ activeReaderTab: tab }),

  makingVideoFor: null,
  setMakingVideoFor: (openBookId) => set({ makingVideoFor: openBookId }),

  activeDialog: null,
  setActiveDialog: (dialog) => set({ activeDialog: dialog }),
}));
