// Runs one JavaScript for Automation script. The real runner calls /usr/bin/osascript.
// Tests use a fake, so no test talks to a real app.

import { killTree } from "@kivobot/engine-kit/process";

/** One script run. */
export interface ScriptRequest {
  /**
   * The whole script: KivoBot's helpers, one line that holds the input as a string literal,
   * then the tool's script. A bot's values reach the script only in that line.
   */
  source: string;
  /** The run is stopped after this long. */
  timeoutMs: number;
  signal?: AbortSignal;
}

/** What the script printed and how it ended. */
export interface ScriptOutput {
  stdout: string;
  stderr: string;
  /** Null when the process was stopped. */
  exitCode: number | null;
  /** The time limit was reached and the script was stopped. */
  timedOut: boolean;
  /** The program printed more than its output limit and was stopped. */
  tooLong?: boolean;
}

export interface ScriptRunner {
  run(request: ScriptRequest): Promise<ScriptOutput>;
}

export const OSASCRIPT = "/usr/bin/osascript";

/** The command line. It holds no input: everything goes in on standard input. */
export const OSASCRIPT_ARGV: readonly string[] = [OSASCRIPT, "-l", "JavaScript", "-"];

/** More output than any tool returns. A script that prints more is stopped. */
export const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

/** How long a stopped script gets to end after SIGTERM before SIGKILL. */
const KILL_GRACE_MS = 2_000;

/**
 * The real runner. osascript starts in its own process group. A stop sends SIGTERM, then
 * SIGKILL, to the whole group, so a child the script started cannot keep the output open
 * and hold the call past its time limit.
 */
export function osascriptRunner(): ScriptRunner {
  return processRunner(OSASCRIPT_ARGV);
}

/**
 * Runs one program with the request's `source` on its standard input. It starts in its own
 * process group, which a stop ends as a whole, like osascript above. The EventKit helper runs
 * through this too (T44).
 */
export function processRunner(
  argv: readonly string[],
  options: { maxOutputBytes?: number } = {},
): ScriptRunner {
  const maxBytes = options.maxOutputBytes ?? MAX_OUTPUT_BYTES;
  return {
    async run(request) {
      request.signal?.throwIfAborted();
      const proc = Bun.spawn([...argv], {
        stdin: new Blob([request.source]),
        stdout: "pipe",
        stderr: "pipe",
        // setsid(): the program leads a new process group whose id is its pid.
        detached: true,
      });
      let timedOut = false;
      let tooLong = false;
      let stopping = false;
      // Also runs after osascript itself has ended: a child left in the group may still hold
      // the output open. The group's id cannot be reused while any member is alive.
      const stop = () => {
        if (stopping) return;
        stopping = true;
        killTree(proc.pid, { graceMs: KILL_GRACE_MS, exited: proc.exited, ownChild: true }).catch(
          () => {},
        );
      };
      const timer = setTimeout(() => {
        timedOut = true;
        stop();
      }, request.timeoutMs);
      const onAbort = () => stop();
      request.signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const overflow = () => {
          tooLong = true;
          stop();
        };
        const [stdout, stderr] = await Promise.all([
          readCapped(proc.stdout, maxBytes, overflow),
          readCapped(proc.stderr, maxBytes, overflow),
        ]);
        const exitCode = await proc.exited;
        request.signal?.throwIfAborted();
        return {
          stdout,
          stderr,
          exitCode: proc.signalCode !== null ? null : exitCode,
          timedOut,
          ...(tooLong ? { tooLong } : {}),
        };
      } finally {
        clearTimeout(timer);
        request.signal?.removeEventListener("abort", onAbort);
        // No tool script leaves a child running. End any that a script left behind. When the
        // group is already empty this sends nothing.
        stop();
      }
    },
  };
}

async function readCapped(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  stop: () => void,
): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.byteLength;
    if (bytes > maxBytes) {
      stop();
      continue;
    }
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

/**
 * A runner that never starts osascript. The default under `bun test`, so a test can never
 * reach the user's Notes, Mail, or Messages by mistake.
 */
export function refusingRunner(): ScriptRunner {
  return {
    async run() {
      return {
        stdout: "",
        stderr: "KivoBot does not run Mac app scripts during tests.",
        exitCode: 1,
        timedOut: false,
      };
    },
  };
}
