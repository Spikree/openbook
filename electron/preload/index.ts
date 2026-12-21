import { contextBridge, ipcRenderer } from "electron";

const PREFIX = "--openbook-config=";

/**
 * Main passes the loopback port and this launch's API token through
 * additionalArguments. Exposed read-only; the renderer never gets `require`.
 */
const raw = process.argv.find((a) => a.startsWith(PREFIX));

const config = raw
  ? (JSON.parse(decodeURIComponent(raw.slice(PREFIX.length))) as {
      apiBaseUrl: string;
      token: string;
    })
  : null;

contextBridge.exposeInMainWorld("openbook", {
  apiBaseUrl: config?.apiBaseUrl ?? null,
  token: config?.token ?? null,
  platform: process.platform,
  /** opens the native directory picker; resolves null if cancelled */
  pickFolder: () => ipcRenderer.invoke("library:pickFolder"),
  /** keep native window chrome in step with the theme (colours are #rrggbb) */
  setAppearance: (appearance: {
    color: string;
    symbolColor: string;
    mode: "light" | "dark" | "system";
  }) => ipcRenderer.send("window:appearance", appearance),
});
