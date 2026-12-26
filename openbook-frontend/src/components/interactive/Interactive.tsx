import { useRef } from "react";
import { RotateCcw, SlidersHorizontal } from "lucide-react";
import { VisualFailed } from "@/components/chat/VisualFailed";
import { Button } from "@/components/ui/button";
import { useInteractive } from "@/hooks/useInteractive";
import { ExploreView } from "./ExploreView";
import { Inputs } from "./Inputs";
import { StepsView } from "./StepsView";

/**
 * Something the student can play with: they change a value and see everything
 * that depends on it change. The AI writes the sums, in code that runs sealed
 * off from the app (see lib/interactive/runner.ts), and this draws the rest.
 */
export function Interactive({ source, ready }: { source: string; ready: boolean }) {
  const box = useRef<HTMLElement>(null);
  const { shown, failed, problem, values, change, reset } = useInteractive(
    ready ? source : null,
    box,
  );
  const isChanged = shown?.spec.inputs.some(
    (i) => JSON.stringify(values[i.key]) !== JSON.stringify(i.value),
  );

  return (
    <figure
      ref={box}
      className="not-prose my-3 w-[44rem] max-w-full rounded-lg border border-border bg-card p-4 text-card-foreground"
    >
      {failed ? (
        <VisualFailed
          message="This interactive explanation didn’t work."
          request="The interactive explanation in your last answer did not work. Please make it again, more simply."
          source={source}
        />
      ) : !shown ? (
        <div
          role="status"
          className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground"
        >
          <SlidersHorizontal className="h-4 w-4 animate-pulse" />
          Making something you can play with…
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex min-h-8 items-center justify-between gap-3">
            <figcaption className="text-base font-semibold">{shown.spec.title}</figcaption>
            {isChanged && (
              <Button variant="ghost" size="sm" onClick={reset}>
                <RotateCcw />
                Reset
              </Button>
            )}
          </div>
          {shown.spec.inputs.length > 0 && (
            <Inputs
              inputs={shown.spec.inputs}
              values={values}
              onChange={change}
            />
          )}
          {problem && (
            <p role="alert" className="rounded-lg border border-border bg-muted px-3 py-2">
              {problem}
            </p>
          )}
          {shown.result.kind === "steps" ? (
            <StepsView
              key={shown.run}
              code={shown.spec.code}
              values={values}
              run={shown.result}
              before={shown.before?.kind === "steps" ? shown.before : null}
              autoPlay={shown.run > 1}
            />
          ) : (
            <ExploreView
              items={shown.result.items}
              before={shown.before?.kind === "explore" ? shown.before.items : null}
            />
          )}
        </div>
      )}
    </figure>
  );
}
