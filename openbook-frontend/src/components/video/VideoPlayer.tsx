import { useState, useSyncExternalStore } from "react";
import {
  Captions,
  CaptionsOff,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Send,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useVideoPlayback } from "@/hooks/useVideoPlayback";
import { cn } from "@/lib/utils";
import { useBookDocuments, type Video } from "@/store/openBookStore";
import { useSettingsStore } from "@/store/settingsStore";
import { useUIStore } from "@/store/uiStore";
import { VideoScene } from "./VideoScene";

const SPEEDS = [0.6, 0.75, 0.9, 1, 1.15, 1.3];
const WORDS_PER_MINUTE = 150;

function lengthOf(video: Video, speed: number) {
  const words = video.scenes.reduce(
    (n, s) => n + s.narration.split(/\s+/).length,
    0,
  );
  const minutes = Math.max(1, Math.round(words / WORDS_PER_MINUTE / speed));
  return `About ${minutes} minute${minutes === 1 ? "" : "s"}`;
}

const onResize = (changed: () => void) => {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
};

/** Large text in a small window leaves too little room for the picture. */
function useCramped() {
  const height = useSyncExternalStore(onResize, () => window.innerHeight);
  const fontSize = useSettingsStore((s) => s.fontSize);
  return height / fontSize < 30;
}

export function VideoPlayer({ video }: { video: Video }) {
  const player = useVideoPlayback(video);
  const { scene, playing, ended } = player;
  const speed = useSettingsStore((s) => s.ttsSpeed);
  const setSpeed = useSettingsStore((s) => s.setTtsSpeed);
  const captions = useSettingsStore((s) => s.captions);
  const toggleCaptions = useSettingsStore((s) => s.toggleCaptions);
  const { setActiveDialog, setActiveReaderTab, setPendingChatMessage } = useUIStore();
  // chat refuses questions when no file is ticked
  const canAsk = useBookDocuments(video.openBookId).some((d) => d.included);
  const [question, setQuestion] = useState("");
  const last = video.scenes.length - 1;
  const cramped = useCramped();

  const ask = (e: React.FormEvent) => {
    e.preventDefault();
    const text = question.trim();
    if (!text) return;
    const { heading, narration } = video.scenes[scene];
    setActiveDialog(null);
    setActiveReaderTab("chat");
    setPendingChatMessage(
      `${text}\n\nThis is about "${heading || video.title}" in my video: "${narration}"`,
    );
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const on = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || on.closest("input, select")) return;
    if (e.key === "ArrowRight" && scene < last) player.goTo(scene + 1);
    else if (e.key === "ArrowLeft") player.goTo(scene - 1);
    // space on a button already presses it
    else if (e.key === " " && !on.closest("button")) player.toggle();
    else return;
    e.preventDefault();
  };

  // what to pick when the speed in Settings is between two of these
  const nearest = SPEEDS.reduce((a, b) =>
    Math.abs(b - speed) < Math.abs(a - speed) ? b : a,
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <header className="shrink-0 border-b border-border py-3 pl-6 pr-14">
        <DialogTitle className="truncate leading-normal">{video.title}</DialogTitle>
        <DialogDescription className={cn("text-xs", cramped && "sr-only")}>
          {lengthOf(video, speed)} · Part {scene + 1} of {video.scenes.length}
        </DialogDescription>
      </header>

      <div className="relative min-h-0 flex-1 bg-card">
        {video.scenes.map((s, i) => (
          <VideoScene
            key={s.id}
            scene={s}
            current={i === scene}
            reached={i === scene ? player.reached : 0}
            cramped={cramped}
          />
        ))}
      </div>

      {captions && (
        <p
          className={cn(
            "flex shrink-0 items-center justify-center border-t border-border bg-muted px-6 text-center text-foreground",
            cramped ? "min-h-12 py-1 text-sm" : "min-h-[4.5rem] py-2 text-base",
          )}
        >
          {player.waiting ? "Getting the voice ready…" : player.caption}
        </p>
      )}

      <div className={cn("shrink-0 border-t border-border px-6", cramped ? "py-1" : "space-y-3 py-3")}>
        <div className="flex gap-1">
          {video.scenes.map((s, i) => (
            <button
              key={s.id}
              type="button"
              onClick={() => player.goTo(i)}
              aria-label={`Part ${i + 1}: ${s.heading}`}
              aria-current={i === scene ? "step" : undefined}
              title={s.heading}
              className="group flex-1 rounded py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="block h-1.5 overflow-hidden rounded-full bg-muted-foreground/30 group-hover:bg-muted-foreground/50">
                <span
                  className="block h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none"
                  style={{
                    width: `${i < scene ? 100 : i === scene ? player.reached * 100 : 0}%`,
                  }}
                />
              </span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Previous part"
            title="Previous part (←)"
            disabled={scene === 0}
            onClick={() => player.goTo(scene - 1)}
          >
            <SkipBack />
          </Button>
          <Button className="w-24" autoFocus onClick={player.toggle}>
            {player.waiting ? (
              <Loader2 className="animate-spin" />
            ) : playing ? (
              <Pause />
            ) : ended ? (
              <RotateCcw />
            ) : (
              <Play />
            )}
            {playing ? "Pause" : ended ? "Replay" : "Play"}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Next part"
            title="Next part (→)"
            disabled={scene === last}
            onClick={() => player.goTo(scene + 1)}
          >
            <SkipForward />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Play this part again"
            title="Play this part again"
            onClick={() => player.goTo(scene)}
          >
            <RotateCcw />
          </Button>
          <select
            value={nearest}
            onChange={(e) => setSpeed(Number(e.target.value))}
            aria-label="Speed"
            title="Speed"
            className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Captions"
            aria-pressed={captions}
            title={captions ? "Hide captions" : "Show captions"}
            onClick={toggleCaptions}
            className={cn(captions && "text-primary hover:text-primary")}
          >
            {captions ? <Captions /> : <CaptionsOff />}
          </Button>

          {canAsk && !cramped && (
            <form onSubmit={ask} className="flex min-w-48 flex-1 items-center gap-2">
              <Input
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onFocus={player.pause}
                aria-label="Ask about this part"
                placeholder="Ask about this part…"
              />
              <Button
                type="submit"
                size="icon"
                aria-label="Ask in chat"
                title="Ask in chat"
                disabled={!question.trim()}
              >
                <Send />
              </Button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
