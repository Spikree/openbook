import { useCallback, useEffect, useMemo, useState } from "react";
import { createNarrator } from "@/lib/narrator";
import { speakableText, speechChunks } from "@/lib/speech";
import { useSettingsStore } from "@/store/settingsStore";
import type { Video } from "@/store/openBookStore";

/** A breath between scenes, so the new picture is seen before the voice. */
const SCENE_PAUSE_MS = 700;

/** Where the student stopped watching each video, until the app is closed. */
const stoppedAt = new Map<string, number>();

interface Position {
  scene: number;
  /** which line of the narration, one sentence each */
  line: number;
  /** goes up when a scene is started over */
  take: number;
}

/**
 * Plays a video: says each line in turn and moves the scenes along with it.
 * Opens paused, at the scene the student left it on.
 */
export function useVideoPlayback(video: Video) {
  const speed = useSettingsStore((s) => s.ttsSpeed);
  const lines = useMemo(
    () =>
      video.scenes.map((s) => {
        const said = speechChunks(speakableText(s.narration), 1, 220);
        return said.length ? said : [s.heading || video.title];
      }),
    [video],
  );
  const [at, setAt] = useState<Position>(() => ({
    scene: Math.min(stoppedAt.get(video.id) ?? 0, video.scenes.length - 1),
    line: 0,
    take: 0,
  }));
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  /** the line whose voice is taking a while to start */
  const [waitingFor, setWaitingFor] = useState<Position | null>(null);

  const [narrator] = useState(() => createNarrator(speed));
  useEffect(() => () => narrator.close(), [narrator]);
  useEffect(() => narrator.setSpeed(speed), [narrator, speed]);
  useEffect(() => {
    stoppedAt.set(video.id, ended ? 0 : at.scene);
  }, [video.id, at.scene, ended]);

  useEffect(() => {
    if (!playing) return;
    const { scene, line } = at;
    const isLastLine = line + 1 >= lines[scene].length;
    const isLastScene = scene + 1 >= lines.length;
    let current = true;
    let slow: ReturnType<typeof setTimeout>;

    const start = setTimeout(
      async () => {
        slow = setTimeout(() => setWaitingFor(at), 500);
        const said = await narrator.say(lines[scene][line], () => {
          clearTimeout(slow);
          setWaitingFor(null);
          const next = isLastLine ? lines[scene + 1]?.[0] : lines[scene][line + 1];
          if (next) narrator.prepare(next);
        });
        clearTimeout(slow);
        if (!said || !current) return;
        if (!isLastLine) setAt({ ...at, line: line + 1 });
        else if (!isLastScene) setAt({ ...at, scene: scene + 1, line: 0 });
        else {
          setPlaying(false);
          setEnded(true);
        }
      },
      line === 0 && scene > 0 ? SCENE_PAUSE_MS : 0,
    );
    return () => {
      current = false;
      clearTimeout(start);
      clearTimeout(slow);
      narrator.hush();
    };
  }, [playing, at, lines, narrator]);

  const goTo = useCallback(
    (scene: number) => {
      narrator.rewind();
      setEnded(false);
      setAt((prev) => ({
        scene: Math.max(0, Math.min(scene, lines.length - 1)),
        line: 0,
        take: prev.take + 1,
      }));
    },
    [narrator, lines],
  );

  const toggle = () => {
    if (ended) goTo(0);
    setPlaying(!playing);
  };

  const sceneLines = lines[at.scene];
  return {
    scene: at.scene,
    caption: sceneLines[at.line],
    /** how much of this scene has been reached, 0 to 1 */
    reached: ended ? 1 : (at.line + 1) / sceneLines.length,
    playing,
    ended,
    waiting: playing && waitingFor === at,
    toggle,
    pause: () => setPlaying(false),
    goTo,
  };
}
