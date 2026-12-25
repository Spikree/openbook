import { useContext, useEffect, useRef, useState } from "react";
import { Maximize2, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { drawDiagram, type Drawing } from "@/lib/diagram";
import { DiagramRetry } from "@/lib/diagramRetry";
import { useSettingsStore } from "@/store/settingsStore";
import { useResolvedDark, useThemeStore } from "@/store/themeStore";

/**
 * Finished drawings, so that one does not flash when a streamed answer is
 * replaced by its saved copy, or when the student comes back to a chat.
 */
const drawings = new Map<string, Drawing>();
const MAX_KEPT = 60;

function keep(key: string, drawing: Drawing) {
  if (drawings.size >= MAX_KEPT) {
    drawings.delete(drawings.keys().next().value!);
  }
  drawings.set(key, drawing);
}

/** Below this share of its full size, a wide diagram scrolls instead. */
const SMALLEST = 0.7;

export function Diagram({ source, ready }: { source: string; ready: boolean }) {
  const isDark = useResolvedDark();
  const themeId = useThemeStore((s) => s.themeId);
  const { highContrast, dyslexiaFont, fontSize } = useSettingsStore();
  const dark = isDark || highContrast;
  const key = JSON.stringify([
    source,
    highContrast ? "high-contrast" : themeId,
    dark,
    dyslexiaFont,
    fontSize,
  ]);

  const box = useRef<HTMLElement>(null);
  const [drawing, setDrawing] = useState(() => drawings.get(key));
  const [enlarged, setEnlarged] = useState(false);
  const retry = useContext(DiagramRetry);

  useEffect(() => {
    if (!ready) return;
    let current = true;
    void (async () => {
      let next = drawings.get(key);
      if (!next) {
        try {
          // 24px of padding
          const width = (box.current?.clientWidth ?? 0) - 24;
          next = await drawDiagram(source, { dark, dyslexiaFont, fontSize }, width);
          keep(key, next);
        } catch (err) {
          console.error("Could not load the diagram drawer", err);
          next = { ok: false };
        }
      }
      if (current) setDrawing(next);
    })();
    return () => {
      current = false;
    };
  }, [key, ready, source, dark, dyslexiaFont, fontSize]);

  return (
    // a fixed width, or the box would be as wide as whatever is in it so far
    <figure
      ref={box}
      className="not-prose relative my-3 w-[44rem] max-w-full rounded-lg border border-border bg-card p-3 text-card-foreground"
    >
      {!ready || !drawing ? (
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
        <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between gap-3">
            <p>This diagram couldn’t be drawn.</p>
            {retry && (
              <Button variant="outline" size="sm" onClick={retry}>
                Try again
              </Button>
            )}
          </div>
          <details className="text-muted-foreground">
            <summary className="cursor-pointer">Show what the AI wrote</summary>
            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono">
              {source}
            </pre>
          </details>
        </div>
      )}
    </figure>
  );
}
