import { api } from "@/api/client";
import { trackVoiceDownload } from "@/lib/voiceDownload";
import { useSettingsStore } from "@/store/settingsStore";

const SYSTEM_PREFERRED = [
  "Google UK English Female",
  "Google US English",
  "Samantha",
  "Karen",
  "Daniel",
  "Moira",
];

/** Something for the operating system's voice to say, in its best voice. */
export function systemUtterance(text: string, speed: number) {
  const utterance = new SpeechSynthesisUtterance(text);
  const voices = window.speechSynthesis.getVoices();
  const best = SYSTEM_PREFERRED.map((n) => voices.find((v) => v.name === n)).find(
    Boolean,
  );
  if (best) utterance.voice = best;
  utterance.rate = speed;
  return utterance;
}

/**
 * Whether to use the natural voice. The first time it is wanted this starts
 * its download, and the system voice is used meanwhile.
 */
export async function naturalVoiceReady(): Promise<boolean> {
  if (useSettingsStore.getState().ttsEngine === "system") return false;
  try {
    const status = await api.ttsStatus();
    if (status.state === "ready") return true;
    if (status.state !== "downloading") await api.ttsPrepare();
    // one live progress toast, however many times this is asked
    trackVoiceDownload();
  } catch {
    /* backend unreachable: system voice */
  }
  return false;
}
