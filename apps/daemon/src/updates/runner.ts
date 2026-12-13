// Runs one update command (M2, T51, ADR 0024). Only after the user clicks Update. The command
// is an argument list for Bun.spawn, never a shell string, never with sudo, in its own process
// group, with a time limit. Every line goes to the page as it comes and to a log file.

import { appendFileSync, mkdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { UpdateMethod } from "@kivobot/contracts";
import type { Clock, TimerId } from "@kivobot/core/ports";
import { spawnEngine } from "@kivobot/engine-kit/process";

/** Each program gets 10 minutes. Then its group gets SIGTERM, and SIGKILL 5 s later. */
export const UPDATE_TIMEOUT_MS = 10 * 60 * 1000;
export const UPDATE_KILL_GRACE_MS = 5_000;
/** A log file stops growing here. */
export const UPDATE_LOG_MAX_BYTES = 5 * 1024 * 1024;

/** Words that would run the command as another user. Never run. */
const ELEVATORS = new Set(["sudo", "su", "doas"]);

/** Output that means the program sits in a folder only an administrator can write. */
const ADMIN_SIGNS = [/EACCES/, /permission denied/i, /Operation not permitted/i];

export interface UpdateProcess {
  /** The exit code. A killed process gives a code too (143, 137). */
  exited: Promise<number>;
  /** Ends the process group: SIGTERM, then SIGKILL after `graceMs`. */
  kill(graceMs: number): Promise<void>;
}

export interface SpawnInput {
  argv: string[];
  cwd: string;
  env: Record<string, string>;
  /** Called once for each line of stdout or stderr. */
  onLine(line: string): void;
  /** For the fake runner only. */
  rowId: string;
  latestVersion: string | null;
}

export type UpdateSpawner = (input: SpawnInput) => UpdateProcess;

/** The real one: Bun.spawn with no shell, stdin closed, in a new process group. */
export const systemSpawner: UpdateSpawner = (input) => {
  const proc = spawnEngine({
    argv: input.argv,
    cwd: input.cwd,
    env: input.env,
    stdin: "ignore",
  });
  const read = async (lines: AsyncGenerator<string>) => {
    for await (const line of lines) input.onLine(line.replace(/\r$/, ""));
  };
  const reading = Promise.all([read(proc.lines()), read(proc.stderrLines())]).catch(() => {});
  const exited = proc.exited.then(async (code) => {
    // The last lines arrive after the exit. A child that keeps the pipe open is not waited for.
    await Promise.race([reading, Bun.sleep(2_000)]);
    return code;
  });
  return { exited, kill: (graceMs) => proc.kill(graceMs) };
};

/** Why this command may not run, or null. */
export function refusal(argv: readonly string[], runningAsRoot: boolean): string | null {
  if (runningAsRoot) {
    return "KivoBot runs as the administrator account, so it does not run updates. Open KivoBot as yourself.";
  }
  if (argv.length === 0) return "There is no update command.";
  for (const word of argv) {
    if (ELEVATORS.has(word) || ELEVATORS.has(basename(word))) {
      return "This update asks for administrator rights. KivoBot never runs a command with sudo.";
    }
  }
  return null;
}

/** True when this process runs as root. */
export function runningAsRoot(): boolean {
  return typeof process.getuid === "function" && process.getuid() === 0;
}

/** True when a failed npm or Homebrew run failed on folder permissions. */
export function needsAdmin(method: UpdateMethod, output: readonly string[]): boolean {
  if (method !== "npm" && method !== "brew" && method !== "brew_cask") return false;
  return output.some((line) => ADMIN_SIGNS.some((sign) => sign.test(line)));
}

/**
 * Variables an installer never needs and never gets: programs that ask for a password
 * (`SUDO_ASKPASS`, `SSH_ASKPASS`, `GIT_ASKPASS`), cloud credentials (`AWS_*`), and anything
 * named as a token, a secret, a password, or an API key. PATH, HOME, the proxy settings, and
 * the package managers' own settings stay.
 */
const SECRET_NAMES = [/_ASKPASS$/i, /^AWS_/i, /_TOKEN$/i, /_SECRET$/i, /_PASSWORD$/i, /_API_KEY$/i];

/** True when an update's environment leaves this variable out. */
export function secretVariable(name: string): boolean {
  return SECRET_NAMES.some((pattern) => pattern.test(name));
}

/**
 * The environment for an update: the engines' environment (no API-key variables and no
 * provider values from the Keychain) without the variables `secretVariable` names, then the
 * PATH the engines are found on, and plain output.
 */
export function updateEnv(base: Record<string, string>, path: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(base)) {
    if (!secretVariable(name)) env[name] = value;
  }
  return { ...env, PATH: path, NO_COLOR: "1", TERM: "dumb", HOMEBREW_NO_ENV_HINTS: "1" };
}

export type RunStatus = "done" | "failed" | "needs_admin" | "timed_out" | "cancelled";

export interface RunOutcome {
  status: RunStatus;
  code: number | null;
  /** The last line printed, for the one-line reason of a failure. */
  lastLine: string | null;
}

export interface RunOptions {
  argv: string[];
  method: UpdateMethod;
  rowId: string;
  latestVersion: string | null;
  cwd: string;
  env: Record<string, string>;
  spawner: UpdateSpawner;
  clock: Clock;
  log: UpdateLog;
  onLine(line: string): void;
  timeoutMs?: number;
  graceMs?: number;
}

/** One update while it runs. */
export interface ActiveUpdate {
  /** Stops it, as the time limit does. The outcome is `cancelled`. */
  cancel(): void;
  done: Promise<RunOutcome>;
}

/** Starts the command. The caller has checked `refusal` already; this checks again. */
export function startUpdate(options: RunOptions): ActiveUpdate {
  const graceMs = options.graceMs ?? UPDATE_KILL_GRACE_MS;
  const refused = refusal(options.argv, false);
  if (refused) {
    return {
      cancel: () => {},
      done: Promise.resolve({ status: "failed", code: null, lastLine: refused }),
    };
  }
  // Kept for the needs-admin check and the one-line reason. The page keeps its own copy.
  const tail: string[] = [];
  const onLine = (line: string) => {
    tail.push(line);
    if (tail.length > 200) tail.shift();
    options.log.write(line);
    options.onLine(line);
  };
  options.log.write(`$ ${options.argv.join(" ")}`);
  let stopped: "cancelled" | "timed_out" | null = null;
  let proc: UpdateProcess;
  try {
    proc = options.spawner({
      argv: options.argv,
      cwd: options.cwd,
      env: options.env,
      onLine,
      rowId: options.rowId,
      latestVersion: options.latestVersion,
    });
  } catch (error) {
    const line = `Could not start ${basename(options.argv[0] ?? "")}: ${String(error)}`;
    options.log.write(line);
    return {
      cancel: () => {},
      done: Promise.resolve({ status: "failed", code: null, lastLine: line }),
    };
  }
  const stop = (why: "cancelled" | "timed_out") => {
    if (stopped) return;
    stopped = why;
    void proc.kill(graceMs).catch(() => {});
  };
  const timer: TimerId = options.clock.setTimeout(
    () => stop("timed_out"),
    options.timeoutMs ?? UPDATE_TIMEOUT_MS,
  );
  const done = proc.exited.then(
    (code): RunOutcome => {
      options.clock.clearTimeout(timer);
      const lastLine = tail.findLast((line) => line.trim() !== "") ?? null;
      options.log.write(`Exit code ${code}.`);
      if (stopped) return { status: stopped, code, lastLine };
      if (code === 0) return { status: "done", code, lastLine };
      return {
        status: needsAdmin(options.method, tail) ? "needs_admin" : "failed",
        code,
        lastLine,
      };
    },
    (error): RunOutcome => {
      options.clock.clearTimeout(timer);
      return { status: stopped ?? "failed", code: null, lastLine: String(error) };
    },
  );
  return { cancel: () => stop("cancelled"), done };
}

/** The full output of one update, in `<data>/logs/updates/<date>-<rowId>.log`, up to 5 MB. */
export class UpdateLog {
  private bytes = 0;
  private full = false;

  constructor(
    readonly path: string,
    private readonly maxBytes = UPDATE_LOG_MAX_BYTES,
  ) {}

  static open(dataDir: string, rowId: string, now: number): UpdateLog {
    const dir = join(dataDir, "logs", "updates");
    mkdirSync(dir, { recursive: true });
    const date = new Date(now).toISOString().slice(0, 10);
    const log = new UpdateLog(join(dir, `${date}-${rowId}.log`));
    // A second update on the same day adds to the same file, under the same cap.
    try {
      log.bytes = statSync(log.path).size;
    } catch {
      log.bytes = 0;
    }
    log.write(`--- ${new Date(now).toISOString()}`);
    return log;
  }

  write(line: string): void {
    if (this.full) return;
    const text = `${line}\n`;
    const size = Buffer.byteLength(text);
    try {
      if (this.bytes + size > this.maxBytes) {
        this.full = true;
        appendFileSync(this.path, "The log stops here: it reached 5 MB.\n");
        return;
      }
      appendFileSync(this.path, text);
      this.bytes += size;
    } catch {
      // A log that cannot be written never stops the update.
      this.full = true;
    }
  }
}
