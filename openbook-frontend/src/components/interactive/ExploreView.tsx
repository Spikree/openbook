import { Fragment } from "react";
import { ArrowDown, ArrowRight, ArrowUp } from "lucide-react";
import { amount } from "@/lib/interactive/format";
import type { Item } from "@/lib/interactive/read";
import { cn } from "@/lib/utils";
import { Boxes } from "./Boxes";
import { Graph } from "./Graph";

type Amount = number | string;
type Of<Kind extends Item["type"]> = Extract<Item, { type: Kind }>;

/** Everything that follows from the values picked, and how it just changed. */
export function ExploreView({ items, before }: { items: Item[]; before: Item[] | null }) {
  // compared by position, so only while the same things are shown
  const old = (item: Item, i: number) =>
    before?.[i]?.type === item.type ? before[i] : null;

  // numbers next to each other share a row
  const rows: { item: Item; i: number }[][] = [];
  items.forEach((item, i) => {
    const row = rows.at(-1);
    if (item.type === "number" && row?.[0].item.type === "number") row.push({ item, i });
    else rows.push([{ item, i }]);
  });

  return (
    <div className="space-y-4">
      {rows.map((row) => (
        <div
          key={row[0].i}
          className={cn(
            row[0].item.type === "number" &&
              "grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr))]",
          )}
        >
          {row.map(({ item, i }) => (
            <Fragment key={i}>{draw(item, old(item, i))}</Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}

/** `before` is the same kind of item, or null. */
function draw(item: Item, before: Item | null): React.ReactNode {
  switch (item.type) {
    case "number": {
      const was = before as Of<"number"> | null;
      return (
        <div className="rounded-lg border border-border bg-muted/60 px-3 py-2">
          <p className="text-xs text-muted-foreground">{item.label}</p>
          <p className="text-lg font-semibold tabular-nums">{amount(item.value, item.unit)}</p>
          <Was now={item.value} before={was?.value} unit={item.unit} />
        </div>
      );
    }
    case "bar": {
      const was = before as Of<"bar"> | null;
      const share = (n: number) => `${Math.min(Math.max(n / item.max, 0), 1) * 100}%`;
      return (
        <div className="space-y-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="font-medium">{item.label}</span>
            <span className="flex items-baseline gap-2">
              <Was now={item.value} before={was?.value} unit={item.unit} />
              <span className="font-semibold tabular-nums">{amount(item.value, item.unit)}</span>
            </span>
          </div>
          <div className="h-3 overflow-hidden rounded bg-muted-foreground/25">
            <div
              className="h-full rounded-r bg-primary transition-[width] duration-300 motion-reduce:transition-none"
              style={{ width: share(item.value) }}
            />
          </div>
        </div>
      );
    }
    case "text":
      return <p>{item.text}</p>;
    case "flow": {
      const was = before as Of<"flow"> | null;
      return (
        <ol className="flex flex-wrap items-center gap-2">
          {item.parts.map((part, i) => {
            const old = was?.parts[i]?.label === part.label ? was.parts[i].value : undefined;
            const changed = old !== undefined && old !== part.value;
            return (
              <li key={i} className="flex items-center gap-2">
                {i > 0 && (
                  <ArrowRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
                )}
                <div
                  className={cn(
                    "rounded-lg border px-3 py-2 transition-colors",
                    changed ? "border-primary bg-primary/10" : "border-border bg-muted/60",
                  )}
                >
                  <p className="text-xs text-muted-foreground">{part.label}</p>
                  <p className="font-semibold tabular-nums">{amount(part.value)}</p>
                  <Was now={part.value} before={old} />
                </div>
              </li>
            );
          })}
        </ol>
      );
    }
    case "list": {
      const was = before as Of<"list"> | null;
      return (
        <div className="space-y-1">
          <p className="font-medium">{item.label}</p>
          <Boxes cells={item.cells} mark={item.mark} before={was?.cells ?? null} />
        </div>
      );
    }
    case "graph":
      return <Graph graph={item} before={before as Of<"graph"> | null} />;
  }
}

/** "↑ was 12", when the last change moved it. */
function Was({ now, before, unit }: { now: Amount; before?: Amount; unit?: string }) {
  if (before === undefined || before === now) return null;
  const Arrow =
    typeof now === "number" && typeof before === "number"
      ? now > before
        ? ArrowUp
        : ArrowDown
      : null;
  return (
    <p className="flex items-center gap-1 text-xs text-muted-foreground">
      {Arrow && <Arrow aria-hidden className="h-3 w-3 shrink-0 text-primary" />}
      was {amount(before, unit)}
    </p>
  );
}
