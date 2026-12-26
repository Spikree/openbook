import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { Result, Spec, Value, Values } from "@/lib/interactive/read";
import { createRunner, TooSlow, type Runner } from "@/lib/interactive/runner";

/** The code is stopped when it has not been used for this long. */
const IDLE_MS = 20_000;
/** Changes closer together than this are one change, such as a slider's drag. */
const SAME_CHANGE_MS = 800;

interface Shown {
  spec: Spec;
  result: Result;
  /** what it showed before the last change, to compare with */
  before: Result | null;
  /** goes up with every result */
  run: number;
}

/**
 * Runs an interactive explanation, once it has been scrolled into view, and
 * again whenever the student changes one of its values.
 */
export function useInteractive(
  source: string | null,
  box: RefObject<HTMLElement | null>,
) {
  const [values, setValues] = useState<Values>({});
  const [shown, setShown] = useState<Shown | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /** why the values just picked show nothing new */
  const [problem, setProblem] = useState<string | null>(null);
  const update = useRef<((values: Values) => void) | null>(null);

  useEffect(() => {
    if (source === null) return;
    let runner: Runner | null = null;
    let idle: ReturnType<typeof setTimeout>;
    let closed = false;
    let busy = false;
    let next: Values | null = null;
    let lastChange = 0;

    const stop = () => {
      runner?.close();
      runner = null;
    };
    const start = async () => {
      try {
        runner = createRunner(source);
        const spec = await runner.spec;
        const initial = Object.fromEntries(spec.inputs.map((i) => [i.key, i.value]));
        const result = await runner.run(initial);
        if (closed) return;
        setValues(initial);
        setShown({ spec, result, before: null, run: 1 });
        idle = setTimeout(stop, IDLE_MS);
      } catch (err) {
        stop();
        if (!closed) setFailed((err as Error).message);
      }
    };

    // while one set of values is worked out, only the newest of the rest waits
    const work = async () => {
      if (busy) return;
      busy = true;
      clearTimeout(idle);
      while (next && !closed) {
        const wanted: Values = next;
        next = null;
        const isNewChange = Date.now() - lastChange > SAME_CHANGE_MS;
        lastChange = Date.now();
        try {
          runner ??= createRunner(source);
          const result = await runner.run(wanted);
          if (closed) return;
          setProblem(null);
          setShown((was) =>
            was && {
              ...was,
              result,
              before: isNewChange ? was.result : was.before,
              run: was.run + 1,
            },
          );
        } catch (err) {
          if (closed) return;
          if (err instanceof TooSlow) stop();
          setProblem(
            err instanceof TooSlow
              ? "That took too long to work out. Try a smaller value."
              : "It can't work that one out. Try another value.",
          );
        }
      }
      busy = false;
      idle = setTimeout(stop, IDLE_MS);
    };
    update.current = (wanted) => {
      next = wanted;
      void work();
    };

    const seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        seen.disconnect();
        void start();
      },
      // early enough that it is seldom seen loading. The margin has to be the
      // chat's own: `rootMargin` stops at the edge of a scrolling box.
      { scrollMargin: "800px" } as IntersectionObserverInit,
    );
    if (box.current) seen.observe(box.current);

    return () => {
      closed = true;
      seen.disconnect();
      clearTimeout(idle);
      stop();
      update.current = null;
    };
  }, [source, box]);

  const set = useCallback((next: Values) => {
    setValues(next);
    update.current?.(next);
  }, []);

  return {
    shown,
    failed,
    problem,
    values,
    change: (key: string, value: Value) => set({ ...values, [key]: value }),
    reset: () =>
      shown && set(Object.fromEntries(shown.spec.inputs.map((i) => [i.key, i.value]))),
  };
}
