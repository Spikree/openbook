import { create } from "zustand";

type ActiveDialog =
  | { type: "flashcards" }
  | { type: "exam"; sessionId: string }
  | { type: "mcq"; sessionId: string }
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

  activeDialog: null,
  setActiveDialog: (dialog) => set({ activeDialog: dialog }),
}));
