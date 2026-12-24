import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/**
 * Where the agent CLIs live and whether they are usable.
 *
 * Both ship with the app, as platform-specific optional dependencies of the
 * Claude Agent SDK and of `@openai/codex`.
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

/** The binary the SDK vendors, when the optional dependency is installed. */
function bundledClaudePath(): string | null {
  const platformPackage = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`;
  try {
    const entry = outsideArchive(
      require.resolve(`${platformPackage}/package.json`),
    );
    const binary = join(
      entry.replace(/package\.json$/, ""),
      process.platform === "win32" ? "claude.exe" : "claude",
    );
    return existsSync(binary) ? binary : null;
  } catch {
    return null;
  }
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
  // prefer the SDK's own binary — it is version-matched to the wrapper
  const executablePath = bundledClaudePath() ?? resolveOnPath("claude");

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

/**
 * The npm `codex` entry is a Node shim; inside Electron `process.execPath` is
 * Electron, not Node, so the native binary is located directly instead. The
 * vendor directory is globbed rather than mapped from a target triple, which
 * would otherwise need updating whenever a platform package is added.
 */
function codexBinaryIn(resolve: (id: string) => string): string | null {
  const platformPackage = `@openai/codex-${process.platform}-${process.arch}`;
  try {
    const root = dirname(
      outsideArchive(resolve(`${platformPackage}/package.json`)),
    );
    const vendor = join(root, "vendor");
    const binary = process.platform === "win32" ? "codex.exe" : "codex";
    for (const triple of readdirSync(vendor)) {
      const candidate = join(vendor, triple, "bin", binary);
      if (existsSync(candidate)) return candidate;
    }
  } catch {
    /* not installed */
  }
  return null;
}

export function codexExecutablePath(): string | null {
  const bundled = codexBinaryIn((id) => require.resolve(id));
  if (bundled) return bundled;

  const found = resolveOnPath("codex");
  if (!found) return null;
  // Codex's sandbox re-runs the program it was started as, which fails through
  // a link; and an npm install is a Node script with the real binary beside it
  const real = realpathSync(found);
  return real.endsWith(".js") ? codexBinaryIn(createRequire(real).resolve) : real;
}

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

let codexModelCache: CodexModel[] | null = null;

/**
 * Codex publishes its own model catalog, so the picker shows what the CLI
 * actually supports rather than a hard-coded list that goes stale.
 */
export function codexModels(): CodexModel[] {
  if (codexModelCache) return codexModelCache;
  const executablePath = codexExecutablePath();
  if (!executablePath) return [];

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
    codexModelCache = catalog.models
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
    codexModelCache = [];
  }
  return codexModelCache;
}
