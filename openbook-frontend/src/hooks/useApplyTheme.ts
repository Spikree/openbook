import { useEffect } from "react";
import { resolveDark, useThemeStore } from "@/store/themeStore";
import { useSettingsStore } from "@/store/settingsStore";
import { hslVarToHex } from "@/lib/colors";

/**
 * Applies the theme to <html> and keeps the native window in step: the
 * Windows/Linux window buttons and Electron's native theme (dialogs, the
 * folder picker, scrollbars) cannot be styled by CSS.
 */
export function useApplyTheme() {
  const mode = useThemeStore((s) => s.mode);
  const themeId = useThemeStore((s) => s.themeId);
  // high contrast changes the navbar colour, so the window buttons must follow
  const highContrast = useSettingsStore((s) => s.highContrast);

  useEffect(() => {
    const root = document.documentElement;

    const apply = () => {
      // high contrast is white on black in every mode, so it needs the dark
      // variants too: light ones leave dark text on its black background
      root.classList.toggle("dark", highContrast || resolveDark(mode));
      root.classList.remove("light"); // left behind by the old toggle
      if (themeId === "default") root.removeAttribute("data-theme-id");
      else root.setAttribute("data-theme-id", themeId);

      const css = getComputedStyle(root);
      const color = hslVarToHex(css.getPropertyValue("--card"));
      const symbolColor = hslVarToHex(css.getPropertyValue("--foreground"));
      if (color && symbolColor) {
        window.openbook?.setAppearance?.({ color, symbolColor, mode });
      }
    };

    apply();

    // in System mode, follow the OS as it changes (e.g. sunset auto-dark)
    if (mode !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [mode, themeId, highContrast]);
}
