import { create } from "zustand";
import { toast } from "sonner";
import { api, type ProgramUpdate } from "@/api/client";
import { useProvidersStore } from "@/store/providersStore";

/**
 * Newer versions of Claude and Codex. In a store, not the settings dialog, so
 * a download is still followed after the student closes it.
 */
interface UpdatesStore {
  programs: ProgramUpdate[];
  refresh: () => Promise<void>;
  start: (program: ProgramUpdate) => Promise<void>;
  goBack: (program: ProgramUpdate) => Promise<void>;
}

const POLL_MS = 1000;
let polling = false;

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

export const useUpdatesStore = create<UpdatesStore>()((set, get) => {
  /** Watch a running download until it ends, and say how it went. */
  const follow = async () => {
    if (polling) return;
    polling = true;
    try {
      while (get().programs.some((p) => p.state !== "idle")) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        const before = get().programs;
        await get().refresh();
        for (const now of get().programs) {
          const was = before.find((p) => p.id === now.id);
          if (!was || was.state === "idle" || now.state !== "idle") continue;
          if (now.error) toast.error(`${now.label}: ${now.error}`);
          else toast.success(`${now.label} is now version ${now.installed}`);
          // the new version may offer new models
          await useProvidersStore.getState().refresh();
        }
      }
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      polling = false;
    }
  };

  const replace = (program: ProgramUpdate) =>
    set((s) => ({
      programs: s.programs.map((p) => (p.id === program.id ? program : p)),
    }));

  return {
    programs: [],
    refresh: async () => {
      const { programs } = await api.getUpdates();
      set({ programs });
      // e.g. started before the window was reloaded
      if (programs.some((p) => p.state !== "idle")) void follow();
    },
    start: async ({ id }) => {
      try {
        replace(await api.startUpdate(id));
        void follow();
      } catch (err) {
        toast.error(messageOf(err));
      }
    },
    goBack: async ({ id, label }) => {
      try {
        const now = await api.undoUpdate(id);
        replace(now);
        toast.success(`${label} is back to version ${now.installed}`);
        await useProvidersStore.getState().refresh();
      } catch (err) {
        toast.error(messageOf(err));
      }
    },
  };
});
