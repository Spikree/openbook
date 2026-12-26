import { cn } from "@/lib/utils";

/** A list, one box per value with its position under it. */
export function Boxes({
  cells,
  mark,
  before,
}: {
  cells: string[];
  /** the ones being looked at */
  mark: number[];
  /** the list a moment ago, to point out what changed */
  before: string[] | null;
}) {
  if (!cells.length) return <span className="text-muted-foreground">empty</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {cells.map((cell, i) => (
        <span key={i} className="flex flex-col items-center gap-0.5">
          <span
            className={cn(
              "min-w-[2.25em] rounded border px-1.5 py-0.5 text-center font-mono transition-colors",
              mark.includes(i)
                ? "border-primary bg-primary text-primary-foreground"
                : before && before[i] !== cell
                  ? "border-primary bg-primary/15"
                  : "border-border bg-background",
            )}
          >
            {cell}
          </span>
          <span className="text-[0.7em] text-muted-foreground">{i}</span>
        </span>
      ))}
    </span>
  );
}
