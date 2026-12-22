import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { paths } from "../../paths.js";
import { SCRATCH_DIR } from "../box.js";

/**
 * Codex works through a shell, so what confines it is the operating system: a
 * permission profile that lets its commands read the private folder and write
 * to one scratch folder, with no network and nothing else on the disk.
 */

const PROFILE = "openbook";

/** A TOML basic string; JSON's escapes are a subset of TOML's. */
const toml = (s: string) => JSON.stringify(s);

/** Config that applies the lock. `--sandbox` must not be passed as well: it
 * makes Codex ignore profiles entirely. */
export function lockArgs(
  executable: string,
  workspaceDir: string,
  scratchDir: string,
): string[] {
  const binary = realpathSync(executable);
  const rules: [path: string, access: "read" | "write"][] = [
    [":minimal", "read"], // system tools such as cat and grep
    [realpathSync(workspaceDir), "read"],
    [realpathSync(scratchDir), "write"],
    // Codex re-runs its own program inside the sandbox. Only the program and
    // the tools shipped beside it: its home folder holds the login.
    [binary, "read"],
  ];
  for (const extra of ["codex-path", "codex-resources"]) {
    const dir = join(dirname(dirname(binary)), extra);
    if (existsSync(dir)) rules.push([dir, "read"]);
  }
  const table = rules.map(([path, access]) => `${toml(path)}=${toml(access)}`).join(",");
  return [
    "-c",
    `default_permissions=${toml(PROFILE)}`,
    "-c",
    `permissions.${PROFILE}.filesystem={${table}}`,
  ];
}

/**
 * Codex features that reach past the folder or have no place in a study
 * session. Its own image viewer goes too: view_pdf_page covers it.
 */
const UNWANTED = [
  "apps",
  "browser_use",
  "browser_use_external",
  "computer_use",
  "hooks",
  "image_generation",
  "in_app_browser",
  "memories",
  "multi_agent",
  "multi_agent_v2",
  "plugins",
  "remote_plugin",
  "view_image",
];

const features = new Map<string, Promise<string[]>>();

/** Only names this version knows: it may reject the others. */
export function disableArgs(executable: string): Promise<string[]> {
  const binary = realpathSync(executable);
  let args = features.get(binary);
  if (!args) {
    args = run(binary, ["features", "list"], dirname(binary)).then((output) => {
      const known = new Set(output.split("\n").map((l) => l.split(/\s+/)[0]));
      return UNWANTED.filter((f) => known.has(f)).flatMap((f) => ["--disable", f]);
    });
    features.set(binary, args);
  }
  return args;
}

const run = (file: string, args: string[], cwd: string) =>
  new Promise<string>((resolve) => {
    execFile(file, args, { cwd, timeout: 20_000 }, (_err, stdout) => resolve(stdout));
  });

const checks = new Map<string, Promise<boolean>>();

/**
 * Prove the lock before trusting it: from inside the sandbox, a dummy file in
 * the folder must open and one just outside it must not. Both halves matter —
 * without the first, a Codex that cannot run the check at all would look safe.
 * A pass is remembered per Codex binary; a failure is tried again next time.
 */
export function lockWorks(executable: string): Promise<boolean> {
  const binary = realpathSync(executable);
  let check = checks.get(binary);
  if (!check) {
    check = testLock(binary).catch((err: Error) => {
      console.warn("[codex] lock check failed:", err.message);
      return false;
    });
    checks.set(binary, check);
    void check.then((ok) => ok || checks.delete(binary));
  }
  return check;
}

async function testLock(binary: string): Promise<boolean> {
  // the script below is POSIX; until Windows has its own, Codex stays off there
  if (process.platform === "win32") return false;

  await mkdir(paths.root, { recursive: true });
  // in the app's data folder, not the temp folder, which Codex may read
  const dir = await mkdtemp(join(paths.root, "lock-check-"));
  try {
    const box = join(dir, "box");
    const scratch = join(box, SCRATCH_DIR);
    await mkdir(scratch, { recursive: true });
    const inside = randomUUID();
    const outside = randomUUID();
    await writeFile(join(box, "inside.txt"), inside);
    await writeFile(join(dir, "outside.txt"), outside);

    const output = await run(
      binary,
      [
        "sandbox",
        "-C",
        box,
        ...lockArgs(binary, box, scratch),
        "-P",
        PROFILE,
        "--",
        "/bin/sh",
        "-c",
        'cat inside.txt; "$1" --version >/dev/null 2>&1 && echo RUNS; cat ../outside.txt; echo x > inside.txt && echo WROTE',
        "sh",
        binary,
      ],
      box,
    );
    return (
      output.includes(inside) &&
      output.includes("RUNS") &&
      !output.includes(outside) &&
      !output.includes("WROTE")
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
