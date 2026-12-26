import { useEffect, useState, type RefObject } from "react";
import { drawDiagram, type Drawing } from "@/lib/diagram";
import { useSettingsStore } from "@/store/settingsStore";
import { useResolvedDark, useThemeStore } from "@/store/themeStore";

/**
 * Finished drawings, so that one does not flash when a streamed answer is
 * replaced by its saved copy, or when the student comes back to a chat.
 */
const drawings = new Map<string, Drawing>();
const MAX_KEPT = 60;

function keep(key: string, drawing: Drawing) {
  if (drawings.size >= MAX_KEPT) {
    drawings.delete(drawings.keys().next().value!);
  }
  drawings.set(key, drawing);
}

/**
 * Draws a diagram in the student's theme, font and text size, and again when
 * those change. Undefined until it is drawn, or while `source` is null.
 *
 * It is laid out to suit `box`: its width, less `padding`, and for `fitHeight`
 * its height too.
 */
export function useDrawing(
  source: string | null,
  box: RefObject<HTMLElement | null>,
  { padding = 0, fitHeight = false } = {},
): Drawing | undefined {
  const isDark = useResolvedDark();
  const themeId = useThemeStore((s) => s.themeId);
  const { highContrast, dyslexiaFont, fontSize } = useSettingsStore();
  const dark = isDark || highContrast;
  const key = JSON.stringify([
    source,
    highContrast ? "high-contrast" : themeId,
    dark,
    dyslexiaFont,
    fontSize,
    fitHeight,
  ]);
  const [drawing, setDrawing] = useState(() => drawings.get(key));

  useEffect(() => {
    if (source === null) return;
    let current = true;
    void (async () => {
      let next = drawings.get(key);
      if (!next) {
        const { clientWidth = 0, clientHeight = 0 } = box.current ?? {};
        try {
          next = await drawDiagram(
            source,
            { dark, dyslexiaFont, fontSize },
            {
              width: clientWidth - padding,
              height: fitHeight ? clientHeight - padding : 0,
            },
          );
          keep(key, next);
        } catch (err) {
          console.error("Could not load the diagram drawer", err);
          next = { ok: false };
        }
      }
      if (current) setDrawing(next);
    })();
    return () => {
      current = false;
    };
  }, [key, source, dark, dyslexiaFont, fontSize, box, padding, fitHeight]);

  return source === null ? undefined : drawing;
}
