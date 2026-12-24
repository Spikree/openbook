import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { chmod, mkdir, readdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import { paths } from "../paths.js";
import {
  activeProgram,
  binaryIn,
  isNewer,
  PROGRAMS,
  type ProgramId,
} from "./runtime.js";

/**
 * Updating Claude and Codex between OpenBook releases. New versions come from
 * npm, where the copies inside the app came from, and go in the app's own data
 * folder. The student's own Claude Code or Codex is never touched.
 *
 * A downloaded version has not been tested with OpenBook. The settings screen
 * says so before anything is downloaded, and offers the way back.
 */

const REGISTRY = "https://registry.npmjs.org";
const CHECK_EVERY_MS = 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** Older than this, with a newer one out, and the student is told about it. */
const TOO_OLD_DAYS = 60;

interface Release {
  /** the version people know: Claude Code's own, not its npm package's */
  version: string;
  packageVersion: string;
  tarball: string;
  integrity: string;
  /** space it takes once unpacked */
  sizeBytes: number | null;
}

export interface UpdateStatus {
  id: ProgramId;
  label: string;
  installed: string | null;
  latest: string | null;
  updateAvailable: boolean;
  tooOld: boolean;
  sizeBytes: number | null;
  /** running a downloaded version, with the built-in one to go back to */
  canGoBack: boolean;
  state: "idle" | "downloading" | "installing";
  loadedBytes: number;
  totalBytes: number | null;
  /** why the last check or update failed */
  error: string | null;
}

interface Job {
  state: "downloading" | "installing";
  loadedBytes: number;
  totalBytes: number | null;
}

const jobs = new Map<ProgramId, Job>();
const failures = new Map<ProgramId, string>();
const checks = new Map<ProgramId, { at: number; release: Promise<Release> }>();

export const isProgramId = (id: string): id is ProgramId => id in PROGRAMS;

async function fetchOk(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`The download site answered with ${res.status}`);
  return res;
}

const getJson = async (url: string) =>
  (await fetchOk(url, { signal: AbortSignal.timeout(15_000) })).json();

async function fetchRelease(id: ProgramId): Promise<Release> {
  const { mainPackage, platformRelease } = PROGRAMS[id];
  const main = (await getJson(`${REGISTRY}/${mainPackage}/latest`)) as {
    version: string;
    claudeCodeVersion?: string;
  };
  const { name, version } = platformRelease(main.version);
  const { dist } = (await getJson(`${REGISTRY}/${name}/${version}`)) as {
    dist: { tarball: string; integrity: string; unpackedSize?: number };
  };
  return {
    version: main.claudeCodeVersion ?? main.version,
    packageVersion: main.version,
    tarball: dist.tarball,
    integrity: dist.integrity,
    sizeBytes: dist.unpackedSize ?? null,
  };
}

/** The newest version, asked for at most once an hour. */
function latestRelease(id: ProgramId): Promise<Release> {
  const known = checks.get(id);
  if (known && Date.now() - known.at < CHECK_EVERY_MS) return known.release;
  const release = fetchRelease(id);
  checks.set(id, { at: Date.now(), release });
  // a failed check, e.g. while offline, is tried again next time
  release.catch(() => checks.delete(id));
  return release;
}

const versions = new Map<string, Promise<string | null>>();

/** Ask the program itself: "2.1.357 (Claude Code)", "codex-cli 0.180.0". */
function versionOf(binary: string): Promise<string | null> {
  let version = versions.get(binary);
  if (!version) {
    version = new Promise((resolve) => {
      execFile(
        binary,
        ["--version"],
        { cwd: dirname(binary), timeout: 20_000 },
        (_err, stdout) => resolve(stdout.match(/\d+\.\d+\.\d+/)?.[0] ?? null),
      );
    });
    versions.set(binary, version);
    void version.then((v) => v ?? versions.delete(binary));
  }
  return version;
}

const releaseDates = new Map<string, Promise<number | null>>();

/** When a version came out: npm stamps each file with the day it was published. */
function releasedAt(id: ProgramId, packageVersion: string): Promise<number | null> {
  const { name, version } = PROGRAMS[id].platformRelease(packageVersion);
  const url = `${REGISTRY}/${name}/-/${name.split("/").pop()}-${version}.tgz`;
  let date = releaseDates.get(url);
  if (!date) {
    date = fetchOk(url, { method: "HEAD", signal: AbortSignal.timeout(15_000) })
      .then((res) => Date.parse(res.headers.get("last-modified") ?? "") || null)
      .catch(() => null);
    releaseDates.set(url, date);
    void date.then((d) => d ?? releaseDates.delete(url));
  }
  return date;
}

export const isTooOld = (releasedAtMs: number | null, now = Date.now()) =>
  releasedAtMs !== null && now - releasedAtMs > TOO_OLD_DAYS * DAY_MS;

export async function updateStatus(id: ProgramId): Promise<UpdateStatus> {
  const program = activeProgram(id);
  let error = failures.get(id) ?? null;
  const [installed, latest] = await Promise.all([
    program ? versionOf(program.binary) : null,
    latestRelease(id).catch(() => {
      error ??= "Could not check for updates. Are you online?";
      return null;
    }),
  ]);
  const updateAvailable =
    !!latest && (!installed || isNewer(latest.version, installed));
  const job = jobs.get(id);

  return {
    id,
    label: PROGRAMS[id].label,
    installed,
    latest: latest?.version ?? null,
    updateAvailable,
    tooOld:
      updateAvailable &&
      !!program?.packageVersion &&
      isTooOld(await releasedAt(id, program.packageVersion)),
    sizeBytes: latest?.sizeBytes ?? null,
    canGoBack: !!program?.downloaded && program.hasBuiltIn,
    state: job?.state ?? "idle",
    loadedBytes: job?.loadedBytes ?? 0,
    totalBytes: job?.totalBytes ?? null,
    error,
  };
}

export const allUpdateStatuses = () =>
  Promise.all((Object.keys(PROGRAMS) as ProgramId[]).map(updateStatus));

/** Begin an update and return at once; `updateStatus` reports how it goes. */
export function startUpdate(id: ProgramId): void {
  if (jobs.has(id)) return;
  const job: Job = { state: "downloading", loadedBytes: 0, totalBytes: null };
  jobs.set(id, job);
  failures.delete(id);
  void install(id, job)
    .catch((err: NodeJS.ErrnoException) => {
      console.warn(`[updates] ${id}:`, err.message);
      failures.set(
        id,
        err.code === "ENOSPC"
          ? "There is not enough free disk space for the update."
          : `The update did not finish: ${err.message}`,
      );
    })
    .finally(() => jobs.delete(id));
}

async function install(id: ProgramId, job: Job): Promise<void> {
  const release = await latestRelease(id);
  const home = join(paths.runtimes, id);
  const partial = join(home, `.partial-${randomUUID()}`);
  const unpacked = join(partial, "package");
  try {
    await mkdir(unpacked, { recursive: true });
    const archive = join(partial, "download.tgz");
    await download(release, archive, job);

    job.state = "installing";
    await unpack(archive, unpacked);
    const binary = binaryIn(id, unpacked);
    if (!binary) throw new Error("The download has no program in it");
    await chmod(binary, 0o755);
    if (!(await versionOf(binary))) {
      throw new Error("The new version does not start on this computer");
    }

    // into place in one step, so a half-finished version is never picked up
    const target = join(home, release.packageVersion);
    await rm(target, { recursive: true, force: true });
    await rename(unpacked, target);
  } finally {
    await rm(partial, { recursive: true, force: true });
  }
}

/** Save the file, refusing it unless it is exactly what npm published. */
async function download(release: Release, file: string, job: Job): Promise<void> {
  const expected = release.integrity.match(/sha512-([A-Za-z0-9+/=]+)/)?.[1];
  if (!expected) throw new Error("The download cannot be checked");

  const res = await fetchOk(release.tarball);
  job.totalBytes = Number(res.headers.get("content-length")) || null;
  const hash = createHash("sha512");
  await pipeline(
    Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]),
    new Transform({
      transform(chunk: Buffer, _encoding, done) {
        hash.update(chunk);
        job.loadedBytes += chunk.length;
        done(null, chunk);
      },
    }),
    createWriteStream(file),
  );
  if (hash.digest("base64") !== expected) {
    throw new Error("The download was damaged. Please try again");
  }
}

/** With the system's own tar, which Windows has had since Windows 10. */
function unpack(archive: string, dir: string): Promise<void> {
  const tar =
    process.platform === "win32"
      ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
      : "tar";
  return new Promise((resolve, reject) => {
    // npm packages keep everything under one top folder
    execFile(tar, ["-xzf", archive, "-C", dir, "--strip-components=1"], (err) =>
      err ? reject(err) : resolve(),
    );
  });
}

/** Return to the version that came with OpenBook. */
export async function goBackToBuiltIn(id: ProgramId): Promise<void> {
  if (jobs.has(id)) throw new Error("An update is still running");
  failures.delete(id);
  await rm(join(paths.runtimes, id), { recursive: true, force: true });
}

/**
 * Startup housekeeping: remove unfinished downloads and versions no longer
 * used. Not done right after an update, when a chat may still be running on
 * the old one.
 */
export async function tidyDownloads(): Promise<void> {
  for (const id of Object.keys(PROGRAMS) as ProgramId[]) {
    const home = join(paths.runtimes, id);
    const active = activeProgram(id);
    const keep = active?.downloaded ? active.packageVersion : null;
    for (const name of await readdir(home).catch(() => [] as string[])) {
      if (name !== keep) await rm(join(home, name), { recursive: true, force: true });
    }
  }
}
