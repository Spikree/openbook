import { app } from "electron";
import { join } from "node:path";

/**
 * All mutable state lives under Electron's userData dir, so an uninstall or a
 * reset is a single directory. In dev, a suffixed dir keeps real study
 * material away from throwaway test data.
 */
const root = app.isPackaged
  ? app.getPath("userData")
  : join(app.getPath("userData"), "dev");

export const paths = {
  root,
  db: join(root, "openbook.db"),
  /** managed folders — one per OpenBook, where uploads land */
  library: join(root, "library"),
  /** per-OpenBook agent working directories */
  workspaces: join(root, "workspaces"),
  /** kept empty: where to start a program that has no files to work on */
  empty: join(root, "empty"),
  /** downloaded ML models (Kokoro read-aloud voice) */
  models: join(root, "models"),
  /** newer versions of Claude and Codex, downloaded from Settings */
  runtimes: join(root, "runtimes"),
};

/**
 * Migrations and renderer assets are read-only app resources: alongside the
 * bundle when packaged, in the repo when not.
 */
export const resources = {
  migrations: app.isPackaged
    ? join(process.resourcesPath, "drizzle")
    : join(app.getAppPath(), "drizzle"),
  renderer: app.isPackaged
    ? join(process.resourcesPath, "renderer")
    : join(app.getAppPath(), "openbook-frontend", "dist"),
};

export const libraryDirFor = (openbookId: string) =>
  join(paths.library, openbookId);

export const workspaceDirFor = (openbookId: string) =>
  join(paths.workspaces, openbookId);
