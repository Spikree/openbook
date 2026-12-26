import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Clapperboard, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useOpenBookStore } from "@/store/openBookStore";
import { useUIStore } from "@/store/uiStore";
import { VideoPlayer } from "./VideoPlayer";

/** Asks what a new video should explain, and plays one that is made. */
export function VideoDialog({ openBookId }: { openBookId: string }) {
  const activeDialog = useUIStore((s) => s.activeDialog);
  const setActiveDialog = useUIStore((s) => s.setActiveDialog);
  const open = activeDialog?.type === "video";
  const videoId = open ? activeDialog.videoId : null;
  const video = useOpenBookStore((s) => (videoId ? s.videos[videoId] : undefined));

  return (
    <Dialog open={open} onOpenChange={(next) => !next && setActiveDialog(null)}>
      {video ? (
        <DialogContent
          key={video.id}
          className="flex h-[calc(100vh-2rem)] max-h-[52rem] w-[calc(100vw-2rem)] max-w-5xl flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl"
        >
          <VideoPlayer video={video} />
        </DialogContent>
      ) : (
        <NewVideo openBookId={openBookId} />
      )}
    </Dialog>
  );
}

function NewVideo({ openBookId }: { openBookId: string }) {
  const generateVideo = useOpenBookStore((s) => s.generateVideo);
  const { makingVideoFor, setMakingVideoFor, setActiveDialog } = useUIStore();
  const navigate = useNavigate();
  const [topic, setTopic] = useState("");

  const make = async (e: React.FormEvent) => {
    e.preventDefault();
    setMakingVideoFor(openBookId);
    try {
      const videoId = await generateVideo(openBookId, topic.trim());
      const { activeDialog } = useUIStore.getState();
      // still waiting here: show it. Otherwise do not interrupt.
      if (activeDialog?.type === "video" && activeDialog.videoId === null) {
        setActiveDialog({ type: "video", videoId });
      } else {
        toast.success("Your video is ready", {
          duration: 15_000,
          action: {
            label: "Watch",
            onClick: () => {
              void navigate({ to: "/reader/$openBookId", params: { openBookId } });
              setActiveDialog({ type: "video", videoId });
            },
          },
        });
      }
    } catch {
      // store handles toast
    } finally {
      setMakingVideoFor(null);
    }
  };

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Explain as video</DialogTitle>
        <DialogDescription>
          A short narrated video made from your ticked files, with pictures and
          captions.
        </DialogDescription>
      </DialogHeader>
      {makingVideoFor ? (
        <div role="status" className="flex items-center gap-3 rounded-lg bg-muted p-4">
          <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" />
          <div>
            <p className="font-medium text-foreground">Making your video…</p>
            <p className="text-xs text-muted-foreground">
              This can take a minute or two. You can close this and keep studying.
            </p>
          </div>
        </div>
      ) : (
        <form onSubmit={make} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="video-topic" className="text-sm font-medium text-foreground">
              What should it explain?
            </label>
            <Input
              id="video-topic"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              maxLength={300}
              placeholder="For example: how photosynthesis works"
            />
            <p className="text-xs text-muted-foreground">
              Leave it empty for the main ideas in your ticked files.
            </p>
          </div>
          <Button type="submit" className="w-full">
            <Clapperboard />
            Make video
          </Button>
        </form>
      )}
    </DialogContent>
  );
}
