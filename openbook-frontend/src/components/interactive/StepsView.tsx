import { useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw, StepBack, StepForward } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Result, Value, Variable } from "@/lib/interactive/read";
import { cn } from "@/lib/utils";
import { Boxes } from "./Boxes";

type Steps = Extract<Result, { kind: "steps" }>;

/** Long runs play faster, so that none takes much over half a minute. */
const pace = (steps: number) => Math.min(1100, Math.max(120, 35_000 / steps));

/**
 * Walks through some code a line at a time. The parent gives it a new key for
 * each run, so a change starts it over.
 */
export function StepsView({
  code,
  values,
  run,
  before,
  autoPlay,
}: {
  code: string;
  values: Record<string, Value>;
  run: Steps;
  before: Steps | null;
  /** the student changed something, so show what it does */
  autoPlay: boolean;
}) {
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(autoPlay);
  const last = run.steps.length - 1;
  const step = run.steps[at];
  const ended = at >= last;

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(
      () => (ended ? setPlaying(false) : setAt(at + 1)),
      pace(run.steps.length),
    );
    return () => clearTimeout(timer);
  }, [playing, at, ended, run]);

  if (!step) return <p className="text-muted-foreground">Nothing happens with these values.</p>;

  const go = (to: number) => {
    setPlaying(false);
    setAt(Math.min(Math.max(to, 0), last));
  };
  const toggle = () => {
    if (ended && !playing) setAt(0);
    setPlaying(!playing);
  };
  const output = run.output.slice(0, step.printed);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        <Code code={code} values={values} line={step.line} />
        <div className="min-w-0 flex-[1_1_12rem] space-y-3">
          <Variables vars={step.vars} before={at > 0 ? run.steps[at - 1].vars : []} mark={step.mark} />
          {run.output.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">Printed</p>
              <pre className="max-h-32 min-h-[2.25em] overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-background px-3 py-1.5 font-mono">
                {output.join("\n")}
              </pre>
            </div>
          )}
        </div>
      </div>

      {run.steps.some((s) => s.note) && (
        <p aria-live={playing ? "off" : "polite"} className="min-h-[1.6em]">
          {step.note}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" className="w-24" onClick={toggle}>
          {playing ? <Pause /> : ended ? <RotateCcw /> : <Play />}
          {playing ? "Pause" : ended ? "Replay" : "Play"}
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Step back"
          title="Step back"
          disabled={at === 0}
          onClick={() => go(at - 1)}
        >
          <StepBack />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Next step"
          title="Next step"
          disabled={ended}
          onClick={() => go(at + 1)}
        >
          <StepForward />
        </Button>
        <input
          type="range"
          min={0}
          max={last}
          value={at}
          aria-label="Step"
          aria-valuetext={`Step ${at + 1} of ${last + 1}`}
          onChange={(e) => go(Number(e.target.value))}
          className="min-w-24 flex-1 accent-primary"
        />
        <span className="text-xs tabular-nums text-muted-foreground">
          Step {at + 1} of {last + 1}
        </span>
      </div>

      {run.cut && (
        <p className="text-xs text-muted-foreground">
          It goes on for longer than this. Only the first {last + 1} steps are shown.
        </p>
      )}
      {(run.result !== null || (before && before.steps.length !== run.steps.length)) && (
        <p className="rounded-lg border border-border bg-muted/60 px-3 py-2">
          {run.result !== null && (
            <>
              Ends with <strong className="font-mono">{run.result}</strong>
              {before && before.result !== null && before.result !== run.result && (
                <span className="text-muted-foreground">
                  {" "}
                  (before the change: <span className="font-mono">{before.result}</span>)
                </span>
              )}
              <span className="text-muted-foreground"> · </span>
            </>
          )}
          {last + 1} step{last ? "s" : ""}
          {before && before.steps.length !== run.steps.length && (
            <span className="text-muted-foreground"> (before: {before.steps.length})</span>
          )}
        </p>
      )}
    </div>
  );
}

function Code({
  code,
  values,
  line,
}: {
  code: string;
  values: Record<string, Value>;
  line: number;
}) {
  const box = useRef<HTMLPreElement>(null);
  // keeps the current line in view, without moving the chat
  useEffect(() => {
    const el = box.current!;
    const row = el.children[line] as HTMLElement | undefined;
    if (!row) return;
    const over = row.offsetTop + row.offsetHeight - (el.scrollTop + el.clientHeight);
    if (over > 0) el.scrollTop += over;
    else if (row.offsetTop < el.scrollTop) el.scrollTop = row.offsetTop;
  }, [line]);

  return (
    <pre
      ref={box}
      className="relative max-h-80 min-w-0 flex-[2_1_17rem] overflow-auto rounded-lg border border-border bg-background py-2 font-mono text-foreground"
    >
      {code.split("\n").map((text, i) => (
        <span
          key={i}
          aria-current={i === line ? "step" : undefined}
          className={cn(
            "block w-max min-w-full border-l-4 pr-3",
            i === line ? "border-primary bg-primary/15" : "border-transparent",
          )}
        >
          <span aria-hidden className="inline-block w-8 select-none pr-2 text-right text-muted-foreground">
            {i + 1}
          </span>
          {text.split(/(\{\{\s*\w+\s*\}\})/).map((part, j) => {
            const key = part.match(/^\{\{\s*(\w+)\s*\}\}$/)?.[1];
            const value = key === undefined ? undefined : values[key];
            if (value === undefined) return part;
            return (
              <mark key={j} className="rounded bg-primary px-1 text-primary-foreground">
                {Array.isArray(value) ? value.join(", ") : String(value)}
              </mark>
            );
          })}
        </span>
      ))}
    </pre>
  );
}

function Variables({
  vars,
  before,
  mark,
}: {
  vars: Variable[];
  before: Variable[];
  mark: number[];
}) {
  if (!vars.length) return null;
  return (
    <dl className="space-y-2">
      {vars.map((v) => {
        const old = before.find((o) => o.name === v.name);
        const changed = !v.cells && old?.text !== v.text;
        return (
          <div key={v.name} className={cn(v.cells ? "space-y-1" : "flex items-baseline gap-2")}>
            <dt className="font-mono text-muted-foreground">{v.name}</dt>
            <dd className="min-w-0">
              {v.cells ? (
                <Boxes cells={v.cells} mark={mark} before={old?.cells ?? null} />
              ) : (
                <span
                  className={cn(
                    "inline-block break-all rounded border px-2 py-0.5 font-mono transition-colors",
                    changed ? "border-primary bg-primary/15" : "border-border bg-background",
                  )}
                >
                  {v.text}
                </span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
