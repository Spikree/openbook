import { useRef, useState } from "react";
import { Maximize2, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useDrawing } from "@/hooks/useDrawing";
import { VisualFailed } from "./VisualFailed";

/** Below this share of its full size, a wide diagram scrolls instead. */
const SMALLEST = 0.7;

export function Diagram({ source, ready }: { source: string; ready: boolean }) {
  const box = useRef<HTMLElement>(null);
  const drawing = useDrawing(ready ? source : null, box, { padding: 24 });
  const [enlarged, setEnlarged] = useState(false);

  return (
    // a fixed width, or the box would be as wide as whatever is in it so far
    <figure
      ref={box}
      className="not-prose relative my-3 w-[44rem] max-w-full rounded-lg border border-border bg-card p-3 text-card-foreground"
    >
      {!drawing ? (
        <div
          role="status"
          className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground"
        >
          <Workflow className="h-4 w-4 animate-pulse" />
          Drawing a diagram…
        </div>
      ) : drawing.ok ? (
        <>
          <div className="overflow-x-auto">
            <img
              src={drawing.src}
              alt={drawing.alt}
              width={drawing.width}
              height={drawing.height}
              className="mx-auto h-auto max-w-full"
              style={{ minWidth: drawing.width * SMALLEST }}
            />
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Enlarge diagram"
            title="Enlarge"
            onClick={() => setEnlarged(true)}
            className="absolute right-1.5 top-1.5 h-7 w-7 bg-card text-muted-foreground hover:text-foreground"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </Button>
          <Dialog open={enlarged} onOpenChange={setEnlarged}>
            <DialogContent className="w-[calc(100vw-4rem)] max-w-none bg-card sm:max-w-none">
              <DialogTitle>Diagram</DialogTitle>
              <DialogDescription className="sr-only">
                A larger view of the diagram
              </DialogDescription>
              <div className="flex max-h-[calc(100vh-10rem)] overflow-auto">
                <img
                  src={drawing.src}
                  alt={drawing.alt}
                  className="m-auto h-auto max-w-none"
                  style={{ width: drawing.width * 1.6 }}
                />
              </div>
            </DialogContent>
          </Dialog>
        </>
      ) : (
        <VisualFailed
          message="This diagram couldn’t be drawn."
          request="The diagram in your last answer could not be drawn. Please draw it again, more simply."
          source={source}
        />
      )}
    </figure>
  );
}
