import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";

import { paths } from "../../paths.js";
import {
  DEFAULT_VOICE,
  MODEL_ID,
  MODEL_WEIGHTS,
  VOICES,
  type WorkerIn,
  type WorkerOut,
} from "./shared.js";

/**
 * Local text-to-speech with Kokoro (Apache-2.0). The model is downloaded
 * once from Hugging Face into userData/models; after that, speech is made on
 * this computer and no text leaves it.
 *
 * It lives in the main process rather than the renderer because the
 * renderer's origin carries a per-launch port, so anything it cached would
 * be thrown away on every restart.
 */

export type TtsState = "absent" | "downloading" | "ready" | "error";

export interface TtsStatus {
  state: TtsState;
  /** 0–1 while downloading */
  progress?: number;
  /** bytes of the model weights, while downloading (0 until it starts) */
  loadedBytes?: number;
  totalBytes?: number;
  /** space the downloaded model takes, when it is on disk */
  diskBytes?: number;
  error?: string;
  voices: typeof VOICES;
  defaultVoice: string;
}

const cacheDir = () => paths.models;
const modelDir = () => join(cacheDir(), MODEL_ID);
const isDownloaded = () => existsSync(join(modelDir(), MODEL_WEIGHTS));

function dirBytes(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    total += entry.isDirectory() ? dirBytes(path) : statSync(path).size;
  }
  return total;
}

let worker: Worker | null = null;
let state: TtsState | null = null;
let progress = 0;
let loadedBytes = 0;
let totalBytes = 0;
let lastError: string | undefined;
let nextId = 1;
const pending = new Map<
  number,
  { resolve: (wav: Buffer) => void; reject: (err: Error) => void }
>();
const readyWaiters: { resolve: () => void; reject: (err: Error) => void }[] =
  [];

function settleReady(err?: Error) {
  for (const w of readyWaiters.splice(0)) err ? w.reject(err) : w.resolve();
}

function getWorker(): Worker {
  if (worker) return worker;
  // bundled beside index.cjs by scripts/build.mjs
  const w = new Worker(join(__dirname, "tts-worker.cjs"), {
    workerData: { cacheDir: cacheDir() },
  });

  w.on("message", (msg: WorkerOut) => {
    switch (msg.type) {
      case "progress":
        // also fires when loading from disk; only a missing model sets
        // "downloading" (in prepareTts), so a cached load never claims to be one
        progress = msg.total ? msg.loaded / msg.total : 0;
        loadedBytes = msg.loaded;
        totalBytes = msg.total;
        break;
      case "ready":
        state = "ready";
        lastError = undefined;
        settleReady();
        break;
      case "load-error":
        state = "error";
        lastError = msg.message;
        settleReady(new Error(msg.message));
        break;
      case "audio":
        pending.get(msg.id)?.resolve(Buffer.from(msg.wav));
        pending.delete(msg.id);
        break;
      case "speak-error":
        pending.get(msg.id)?.reject(new Error(msg.message));
        pending.delete(msg.id);
        break;
    }
  });

  // a crashed worker fails everything in flight; the next call starts afresh
  const fail = (err: Error) => {
    worker = null;
    state = "error";
    lastError = err.message;
    settleReady(err);
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };
  w.on("error", fail);
  w.on("exit", (code) => {
    if (worker === w) fail(new Error(`Voice engine stopped (code ${code})`));
  });

  worker = w;
  return w;
}

const post = (msg: WorkerIn) => getWorker().postMessage(msg);

export function ttsStatus(): TtsStatus {
  const current: TtsState =
    state ?? (isDownloaded() ? "ready" : "absent");
  return {
    // "ready" from disk alone means downloaded; it loads on first use
    state: current,
    ...(current === "downloading" ? { progress, loadedBytes, totalBytes } : {}),
    ...(current === "error" ? { error: lastError } : {}),
    ...(current === "ready" && isDownloaded() ? { diskBytes: dirBytes(modelDir()) } : {}),
    voices: VOICES,
    defaultVoice: DEFAULT_VOICE,
  };
}

/** Start the download (if needed) and load the model. Safe to call twice. */
export function prepareTts(): void {
  if ((state === "ready" && worker) || state === "downloading") return;
  if (!isDownloaded()) {
    state = "downloading";
    progress = 0;
    loadedBytes = 0;
    totalBytes = 0;
  }
  post({ type: "load" });
}

/** Resolves once the model is loaded, starting the load if necessary. */
function whenReady(): Promise<void> {
  if (state === "ready" && worker) return Promise.resolve();
  return new Promise((resolve, reject) => {
    readyWaiters.push({ resolve, reject });
    if (state !== "downloading") prepareTts();
  });
}

const VOICE_IDS = new Set<string>(VOICES.map((v) => v.id));

/** Speak one chunk of text; resolves to a 24 kHz WAV file. */
export async function synthesize(
  text: string,
  voice: string,
  speed: number,
): Promise<Buffer> {
  await whenReady();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    post({
      type: "speak",
      id,
      text,
      voice: VOICE_IDS.has(voice) ? voice : DEFAULT_VOICE,
      speed: Math.min(Math.max(speed || 1, 0.5), 2),
    });
  });
}

/**
 * Stop the engine; anything waiting on it fails rather than hanging.
 *
 * The worker is asked to exit rather than terminated: terminate() during
 * inference aborts the whole process (onnxruntime throws from native code).
 * It finishes the sentence it is on, so this can take a second or two; a
 * forced terminate is only the last resort for a worker that stops answering.
 */
export async function stopTts(): Promise<void> {
  const w = worker;
  // cleared first, so the exit handler treats this as deliberate
  worker = null;
  // forget "ready": it described the worker that is going away
  state = null;
  const stopped = new Error("The voice engine was stopped");
  settleReady(stopped);
  for (const p of pending.values()) p.reject(stopped);
  pending.clear();
  if (!w) return;

  const exited = new Promise<void>((resolve) => w.once("exit", () => resolve()));
  w.postMessage({ type: "shutdown" } satisfies WorkerIn);
  const timedOut = await Promise.race([
    exited.then(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 30_000)),
  ]);
  if (timedOut) await w.terminate();
}

/**
 * Remove the downloaded model. Refused mid-download: the worker is writing
 * those files. Afterwards the status is "absent" and Listen would download
 * it again.
 */
export async function deleteTtsModel(): Promise<void> {
  if (state === "downloading") {
    throw new Error("The voice is still downloading — wait for it to finish");
  }
  // the worker holds the model file open; it must be gone before the delete
  await stopTts();
  rmSync(modelDir(), { recursive: true, force: true });
}
