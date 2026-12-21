import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import {
  deleteTtsModel,
  prepareTts,
  synthesize,
  ttsStatus,
} from "../services/tts/index.js";

/**
 * Read-aloud. The renderer splits text into sentence-sized chunks and asks
 * for them one at a time, so playback starts after the first sentence
 * instead of after the whole answer.
 */
export const ttsRoute = new Hono();

// Kokoro handles ~510 phoneme tokens per call; the renderer sends far less
const MAX_CHARS = 600;

ttsRoute.get("/status", (c) => c.json(ttsStatus()));

ttsRoute.post("/prepare", (c) => {
  prepareTts();
  return c.json(ttsStatus());
});

ttsRoute.delete("/model", async (c) => {
  try {
    await deleteTtsModel();
  } catch (err) {
    throw new HTTPException(409, { message: (err as Error).message });
  }
  return c.json(ttsStatus());
});

ttsRoute.post("/speak", async (c) => {
  const { text, voice, speed } = await c.req.json<{
    text?: string;
    voice?: string;
    speed?: number;
  }>();
  const clean = (text ?? "").trim();
  if (!clean) throw new HTTPException(400, { message: "Nothing to read" });
  if (clean.length > MAX_CHARS) {
    throw new HTTPException(400, { message: "Text chunk too long" });
  }

  let wav: Buffer;
  try {
    wav = await synthesize(clean, voice ?? "", Number(speed) || 1);
  } catch (err) {
    // engine stopped or failed — the renderer falls back to the system voice
    throw new HTTPException(503, { message: (err as Error).message });
  }
  return new Response(new Uint8Array(wav), {
    headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" },
  });
});
