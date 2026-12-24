import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ProgramUpdate } from "@/api/client";
import { useUpdatesStore } from "@/store/updatesStore";

const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

/** Codex is checked before use on every computer; Claude has no such check. */
const RISK: Record<ProgramUpdate["id"], string> = {
  claude:
    "OpenBook has not been tested with this version. It might not work, or might not keep Claude inside your ticked files.",
  codex:
    "OpenBook has not been tested with this version, so it might not work. If it cannot be kept inside your ticked files, Codex is turned off.",
};

/** The installed version of Claude or Codex, with a button when there is a newer one. */
export function ProgramUpdateRow({ id }: { id: string }) {
  const program = useUpdatesStore((s) => s.programs.find((p) => p.id === id));
  const start = useUpdatesStore((s) => s.start);
  const goBack = useUpdatesStore((s) => s.goBack);
  if (!program) return null;

  const busy = program.state !== "idle";
  const { loadedBytes, totalBytes } = program;

  return (
    <div className="space-y-2 text-xs text-muted-foreground">
      <div className="flex items-center justify-between gap-2">
        <p>
          {program.installed ? `Version ${program.installed}` : "Not installed"}
          {!busy && program.latest && !program.updateAvailable && " · Up to date"}
        </p>
        {!busy && program.updateAvailable && (
          <Button size="sm" variant="outline" className="gap-2" onClick={() => start(program)}>
            <Download className="w-3.5 h-3.5" />
            Update to {program.latest}
          </Button>
        )}
      </div>

      {busy && (
        <p className="flex items-center gap-1.5" role="status">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          {program.state === "installing"
            ? "Installing..."
            : `Downloading... ${megabytes(loadedBytes)}${totalBytes ? ` of ${megabytes(totalBytes)}` : ""}`}
        </p>
      )}
      {!busy && program.updateAvailable && (
        <p className="leading-relaxed text-amber-600 dark:text-amber-500">
          {RISK[program.id]}
          {program.sizeBytes && ` It takes up about ${megabytes(program.sizeBytes)}.`}
        </p>
      )}
      {!busy && program.error && <p className="text-destructive">{program.error}</p>}
      {!busy && program.canGoBack && (
        <button
          type="button"
          onClick={() => goBack(program)}
          className="underline underline-offset-2 hover:text-foreground"
        >
          Go back to the version that came with OpenBook
        </button>
      )}
    </div>
  );
}
