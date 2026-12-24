import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { paths } from "../paths.js";

/**
 * Where the agent CLIs live and whether they are usable.
 *
 * Both ship with the app, as platform-specific optional dependencies of the
 * Claude Agent SDK and of `@openai/codex`. The student can download a newer
 * version from Settings (see updates.ts); the newest of the two is used.
 */

/**
 * A packaged app keeps its files in one archive, app.asar. Electron lets Node
 * read inside it, so a program there looks present, but the system cannot start
 * it. electron-builder puts the real files beside it (`asarUnpack`).
 */
export const outsideArchive = (path: string) =>
  path.replace(/([\\/])app\.asar(?=[\\/])/, "$1app.asar.unpacked");

let cachedShellPath: string | null = null;

/**
 * A GUI-launched macOS app inherits a minimal PATH, not the login shell's, so
 * a user's `claude` in ~/.local/bin is invisible without asking the shell.
 */
function loginShellPath(): string {
  if (cachedShellPath !== null) return cachedShellPath;
  try {
    const shell = process.env.SHELL || "/bin/zsh";
    cachedShellPath = execFileSync(shell, ["-lic", "echo -n $PATH"], {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    cachedShellPath = process.env.PATH ?? "";
  }
  return cachedShellPath;
}

export function resolveOnPath(binary: string): string | null {
  const dirs = [
    ...loginShellPath().split(":"),
    join(homedir(), ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  for (const dir of dirs) {
    if (!dir) continue;
    const candidate = join(dir, binary);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const PLATFORM = `${process.platform}-${process.arch}`;

export type ProgramId = "claude" | "codex";

/** How each program is published on npm. */
export const PROGRAMS: Record<
  ProgramId,
  {
    label: string;
    mainPackage: string;
    /** where the copy inside the app is installed */
    builtInPackage: string;
    /** the package holding this computer's build of a version */
    platformRelease: (version: string) => { name: string; version: string };
  }
> = {
  claude: {
    label: "Claude Code",
    mainPackage: "@anthropic-ai/claude-agent-sdk",
    builtInPackage: `@anthropic-ai/claude-agent-sdk-${PLATFORM}`,
    platformRelease: (version) => ({
      name: `@anthropic-ai/claude-agent-sdk-${PLATFORM}`,
      version,
    }),
  },
  codex: {
    label: "Codex",
    mainPackage: "@openai/codex",
    builtInPackage: `@openai/codex-${PLATFORM}`,
    // builds are versions of the one package: 0.180.0-darwin-arm64
    platformRelease: (version) => ({
      name: "@openai/codex",
      version: `${version}-${PLATFORM}`,
    }),
  },
};

/** The program inside an unpacked package, if it is there. */
export function binaryIn(id: ProgramId, dir: string): string | null {
  const file = process.platform === "win32" ? `${id}.exe` : id;
  if (id === "claude") {
    const binary = join(dir, file);
    return existsSync(binary) ? binary : null;
  }
  // The vendor directory is globbed rather than mapped from a target triple,
  // which would otherwise need updating whenever a platform package is added.
  try {
    const vendor = join(dir, "vendor");
    for (const triple of readdirSync(vendor)) {
      const binary = join(vendor, triple, "bin", file);
      if (existsSync(binary)) return binary;
    }
  } catch {
    /* no vendor folder */
  }
  return null;
}

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

/** Whether version `a` comes after `b`. Anything but plain x.y.z does not. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [VERSION.exec(a), VERSION.exec(b)];
  if (!x || !y) return false;
  for (let i = 1; i <= 3; i++) {
    if (Number(x[i]) !== Number(y[i])) return Number(x[i]) > Number(y[i]);
  }
  return false;
}

interface PackagedProgram {
  binary: string;
  packageVersion: string;
}

function packagedProgram(id: ProgramId, dir: string): PackagedProgram | null {
  try {
    const binary = binaryIn(id, dir);
    const { version } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    return binary
      ? { binary, packageVersion: String(version).replace(`-${PLATFORM}`, "") }
      : null;
  } catch {
    return null;
  }
}

function builtInProgram(
  id: ProgramId,
  resolve: (id: string) => string = (name) => require.resolve(name),
): PackagedProgram | null {
  try {
    const entry = resolve(`${PROGRAMS[id].builtInPackage}/package.json`);
    return packagedProgram(id, dirname(outsideArchive(entry)));
  } catch {
    return null; // not installed
  }
}

/** The newest version downloaded from Settings: runtimes/<id>/<version>. */
function downloadedProgram(id: ProgramId): PackagedProgram | null {
  const home = join(paths.runtimes, id);
  if (!existsSync(home)) return null;
  let newest: PackagedProgram | null = null;
  for (const name of readdirSync(home)) {
    if (!VERSION.test(name)) continue; // a download still in progress
    const found = packagedProgram(id, join(home, name));
    if (found && (!newest || isNewer(found.packageVersion, newest.packageVersion))) {
      newest = found;
    }
  }
  return newest;
}

export interface ActiveProgram {
  binary: string;
  /** null for a copy the student installed themselves */
  packageVersion: string | null;
  downloaded: boolean;
  hasBuiltIn: boolean;
}

/**
 * The copy to run: the newer of the built-in and the downloaded one, so an
 * OpenBook release that ships something newer than an old download wins.
 */
export function activeProgram(id: ProgramId): ActiveProgram | null {
  const builtIn = builtInProgram(id);
  const downloaded = downloadedProgram(id);
  if (
    downloaded &&
    (!builtIn || isNewer(downloaded.packageVersion, builtIn.packageVersion))
  ) {
    return { ...downloaded, downloaded: true, hasBuiltIn: !!builtIn };
  }
  if (builtIn) return { ...builtIn, downloaded: false, hasBuiltIn: true };

  const own = ownProgram(id);
  return own
    ? { binary: own, packageVersion: null, downloaded: false, hasBuiltIn: false }
    : null;
}

/** A copy the student installed themselves, used only when there is no other. */
function ownProgram(id: ProgramId): string | null {
  const found = resolveOnPath(id);
  if (!found || id === "claude") return found;
  // Codex's sandbox re-runs the program it was started as, which fails through
  // a link; and an npm install is a Node script with the real binary beside it.
  // That script cannot be used: in here `process.execPath` is Electron.
  const real = realpathSync(found);
  return real.endsWith(".js")
    ? (builtInProgram(id, createRequire(real).resolve)?.binary ?? null)
    : real;
}

export interface RuntimeStatus {
  installed: boolean;
  authenticated: boolean;
  /** explicit path to hand the SDK, or null to let it resolve itself */
  executablePath: string | null;
  reason?: string;
}

/**
 * Credentials live in the OS keychain on macOS and a file elsewhere. This is a
 * presence check, not a validity check — an expired token still surfaces as a
 * normal error on first use.
 */
function hasClaudeCredentials(): boolean {
  if (process.env.ANTHROPIC_API_KEY) return true;

  if (process.platform === "darwin") {
    try {
      execFileSync(
        "security",
        ["find-generic-password", "-s", "Claude Code-credentials"],
        { timeout: 5000, stdio: "ignore" },
      );
      return true;
    } catch {
      return false;
    }
  }
  return existsSync(join(homedir(), ".claude", ".credentials.json"));
}

export function claudeRuntimeStatus(): RuntimeStatus {
  const executablePath = activeProgram("claude")?.binary ?? null;

  if (!executablePath) {
    return {
      installed: false,
      authenticated: false,
      executablePath: null,
      reason: "Claude Code is not installed yet",
    };
  }
  if (!hasClaudeCredentials()) {
    return {
      installed: true,
      authenticated: false,
      executablePath,
      reason: "Not signed in — run `claude` in a terminal to log in",
    };
  }
  return { installed: true, authenticated: true, executablePath };
}

// ───────────────────────── codex ─────────────────────────

export const codexExecutablePath = () => activeProgram("codex")?.binary ?? null;

export function codexRuntimeStatus(): RuntimeStatus {
  const executablePath = codexExecutablePath();
  if (!executablePath) {
    return {
      installed: false,
      authenticated: false,
      executablePath: null,
      reason: "Codex is not installed yet",
    };
  }

  // `codex login status` exits non-zero when signed out
  try {
    execFileSync(executablePath, ["login", "status"], {
      timeout: 10_000,
      stdio: "ignore",
    });
  } catch {
    return {
      installed: true,
      authenticated: false,
      executablePath,
      reason: "Not signed in — run `codex login` in a terminal",
    };
  }
  return { installed: true, authenticated: true, executablePath };
}

export interface CodexModel {
  id: string;
  label: string;
  /** reasoning levels the catalog lists for this model */
  efforts?: string[];
}

/** Per program file, so an updated Codex is asked again. */
let codexModelCache: { binary: string; models: CodexModel[] } | null = null;

/**
 * Codex publishes its own model catalog, so the picker shows what the CLI
 * actually supports rather than a hard-coded list that goes stale.
 */
export function codexModels(): CodexModel[] {
  const executablePath = codexExecutablePath();
  if (!executablePath) return [];
  if (codexModelCache?.binary === executablePath) return codexModelCache.models;
  let models: CodexModel[] = [];

  try {
    const raw = execFileSync(executablePath, ["debug", "models"], {
      encoding: "utf8",
      timeout: 15_000,
      maxBuffer: 32 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const catalog = JSON.parse(raw) as {
      models: {
        slug: string;
        display_name: string;
        visibility?: string;
        priority?: number;
        supported_reasoning_levels?: { effort: string }[];
      }[];
    };
    models = catalog.models
      .filter((m) => m.visibility === "list")
      .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99))
      .map((m) => {
        const efforts = (m.supported_reasoning_levels ?? []).map((l) => l.effort);
        return {
          id: m.slug,
          label: m.display_name,
          ...(efforts.length ? { efforts } : {}),
        };
      });
  } catch {
    /* an unreadable catalog leaves the list empty */
  }
  codexModelCache = { binary: executablePath, models };
  return models;
}
