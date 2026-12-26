import workerSource from "./worker.js?raw";
import { readResult, readSpec, type Result, type Spec, type Values } from "./read";

/**
 * Runs code an AI wrote. That AI has read the student's files, and a file can
 * carry instructions for it, so the code is treated as hostile.
 *
 * It runs in a worker, inside a hidden frame with no origin and a policy that
 * refuses every request. The worker is what matters: a page can still give
 * things away by looking up a web address or through WebRTC, whatever its
 * policy, and a worker has no page. It cannot see the app, the student's files
 * or the internet, only the numbers it is given.
 */
const POLICY =
  "default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:";

/** Only passes messages on. Nothing the AI wrote runs here. */
const FRAME = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>
let worker;
onmessage = ({ data }) => {
  if (data.source === undefined) return worker?.postMessage(data);
  worker = new Worker(URL.createObjectURL(new Blob([data.source])));
  worker.onmessage = (e) => parent.postMessage(e.data, "*");
  worker.onerror = (e) => {
    e.preventDefault();
    parent.postMessage(JSON.stringify({ error: e.message || "It could not start" }), "*");
  };
};
</script>`;

/** A loop that never ends is stopped after this. */
const TIME_LIMIT_MS = 3000;
const START_LIMIT_MS = 10_000;

export class TooSlow extends Error {}

export interface Runner {
  /** What it has to show. Rejects when the code does not work at all. */
  spec: Promise<Spec>;
  run: (values: Values) => Promise<Result>;
  /** Stops it, whatever it is doing. */
  close: () => void;
}

export function createRunner(source: string): Runner {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.hidden = true;
  frame.srcdoc = FRAME;

  const waiting = new Map<
    number,
    { resolve: (message: Record<string, unknown>) => void; reject: (e: Error) => void }
  >();
  // the first message has no id: it describes the explanation, or says why not
  const START = 0;
  let nextId = 1;

  const settle = (id: number, act: (w: NonNullable<ReturnType<typeof waiting.get>>) => void) => {
    const waiter = waiting.get(id);
    waiting.delete(id);
    if (waiter) act(waiter);
  };
  const expect = (id: number, limit = TIME_LIMIT_MS) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(
        () => settle(id, (w) => w.reject(new TooSlow("It ran for too long"))),
        limit,
      );
      const stop = <T>(then: (value: T) => void) => (value: T) => {
        clearTimeout(timer);
        then(value);
      };
      waiting.set(id, { resolve: stop(resolve), reject: stop(reject) });
    });

  const onMessage = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || typeof event.data !== "string") return;
    let message: Record<string, unknown>;
    try {
      message = Object(JSON.parse(event.data));
    } catch {
      return;
    }
    const { id, error } = message;
    settle(typeof id === "number" ? id : START, (w) =>
      error === undefined
        ? w.resolve(message)
        : w.reject(new Error(String(error).slice(0, 300))),
    );
  };
  window.addEventListener("message", onMessage);

  const started = expect(START, START_LIMIT_MS);
  frame.onload = () =>
    frame.contentWindow?.postMessage({ source: `${workerSource}\n;${source}` }, "*");
  document.body.append(frame);

  const spec = started.then((message) => readSpec(message.spec));
  return {
    spec,
    async run(values) {
      const { kind } = await spec;
      const id = nextId++;
      const answer = expect(id);
      frame.contentWindow?.postMessage({ id, values }, "*");
      return readResult(kind, (await answer).result);
    },
    close() {
      window.removeEventListener("message", onMessage);
      frame.remove();
      for (const id of [...waiting.keys()]) {
        settle(id, (w) => w.reject(new Error("closed")));
      }
    },
  };
}
