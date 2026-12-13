import { timingSafeEqual } from "node:crypto";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// A fresh launch link from a daemon that already runs (T36). The Mac app starts the daemon
// when it opens. When one already holds the data folder, the app reuses it: it runs
// `main.ts --reuse`, which reads this file and asks the running daemon for a new link.
//
// The file names the daemon's pid, port, and a random secret. Only this user can read it
// (mode 0600), so only this user's programs can ask for a link. A browser page cannot read
// the file, and the route refuses any request that carries an Origin header.

export const DAEMON_INFO_FILE = "kivobotd.json";
export const LAUNCH_SECRET_HEADER = "x-kivobot-launch-secret";
/** A link from the route stops working after this long if nobody uses it. */
export const LAUNCH_LINK_TTL_MS = 2 * 60 * 1000;

export interface DaemonInfo {
  pid: number;
  port: number;
  secret: string;
}

export interface DaemonInfoFile {
  /** False when the file could not be written. The daemon runs on; only reuse fails. */
  written: boolean;
  error?: string;
  /** Deletes the file if it is still this daemon's. */
  remove(): void;
}

/** Writes the info file for this daemon. It never throws: the daemon is already listening. */
export function writeDaemonInfo(dataDir: string, info: DaemonInfo): DaemonInfoFile {
  const path = join(dataDir, DAEMON_INFO_FILE);
  const text = JSON.stringify(info);
  try {
    // The lock already proved no live daemon owns this folder, so an old file is stale.
    try {
      unlinkSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    writeFileSync(path, text, { mode: 0o600, flag: "wx" });
  } catch (error) {
    return { written: false, error: String(error), remove() {} };
  }
  return {
    written: true,
    remove() {
      try {
        if (readFileSync(path, "utf8") === text) unlinkSync(path);
      } catch {
        // Already gone.
      }
    },
  };
}

export function readDaemonInfo(dataDir: string): DaemonInfo | null {
  try {
    const value = JSON.parse(
      readFileSync(join(dataDir, DAEMON_INFO_FILE), "utf8"),
    ) as Partial<DaemonInfo>;
    if (
      typeof value.pid !== "number" ||
      typeof value.port !== "number" ||
      typeof value.secret !== "string" ||
      value.secret.length === 0
    ) {
      return null;
    }
    return { pid: value.pid, port: value.port, secret: value.secret };
  } catch {
    return null;
  }
}

/** True when the request is not from a browser page and carries the daemon's secret. */
export function launchRequestOk(req: Request, secret: string): boolean {
  if (req.headers.get("origin") !== null) return false;
  const given = req.headers.get(LAUNCH_SECRET_HEADER);
  if (given === null) return false;
  const left = Buffer.from(given);
  const right = Buffer.from(secret);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Asks the daemon named in the data folder's info file for a fresh launch link. `holderPid` is
 * the pid in the data folder's lock: a file that names another process is stale and is not
 * trusted. The link must point at the port the file names.
 */
export async function requestLaunchLink(
  dataDir: string,
  holderPid: number,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const info = readDaemonInfo(dataDir);
  if (info === null || info.pid !== holderPid) return null;
  try {
    const res = await fetchImpl(`http://127.0.0.1:${info.port}/auth/launch-link`, {
      method: "POST",
      headers: { [LAUNCH_SECRET_HEADER]: info.secret },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { url?: unknown };
    const url = body.url;
    return typeof url === "string" && url.startsWith(`http://127.0.0.1:${info.port}/`) ? url : null;
  } catch {
    return null;
  }
}
