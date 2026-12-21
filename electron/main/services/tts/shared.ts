/** Shared by the worker and the main-process service — no side effects here. */

export const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";

/** The weights file the q8 model loads; its presence means "downloaded". */
export const MODEL_WEIGHTS = "onnx/model_quantized.onnx";

/**
 * The voices offered, best first. Grades are Kokoro's own (VOICES in
 * kokoro-js); lower-graded voices are left out — they sound noticeably worse.
 */
export const VOICES = [
  { id: "af_heart", label: "Heart", accent: "American", grade: "A" },
  { id: "af_bella", label: "Bella", accent: "American", grade: "A−" },
  { id: "af_nicole", label: "Nicole", accent: "American", grade: "B−" },
  { id: "bf_emma", label: "Emma", accent: "British", grade: "B−" },
  { id: "am_michael", label: "Michael", accent: "American", grade: "C+" },
  { id: "am_fenrir", label: "Fenrir", accent: "American", grade: "C+" },
  { id: "bm_george", label: "George", accent: "British", grade: "C" },
] as const;

export const DEFAULT_VOICE = "af_heart";

export type WorkerIn =
  | { type: "load" }
  /** finish the current sentence, free the model, then exit */
  | { type: "shutdown" }
  | { type: "speak"; id: number; text: string; voice: string; speed: number };

export type WorkerOut =
  | { type: "progress"; loaded: number; total: number }
  | { type: "ready" }
  | { type: "load-error"; message: string }
  | { type: "audio"; id: number; wav: ArrayBuffer }
  | { type: "speak-error"; id: number; message: string };
