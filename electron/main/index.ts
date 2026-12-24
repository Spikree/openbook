import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from "electron";
import { join } from "node:path";

import { initDb } from "./db/index.js";
import { paths, resources } from "./paths.js";
import { startServer, type ServerHandle } from "./server.js";
import { sharesSpace, tidyBoxes } from "./services/box.js";
import { previewRoot } from "./services/library.js";
import { tidyDownloads } from "./services/updates.js";

const DEV_SERVER_URL = process.env.OPENBOOK_DEV_SERVER_URL;

/** Must match the navbar's height. */
const TITLE_BAR_HEIGHT = 64;

let server: ServerHandle | null = null;
let mainWindow: BrowserWindow | null = null;

function createWindow(handle: ServerHandle) {
  const config = encodeURIComponent(
    JSON.stringify({
      apiBaseUrl: `http://127.0.0.1:${handle.port}/api`,
      token: handle.token,
    }),
  );

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    // The navbar is the title bar on every platform. macOS keeps its traffic
    // lights (centred in the 64px bar); Windows and Linux get the native
    // minimise/maximise/close buttons drawn over the navbar's right edge via
    // the Window Controls Overlay, recoloured to match the theme over IPC.
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    ...(process.platform === "darwin"
      ? { trafficLightPosition: { x: 20, y: 25 } }
      : {
          titleBarOverlay: {
            height: TITLE_BAR_HEIGHT,
            color: "#ffffff",
            symbolColor: "#1f2330",
          },
          // the File/Edit menu bar would otherwise sit above the navbar
          autoHideMenuBar: true,
        }),
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      additionalArguments: [`--openbook-config=${config}`],
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow?.show());

  // External links open in the real browser, never in the app shell. Links
  // can come from model output and web pages, so only http(s) is handed to
  // the OS — never file:// or a custom protocol that launches another app.
  const openIfWeb = (target: string) => {
    try {
      const { protocol } = new URL(target);
      if (protocol === "http:" || protocol === "https:") {
        void shell.openExternal(target);
      }
    } catch {
      /* not a URL */
    }
  };
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openIfWeb(url);
    return { action: "deny" };
  });
  // a plain link click would otherwise navigate the app window itself away
  mainWindow.webContents.on("will-navigate", (event, target) => {
    try {
      const current = mainWindow?.webContents.getURL();
      if (current && new URL(target).origin === new URL(current).origin) return;
    } catch {
      /* unparseable target — block it below */
    }
    event.preventDefault();
    openIfWeb(target);
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  const url = DEV_SERVER_URL ?? `http://127.0.0.1:${handle.port}/`;
  // Purge the HTTP cache before loading: builds made before index.html was
  // served with no-store left stale copies behind, and a stale shell loads an
  // old bundle. Everything is served from loopback, so this costs nothing.
  void mainWindow.webContents.session
    .clearCache()
    .finally(() => mainWindow?.loadURL(url));
}

/**
 * The native directory picker is the whole point of doing this in Electron —
 * a browser can only hand over file contents, never a real path. The scope
 * preview is returned with it so the UI can show what linking would expose
 * before the user commits.
 */
ipcMain.handle("library:pickFolder", async () => {
  const window = mainWindow ?? undefined;
  const result = window
    ? await dialog.showOpenDialog(window, {
        properties: ["openDirectory"],
        title: "Choose a folder of study material",
        buttonLabel: "Use this folder",
      })
    : await dialog.showOpenDialog({ properties: ["openDirectory"] });

  if (result.canceled || !result.filePaths.length) return null;

  const path = result.filePaths[0];
  try {
    const { sample, ...preview } = previewRoot(path);
    return {
      ...preview,
      // agents work from copies; on another drive those take real space
      copiesTakeSpace: sample ? !(await sharesSpace(sample, paths.workspaces)) : false,
    };
  } catch (err) {
    return { path, error: (err as Error).message };
  }
});

/**
 * Native parts of the window that CSS cannot reach, kept in step with the
 * renderer's theme: nativeTheme drives dialogs (the folder picker), scrollbars
 * and form controls on every platform; the overlay colours recolour the
 * Windows/Linux minimise/maximise/close buttons to match the navbar.
 */
ipcMain.on(
  "window:appearance",
  (
    event,
    appearance: { color: string; symbolColor: string; mode: string },
  ) => {
    if (
      appearance?.mode === "light" ||
      appearance?.mode === "dark" ||
      appearance?.mode === "system"
    ) {
      nativeTheme.themeSource = appearance.mode;
    }

    if (process.platform === "darwin") return; // traffic lights adapt on their own
    const hex = /^#[0-9a-f]{6}$/i;
    if (!hex.test(appearance?.color) || !hex.test(appearance?.symbolColor)) return;
    try {
      BrowserWindow.fromWebContents(event.sender)?.setTitleBarOverlay({
        color: appearance.color,
        symbolColor: appearance.symbolColor,
        height: TITLE_BAR_HEIGHT,
      });
    } catch {
      /* platform without overlay support */
    }
  },
);

// A second instance would open a second SQLite handle on the same file and a
// second server; hand focus back to the running window instead.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    initDb(paths.db, resources.migrations);
    void tidyBoxes(paths.workspaces).catch((err) =>
      console.warn("[box] tidy failed:", (err as Error).message),
    );
    void tidyDownloads().catch((err) =>
      console.warn("[updates] tidy failed:", (err as Error).message),
    );
    server = await startServer(resources.renderer);
    createWindow(server);

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0 && server) {
        createWindow(server);
      }
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app.on("before-quit", async () => {
    await server?.close();
  });
}
