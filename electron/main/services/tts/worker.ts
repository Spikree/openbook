import { parentPort, workerData } from "node:worker_threads";

import {
  MODEL_ID,
  MODEL_WEIGHTS,
  type WorkerIn,
  type WorkerOut,
} from "./shared.js";

/**
 * Runs Kokoro off the main thread. Synthesis stalls its event loop for
 * ~150 ms per sentence, which would stutter the chat stream and the API
 * server if it ran in the main process.
 */

interface Kokoro {
  model: { dispose(): Promise<unknown> };
  generate(
    text: string,
    options: { voice: string; speed: number },
  ): Promise<{ toWav(): ArrayBuffer }>;
}

// Both packages are ESM; a constructed import() survives the CJS bundle
// (the same trick claude.ts uses for the Agent SDK).
const importEsm = new Function("specifier", "return import(specifier)") as (
  specifier: string,
) => Promise<any>;

const port = parentPort!;
const send = (msg: WorkerOut, transfer?: ArrayBuffer[]) =>
  port.postMessage(msg, transfer);

let model: Promise<Kokoro> | null = null;

function load(): Promise<Kokoro> {
  model ??= (async () => {
    const { env } = await importEsm("@huggingface/transformers");
    // kokoro-js imports the same module instance, so this applies to it
    env.cacheDir = (workerData as { cacheDir: string }).cacheDir;

    const { KokoroTTS } = await importEsm("kokoro-js");
    const tts = (await KokoroTTS.from_pretrained(MODEL_ID, {
      dtype: "q8",
      device: "cpu",
      progress_callback: (p: {
        status: string;
        file?: string;
        loaded?: number;
        total?: number;
      }) => {
        // Only the weights file is reported: it is ~92 of the ~97 MB, and
        // summing files whose totals appear one after another would make
        // the percentage jump backwards when the big file starts.
        if (p.status !== "progress" || !p.total || !p.file?.endsWith(MODEL_WEIGHTS)) {
          return;
        }
        send({ type: "progress", loaded: p.loaded ?? 0, total: p.total });
      },
    })) as Kokoro;
    send({ type: "ready" });
    return tts;
  })();
  // a failed download must be retryable, not cached as failed forever
  model.catch((err: Error) => {
    model = null;
    send({ type: "load-error", message: err.message });
  });
  return model;
}

// one synthesis at a time; requests queue behind each other
let queue: Promise<unknown> = Promise.resolve();
let shuttingDown = false;

port.on("message", (msg: WorkerIn) => {
  if (msg.type === "load") {
    load().catch(() => {});
    return;
  }
  if (msg.type === "shutdown") {
    // Never be terminated mid-inference: killing the thread while
    // onnxruntime is inside native code aborts the whole app. So finish the
    // sentence in progress, release the model's session, and exit cleanly.
    shuttingDown = true;
    void queue.then(async () => {
      try {
        await (await model)?.model.dispose();
      } catch {
        /* nothing loaded, or it failed to load */
      }
      process.exit(0);
    });
    return;
  }
  queue = queue.then(async () => {
    if (shuttingDown) {
      send({ type: "speak-error", id: msg.id, message: "The voice engine was stopped" });
      return;
    }
    try {
      const tts = await load();
      const audio = await tts.generate(msg.text, {
        voice: msg.voice,
        speed: msg.speed,
      });
      const wav = audio.toWav();
      send({ type: "audio", id: msg.id, wav }, [wav]);
    } catch (err) {
      send({ type: "speak-error", id: msg.id, message: (err as Error).message });
    }
  });
});
