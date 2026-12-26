import { toast } from "sonner";
import { api } from "@/api/client";
import { naturalVoiceReady, systemUtterance } from "@/lib/voice";
import { useSettingsStore } from "@/store/settingsStore";

/** Roughly how fast people talk, for when there is no voice at all. */
const WORDS_PER_SECOND = 2.5;

export interface Narrator {
  /**
   * Says one line. Resolves to true once it has been said, or false if it was
   * hushed first; saying the same line again then carries on where it stopped.
   */
  say: (line: string, onStart: () => void) => Promise<boolean>;
  /** Gets a line ready, so there is no gap before it. */
  prepare: (line: string) => void;
  hush: () => void;
  /** Hushes, and starts the line from the beginning next time. */
  rewind: () => void;
  setSpeed: (speed: number) => void;
  /** Stops and forgets every recording. */
  close: () => void;
}

/**
 * Reads the lines of a video. The natural voice is recorded at normal speed
 * and sped up or slowed down as it plays, so changing speed is instant and
 * never means recording a line again.
 */
export function createNarrator(initialSpeed: number): Narrator {
  let speed = initialSpeed;
  // null until the first line, and after a pause while the system voice is used
  let natural: Promise<boolean> | null = null;
  const recordings = new Map<string, Promise<Blob>>();
  let playing: { line: string; audio: HTMLAudioElement; url: string } | null = null;
  // settles the line being said, if there is one
  let interrupt: (() => void) | null = null;

  const record = (line: string) => {
    let blob = recordings.get(line);
    if (!blob) {
      blob = api.ttsSpeak(line, useSettingsStore.getState().ttsVoice, 1);
      // a line prepared but never reached must not surface as an error
      blob.catch(() => recordings.delete(line));
      recordings.set(line, blob);
    }
    return blob;
  };

  const drop = () => {
    if (!playing) return;
    playing.audio.pause();
    URL.revokeObjectURL(playing.url);
    playing = null;
  };

  /** Runs one way of saying a line, which `hush` can cut short. */
  const until = (start: (done: () => void, fail: (e: Error) => void) => () => void) =>
    new Promise<boolean>((resolve, reject) => {
      const settle = (run: () => void) => {
        interrupt = null;
        run();
      };
      const stop = start(
        () => settle(() => resolve(true)),
        (err) => settle(() => reject(err)),
      );
      interrupt = () =>
        settle(() => {
          stop();
          resolve(false);
        });
    });

  const playRecording = (blob: Blob, line: string, onStart: () => void) =>
    until((done, fail) => {
      if (playing?.line !== line) {
        drop();
        const url = URL.createObjectURL(blob);
        playing = { line, url, audio: new Audio(url) };
      }
      const { audio } = playing!;
      audio.playbackRate = speed;
      audio.onplaying = onStart;
      audio.onended = () => {
        drop();
        done();
      };
      audio.onerror = () => {
        drop();
        fail(new Error("Could not play the audio"));
      };
      audio.play().catch((err: Error) => {
        // pausing before it starts is not a failure
        if (err.name !== "AbortError") fail(err);
      });
      return () => audio.pause();
    });

  /** No voice: keep each line on screen for as long as saying it would take. */
  const waitOut = (line: string, onStart: () => void) =>
    until((done) => {
      onStart();
      const words = line.split(/\s+/).length;
      const timer = setTimeout(done, (words / WORDS_PER_SECOND / speed) * 1000);
      return () => clearTimeout(timer);
    });

  const saySystem = async (line: string, onStart: () => void) => {
    const synth = window.speechSynthesis;
    if (!synth?.getVoices().length) return waitOut(line, onStart);
    try {
      return await until((done, fail) => {
        synth.cancel();
        const utterance = systemUtterance(line, speed);
        let stopped = false;
        utterance.onstart = onStart;
        utterance.onend = () => stopped || done();
        utterance.onerror = () => stopped || fail(new Error("no voice"));
        synth.speak(utterance);
        return () => {
          stopped = true;
          synth.cancel();
        };
      });
    } catch {
      return waitOut(line, onStart);
    }
  };

  // the list of system voices loads in the background once it is asked for
  window.speechSynthesis?.getVoices();

  // tells a line that has not started yet that something else came first
  let turn = 0;

  return {
    async say(line, onStart) {
      const mine = ++turn;
      natural ??= naturalVoiceReady();
      if (await natural) {
        try {
          const blob = await record(line);
          if (mine !== turn) return false;
          return await playRecording(blob, line, onStart);
        } catch (err) {
          if (mine !== turn) return false;
          natural = Promise.resolve(false);
          toast.error("The natural voice stopped. Carrying on with the system voice.", {
            description: err instanceof Error ? err.message : undefined,
          });
        }
      }
      if (mine !== turn) return false;
      return saySystem(line, onStart);
    },
    prepare(line) {
      void natural?.then((yes) => {
        if (yes) void record(line).catch(() => {});
      });
    },
    hush() {
      turn++;
      interrupt?.();
      // the natural voice may have finished downloading by the next line
      void natural?.then((yes) => {
        if (!yes) natural = null;
      });
    },
    rewind() {
      this.hush();
      drop();
    },
    setSpeed(next) {
      speed = next;
      if (playing) playing.audio.playbackRate = next;
    },
    close() {
      this.rewind();
      recordings.clear();
    },
  };
}
