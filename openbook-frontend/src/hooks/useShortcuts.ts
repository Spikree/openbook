import { useEffect, useRef } from "react";

const isMac = navigator.platform.startsWith("Mac");

/** "⌘B" on a Mac, "Ctrl+B" elsewhere. */
export const shortcutLabel = (key: string, alt = false) =>
  isMac ? `${alt ? "⌥" : ""}⌘${key}` : `Ctrl+${alt ? "Alt+" : ""}${key}`;

/**
 * App-wide shortcuts, held with ⌘ on a Mac and Ctrl elsewhere. Keys are the
 * character typed, with "alt+" in front when Alt/Option is also held.
 */
export function useShortcuts(shortcuts: Record<string, () => void>) {
  const latest = useRef(shortcuts);
  useEffect(() => {
    latest.current = shortcuts;
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // on a Mac, Ctrl+B and friends move the cursor in text boxes
      const held = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      // AltGr types characters on many keyboards, and arrives as Ctrl+Alt
      if (!held || e.shiftKey || e.getModifierState("AltGraph")) return;
      // Option changes the character typed (⌥B is ∫), so read the key itself
      const key = e.altKey
        ? `alt+${e.code.replace(/^Key/, "").toLowerCase()}`
        : e.key.toLowerCase();
      const run = latest.current[key];
      if (!run) return;
      e.preventDefault();
      // not behind an open window, or over and over while the key is held
      if (e.repeat || document.querySelector("[role=dialog]")) return;
      run();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
