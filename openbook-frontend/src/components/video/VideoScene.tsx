import { useRef } from "react";
import { FileText } from "lucide-react";
import { useDrawing } from "@/hooks/useDrawing";
import { cn } from "@/lib/utils";
import type { VideoScene as Scene } from "@/store/openBookStore";

/** How far a small diagram may be blown up to fill the picture. */
const LARGEST = 1.5;
/** Below this share of its full size, a big one scrolls instead. */
const smallest = (cramped: boolean) => (cramped ? 0.5 : 0.6);

/**
 * One scene. They all stay mounted on top of each other, so that every
 * diagram is ready before its scene starts.
 */
export function VideoScene({
  scene,
  current,
  reached,
  cramped,
}: {
  scene: Scene;
  current: boolean;
  /** how much of the narration has been said, which brings in the key words */
  reached: number;
  cramped: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const drawing = useDrawing(scene.diagram, box, { fitHeight: true });
  // one that cannot be drawn is left out: the words still explain it
  const hasPicture = scene.diagram !== null && drawing?.ok !== false;
  const shown = Math.ceil(scene.points.length * reached);
  const file = scene.source?.file.split("/").pop();

  return (
    <section
      aria-label={scene.heading}
      inert={!current}
      className={cn(
        "absolute inset-0 flex flex-col overflow-y-auto transition-opacity duration-500 motion-reduce:transition-none",
        cramped ? "gap-2 px-6 py-2" : "gap-4 p-6",
        current ? "opacity-100" : "opacity-0",
      )}
    >
      <h3
        className={cn(
          "shrink-0 font-semibold text-foreground",
          cramped ? "text-base" : "text-xl",
        )}
      >
        {scene.heading}
      </h3>

      {scene.diagram !== null && (
        <div
          ref={box}
          className={cn("min-h-[150px] flex-1 overflow-auto", !hasPicture && "hidden")}
        >
          {drawing?.ok && (
            <img
              src={drawing.src}
              alt={drawing.alt}
              className="mx-auto h-full w-full object-contain"
              style={{
                maxWidth: drawing.width * LARGEST,
                minWidth: drawing.width * smallest(cramped),
                minHeight: drawing.height * smallest(cramped),
              }}
            />
          )}
        </div>
      )}

      {scene.points.length > 0 && (
        <ul
          className={cn(
            "flex shrink-0 gap-x-3 gap-y-2",
            hasPicture
              ? "flex-wrap justify-center"
              : "my-auto flex-col items-center gap-y-3 text-lg",
          )}
        >
          {scene.points.map((point, i) => (
            <li
              key={i}
              className={cn(
                "rounded-lg border border-border bg-muted px-3 py-1.5 font-medium text-foreground transition duration-500 motion-reduce:transition-none",
                i >= shown && "translate-y-2 opacity-0",
              )}
            >
              {point}
            </li>
          ))}
        </ul>
      )}

      {file && (
        <p
          title={scene.source?.file}
          className="flex shrink-0 items-center justify-center gap-1.5 text-xs text-muted-foreground"
        >
          <FileText className="h-3 w-3 shrink-0" />
          <span className="truncate">
            {file}
            {scene.source?.page ? ` · p. ${scene.source.page}` : ""}
          </span>
        </p>
      )}
    </section>
  );
}
