import { useEffect } from "react";
import { toast } from "sonner";
import { useSettingsStore } from "@/store/settingsStore";
import { useUpdatesStore } from "@/store/updatesStore";

const ASK_AGAIN_MS = 30 * 24 * 60 * 60_000;

/**
 * Once per launch, mention it if the AI the student uses is on a very old
 * version. "Not now" is respected for a month.
 */
export function useOldVersionPrompt(openSettings: () => void) {
  useEffect(() => {
    let cancelled = false;
    const { refresh } = useUpdatesStore.getState();
    refresh()
      .then(() => {
        if (cancelled) return;
        const { provider, updateSnoozedAt, snoozeUpdates } = useSettingsStore.getState();
        const old = useUpdatesStore
          .getState()
          .programs.find((p) => p.id === provider && p.tooOld && p.state === "idle");
        if (!old || Date.now() - updateSnoozedAt < ASK_AGAIN_MS) return;
        toast.info(`Your version of ${old.label} is quite old`, {
          id: "old-version",
          description: "Updating may add new models.",
          duration: Infinity,
          action: { label: "See update", onClick: openSettings },
          cancel: { label: "Not now", onClick: snoozeUpdates },
        });
      })
      .catch(() => {
        /* offline or still starting: nothing worth interrupting for */
      });
    return () => {
      cancelled = true;
    };
  }, [openSettings]);
}
