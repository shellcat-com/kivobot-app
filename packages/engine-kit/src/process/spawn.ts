// Starts an engine as its own process group, so a stop ends the whole tree
// (master plan 4.4, rule 4).
import type { Subprocess } from "bun";
import { signalTree, treeSpawnOptions } from "../platform";
import { stripKeyVars } from "./env";
import { type LineTooLongError, readLines } from "./lines";

/** How much unread stderr is kept: the last 64 KB. */
export const STDERR_TAIL_BYTES = 64 * 1024;

/** How long killTree waits for the group to be gone after its last signal. */
const FINAL_WAIT_MS = 10_000;

export interface SpawnEngineOptions {
  argv: string[];
  cwd: string;
  /** The environment for the child. The API-key variables are removed unless `keepKeys`. */
  env: Record<string, string | undefined>;
  /** True only for a connection the user set up as an API-key connection. */
  keepKeys?: boolean;
  /** "pipe" for engines that read JSON from stdin. Default "pipe". */
  stdin?: "pipe" | "ignore";
  onExit?: (code: number | null, signal: string | null) => void;
  /** Called when a stdout or stderr line is over the cap. That line is dropped. */
  onLineTooLong?: (stream: "stdout" | "stderr", error: LineTooLongError) => void;
}

export interface EngineProcess {
  readonly pid: number;
  readonly proc: Subprocess<"pipe" | "ignore", "pipe", "pipe">;
  /** stdout, one line at a time, split on "\n" only. Read it once. */
  lines(): AsyncGenerator<string>;
  /**
   * stderr, one line at a time. Read it once. It starts with what `stderrTail` held, so
   * output from before the first read is not lost (up to 64 KB).
   */
  stderrLines(): AsyncGenerator<string>;
  /** The last 64 KB of stderr that nobody read through `stderrLines`. */
  stderrTail(): string;
  /** Writes to stdin. Throws when stdin is not a pipe. */
  write(text: string): void;
  /** Resolves with the exit code once the process has ended. */
  readonly exited: Promise<number>;
  /**
   * killTree on this process's group. Every call returns the same promise. After the process
   * has exited it sends no signal, because the pid may belong to something else by then.
   */
  kill(graceMs?: number): Promise<void>;
}

export function spawnEngine(options: SpawnEngineOptions): EngineProcess {
  const [cmd] = options.argv;
  if (!cmd) throw new Error("spawnEngine: argv is empty");
  let hasExited = false;
  const proc = Bun.spawn(options.argv, {
    cwd: options.cwd,
    env: stripKeyVars(options.env, { keepKeys: options.keepKeys }),
    stdin: options.stdin ?? "pipe",
    stdout: "pipe",
    stderr: "pipe",
    // setsid(): the child leads a new process group whose id is its pid. On Windows the
    // child stays attached and is stopped with taskkill (T55, untested).
    ...treeSpawnOptions(),
    onExit(_p, code, signal) {
      hasExited = true;
      options.onExit?.(code, signal === null ? null : String(signal));
    },
  });
  const markExited = (): void => {
    hasExited = true;
  };
  proc.exited.then(markExited, markExited);
  const stderr = drainToTail(proc.stderr, STDERR_TAIL_BYTES);
  const tooLong = (stream: "stdout" | "stderr") => ({
    onLineTooLong: (error: LineTooLongError) => options.onLineTooLong?.(stream, error),
  });
  let killing: Promise<void> | undefined;
  return {
    pid: proc.pid,
    proc,
    lines: () => readLines(proc.stdout, tooLong("stdout")),
    stderrLines: () => readLines(stderr.chunks(), tooLong("stderr")),
    stderrTail: () => stderr.tail(),
    write(text) {
      const stdin = proc.stdin;
      if (typeof stdin !== "object" || stdin === null)
        throw new Error("spawnEngine: stdin is not a pipe");
      stdin.write(text);
      stdin.flush();
    },
    exited: proc.exited,
    kill(graceMs) {
      killing ??= hasExited
        ? Promise.resolve()
        : killTree(proc.pid, { graceMs, exited: proc.exited, ownChild: true });
      return killing;
    },
  };
}

interface TailDrain {
  /** The stream's bytes for one reader, starting with the kept tail. */
  chunks(): AsyncGenerator<Uint8Array>;
  tail(): string;
}

/**
 * Reads `stream` from the start so the child never blocks on a full pipe. While nobody reads
 * `chunks()`, only the last `limit` bytes are kept.
 */
function drainToTail(stream: ReadableStream<Uint8Array>, limit: number): TailDrain {
  const reader = stream.getReader();
  type Read = Awaited<ReturnType<typeof reader.read>>;
  let kept: Uint8Array[] = [];
  let size = 0;
  let claimed = false;
  // A read the pump started and a reader of `chunks()` must finish.
  let inflight: Promise<Read> | null = null;

  const keep = (chunk: Uint8Array): void => {
    kept.push(chunk);
    size += chunk.byteLength;
    while (size > limit) {
      const first = kept[0];
      if (!first) break;
      const over = size - limit;
      if (first.byteLength <= over) {
        kept.shift();
        size -= first.byteLength;
      } else {
        kept[0] = first.subarray(over);
        size -= over;
      }
    }
  };
  const joined = (): Uint8Array => {
    const out = new Uint8Array(size);
    let at = 0;
    for (const chunk of kept) {
      out.set(chunk, at);
      at += chunk.byteLength;
    }
    return out;
  };
  const pump = async (): Promise<void> => {
    while (!claimed) {
      const pending = inflight ?? reader.read();
      inflight = pending;
      const result = await pending;
      // A reader arrived while this read was open. It takes the result.
      if (claimed) return;
      inflight = null;
      if (result.done) return;
      keep(result.value);
    }
  };
  const startPump = (): void => {
    // A read error means the stream is gone. There is nothing left to drain.
    pump().catch(() => {});
  };
  startPump();

  return {
    async *chunks() {
      claimed = true;
      try {
        if (size > 0) {
          const saved = joined();
          kept = [];
          size = 0;
          yield saved;
        }
        for (;;) {
          const pending = inflight ?? reader.read();
          inflight = pending;
          const result = await pending;
          inflight = null;
          if (result.done) return;
          yield result.value;
        }
      } finally {
        // The reader stopped early. Go back to draining, so the child does not block.
        claimed = false;
        startPump();
      }
    },
    tail: () => new TextDecoder().decode(joined()),
  };
}

export interface KillTreeOptions {
  /** How long to wait after SIGTERM before SIGKILL. Default 5000. */
  graceMs?: number;
  /** Resolves when the group leader has exited, if the caller has it. */
  exited?: Promise<unknown>;
  /**
   * True when the group leader is a child of this process. Then EPERM means "gone": macOS
   * answers EPERM for a group that holds only a leader that has exited and is not reaped yet.
   */
  ownChild?: boolean;
}

/**
 * Sends SIGTERM to the process group `pgid`, then SIGKILL to the group if anything in it is
 * still alive after the grace period. Resolves when the group is gone, and at once when it
 * was gone already. Rejects only when it may not signal the group, or when the group is
 * still there 10 seconds after the last signal.
 */
export async function killTree(pgid: number, options: KillTreeOptions = {}): Promise<void> {
  const graceMs = options.graceMs ?? 5000;
  const ownChild = options.ownChild === true;
  const alive = (): boolean => probeGroup(pgid, 0, ownChild);
  if (!probeGroup(pgid, "SIGTERM", ownChild)) return;
  const graceEnd = Date.now() + graceMs;
  let stillAlive = alive();
  while (stillAlive && Date.now() < graceEnd) {
    await Bun.sleep(50);
    stillAlive = alive();
  }
  // Signal again only when the check just now saw the group. Once it is gone its id can be
  // given to a new process.
  if (stillAlive) probeGroup(pgid, "SIGKILL", ownChild);
  const finalEnd = Date.now() + FINAL_WAIT_MS;
  if (options.exited) await settledWithin(options.exited, FINAL_WAIT_MS);
  while (alive()) {
    if (Date.now() >= finalEnd)
      throw new Error(`killTree: process group ${pgid} is still alive after SIGKILL`);
    await Bun.sleep(20);
  }
}

/** Waits for `promise` to settle, for at most `ms`. Never rejects. */
async function settledWithin(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  const settled = promise.then(
    () => {},
    () => {},
  );
  await Promise.race([settled, timeout]);
  clearTimeout(timer);
}

/**
 * Sends `signal` to the group (0 only checks). Returns false when the group is gone.
 * For a group we started, EPERM also means gone. For any other group, EPERM on a real signal
 * is an error, and on a check it means the group exists.
 */
function probeGroup(pgid: number, signal: NodeJS.Signals | 0, ownChild: boolean): boolean {
  try {
    signalTree(pgid, signal);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return false;
    if (code === "EPERM") {
      if (ownChild) return false;
      if (signal === 0) return true;
    }
    throw error;
  }
}

/** Signal 0 checks that some process in the group exists, without touching it. */
export function groupAlive(pgid: number): boolean {
  try {
    return probeGroup(pgid, 0, false);
  } catch {
    return false;
  }
}
