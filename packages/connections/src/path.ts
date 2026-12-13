// The user's real PATH (master plan 4.11, step 1). A daemon started from launchd or a Dock
// icon gets a short PATH, so the login shell is asked once and the common install folders
// are added after it. The shell's config is only read, never changed.
// Linux asks the login shell the same way. Windows has no login shell: its PATH is the
// process's own, then the usual folders (T55, both untested).

import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  executableNames,
  expandHome,
  fallbackDirs,
  featuresOf,
  type HostSystem,
  hasDirectory,
  hostSystem,
  pathDelimiter,
} from "@kivobot/engine-kit/platform";

/** Added after the shell's PATH on macOS, in this order. `~` is the home folder. */
export const FALLBACK_DIRS = fallbackDirs("mac");

/** The login shell gets this long to print its PATH. */
export const SHELL_TIMEOUT_MS = 5_000;

const START = "__KIVOBOT_PATH_START__";
const END = "__KIVOBOT_PATH_END__";

export interface ResolvePathOptions {
  /** The shell to ask. Default: `$SHELL`, else /bin/zsh. */
  shell?: string;
  /** The environment the shell starts with. Default: this process's environment. */
  env?: Record<string, string | undefined>;
  home?: string;
  timeoutMs?: number;
  /** Ask the shell again instead of using the cached answer. */
  refresh?: boolean;
  /** Default: this system. */
  system?: HostSystem;
}

let cached: Promise<string> | null = null;

/**
 * The PATH engines are looked up on: the login shell's PATH, then the fallback folders, with
 * duplicates removed. The first answer is cached for the life of the process.
 */
export function resolvePath(options: ResolvePathOptions = {}): Promise<string> {
  if (cached && !options.refresh) return cached;
  const next = computePath(options);
  cached = next;
  return next;
}

/** For tests: forget the cached PATH. */
export function resetPathCache(): void {
  cached = null;
}

async function computePath(options: ResolvePathOptions): Promise<string> {
  const env = options.env ?? process.env;
  const home = options.home ?? homedir();
  const system = options.system ?? hostSystem();
  const shellPath = featuresOf(system).loginShellPath
    ? await askShell(
        options.shell ?? env.SHELL ?? (system === "mac" ? "/bin/zsh" : "/bin/sh"),
        env,
        options.timeoutMs ?? SHELL_TIMEOUT_MS,
      )
    : null;
  // Windows names it Path, and Node keeps the name as Windows gave it.
  const own = env.PATH ?? env.Path ?? "";
  const delimiter = pathDelimiter(system);
  const dirs = [
    ...(shellPath ?? own).split(delimiter),
    ...fallbackDirs(system).map((dir) => expandHome(dir, home, system)),
  ];
  return dedupe(dirs, system).join(delimiter);
}

/** Runs `$SHELL -ilc` once. Returns null when the shell fails or takes too long. */
async function askShell(
  shell: string,
  env: Record<string, string | undefined>,
  timeoutMs: number,
): Promise<string | null> {
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn([shell, "-ilc", `printf '${START}%s${END}' "$PATH"`], {
      env: cleanEnv(env),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      detached: true,
    });
  } catch {
    return null;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  const read = (async () => {
    const out = await new Response(proc.stdout as ReadableStream).text();
    await proc.exited;
    return out;
  })().catch(() => null);
  const out = await Promise.race([read, timeout]);
  clearTimeout(timer);
  if (out === null) {
    killGroup(proc.pid);
    return null;
  }
  const start = out.lastIndexOf(START);
  const end = out.lastIndexOf(END);
  if (start < 0 || end < start) return null;
  const value = out.slice(start + START.length, end).trim();
  return value.length > 0 ? value : null;
}

function killGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

function cleanEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) if (value !== undefined) out[key] = value;
  return out;
}

/** A full path: `/usr/bin`, and on Windows `C:\Tools` or `\\server\share`. */
function isAbsoluteDir(dir: string, system: HostSystem): boolean {
  if (system === "windows") return /^[A-Za-z]:[\\/]/.test(dir) || dir.startsWith("\\\\");
  return dir.startsWith("/");
}

/**
 * Removes duplicates, and every entry that is not a full path. `.` or `bin` on the PATH
 * would mean "the folder the process starts in", which can be a folder a bot writes to.
 */
function dedupe(dirs: string[], system: HostSystem): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of dirs) {
    const dir = raw.trim().replace(/(.)\/+$/, "$1");
    if (!dir || seen.has(dir) || !isAbsoluteDir(dir, system)) continue;
    seen.add(dir);
    out.push(dir);
  }
  return out;
}

/**
 * The first executable file called `name` on `path`, or null. On Windows a bare name is also
 * tried with each PATHEXT ending (`claude.cmd`).
 */
export function findBinary(
  name: string,
  path: string,
  system: HostSystem = hostSystem(),
): string | null {
  if (hasDirectory(name, system)) return isExecutable(name, system) ? name : null;
  for (const dir of path.split(pathDelimiter(system))) {
    if (!dir) continue;
    for (const file of executableNames(name, system)) {
      const candidate = join(dir, file);
      if (isExecutable(candidate, system)) return candidate;
    }
  }
  return null;
}

/** True for a regular file this process may run. Windows has no run bit: any file counts. */
export function isExecutable(file: string, system: HostSystem = hostSystem()): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    if (system === "windows") return true;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
