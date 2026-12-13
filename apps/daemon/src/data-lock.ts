import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { hostSystem, windowsProcesses } from "@kivobot/engine-kit/platform";

// One daemon per data folder. Two daemons on one database would each mark the other's
// active runs interrupted and start queued runs twice. The lock is a file in the data
// folder that names the holder's pid and the start time the OS reports for it. A lock
// whose process is gone, or whose pid now names a different process, is stale and is
// taken over.

export const LOCK_FILE = "kivobotd.lock";

export class DataFolderInUseError extends Error {
  constructor(readonly pid: number) {
    super(
      `Another KivoBot is already running on this data folder (process ${pid}). Stop it first, or set KIVOBOT_DATA_DIR to another folder.`,
    );
    this.name = "DataFolderInUseError";
  }
}

interface LockContent {
  pid: number;
  /** What `ps -o lstart=` reports for the pid. null when it could not be read. */
  startKey: string | null;
  takenAt: string;
}

export interface DataLock {
  path: string;
  /** Removes the lock file if this daemon still holds it. */
  release(): void;
}

/** The start time the OS reports for a process, or null when it cannot be read. */
export function processStartKey(pid: number): string | null {
  // Windows has no `ps`: its process list gives an ISO start time (T55, untested).
  if (hostSystem() === "windows")
    return windowsProcesses().find((p) => p.pid === pid)?.start ?? null;
  try {
    const out = Bun.spawnSync(["ps", "-o", "lstart=", "-p", String(pid)], { stderr: "ignore" });
    const text = out.stdout.toString().trim();
    return out.exitCode === 0 && text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** True when the process named in the lock is still the one that took it. */
function holderIsLive(lock: LockContent): boolean {
  if (!Number.isInteger(lock.pid) || lock.pid <= 0 || !isAlive(lock.pid)) return false;
  if (lock.startKey === null) return true;
  const current = processStartKey(lock.pid);
  // When ps cannot answer, assume the holder is live: refusing to start is the safe side.
  return current === null || current === lock.startKey;
}

function readLock(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function parseLock(raw: string): LockContent | null {
  try {
    const value = JSON.parse(raw) as Partial<LockContent>;
    if (typeof value.pid !== "number") return null;
    return {
      pid: value.pid,
      startKey: typeof value.startKey === "string" ? value.startKey : null,
      takenAt: String(value.takenAt ?? ""),
    };
  } catch {
    return null;
  }
}

/** Takes the data folder's lock, or throws `DataFolderInUseError` when a live daemon holds it. */
export function acquireDataLock(dataDir: string): DataLock {
  const path = join(dataDir, LOCK_FILE);
  const mine: LockContent = {
    pid: process.pid,
    startKey: processStartKey(process.pid),
    takenAt: new Date().toISOString(),
  };
  const text = JSON.stringify(mine);

  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      // "wx" creates the file only if it does not exist, in one step.
      const fd = openSync(path, "wx", 0o600);
      try {
        writeSync(fd, text);
      } finally {
        closeSync(fd);
      }
      return {
        path,
        release() {
          if (readLock(path) === text) {
            try {
              unlinkSync(path);
            } catch {
              // Already gone.
            }
          }
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }

    let raw = readLock(path);
    if (raw === null) continue;
    let held = parseLock(raw);
    if (held === null) {
      // Another daemon may have created the file and not written it yet.
      Bun.sleepSync(100);
      raw = readLock(path);
      if (raw === null) continue;
      held = parseLock(raw);
    }
    if (held !== null && holderIsLive(held)) throw new DataFolderInUseError(held.pid);
    // Stale. Remove it only if nobody replaced it in the meantime.
    if (readLock(path) === raw) {
      try {
        unlinkSync(path);
      } catch {
        // Another starter removed it first.
      }
    }
  }
  throw new Error(`Could not take the lock on the data folder ${dataDir}.`);
}
