import { toast } from "sonner";
import { api, type TtsStatus } from "@/api/client";

const TOAST_ID = "voice-download";
let tracking = false;

const mb = (bytes: number) => Math.round(bytes / 1_000_000);

/** A plain render helper (not a component), so this file stays a module. */
function progressView(status: TtsStatus) {
  const pct = Math.round((status.progress ?? 0) * 100);
  const started = (status.totalBytes ?? 0) > 0;
  return (
    <div className="mt-1.5 space-y-1.5">
      <div
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="text-xs opacity-80">
        {started
          ? `${pct}% · ${mb(status.loadedBytes ?? 0)} of ${mb(status.totalBytes ?? 0)} MB`
          : "Starting…"}
        {" — the system voice is used until it's ready"}
      </p>
    </div>
  );
}

/**
 * Show the voice download as one live toast, whoever started it (the
 * Listen button or Settings). Calling it again while a download is being
 * tracked does nothing, so there is never more than one toast.
 */
export function trackVoiceDownload(): void {
  if (tracking) return;
  tracking = true;

  const tick = async () => {
    let status: TtsStatus;
    try {
      status = await api.ttsStatus();
    } catch {
      tracking = false;
      toast.dismiss(TOAST_ID);
      return;
    }

    switch (status.state) {
      case "downloading":
        toast.loading("Downloading the natural voice", {
          id: TOAST_ID,
          description: progressView(status),
          duration: Infinity,
        });
        setTimeout(tick, 700);
        return;
      case "ready":
        toast.success("Natural voice ready", {
          id: TOAST_ID,
          description: "Listen now uses it. It works offline from here on.",
          duration: 4000,
        });
        break;
      case "error":
        toast.error("The voice download failed", {
          id: TOAST_ID,
          description: status.error ?? "Check your internet connection.",
          duration: 8000,
          action: {
            label: "Retry",
            onClick: () => {
              void api.ttsPrepare().then(() => trackVoiceDownload());
            },
          },
        });
        break;
      default:
        // "absent": nothing is downloading
        toast.dismiss(TOAST_ID);
    }
    tracking = false;
  };

  void tick();
}
