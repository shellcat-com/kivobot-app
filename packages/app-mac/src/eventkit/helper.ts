// Talks to the EventKit helper (T44): one process per call, one JSON request on its standard
// input, one JSON reply on its standard output. See eventkit/main.swift for the other side.

import { join } from "node:path";
import { processRunner, type ScriptOutput, type ScriptRunner } from "../runner";
import {
  type HelperBuild,
  HelperBuilder,
  type HelperBuilderOptions,
  type HelperPlan,
} from "./build";

/** The time limit for one tool call through the helper. */
export const EVENTKIT_CALL_TIMEOUT_MS = 15_000;
/** The most the helper may print. A list of 500 events is far below this. */
export const EVENTKIT_MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

/** The helper's calls. The tool calls share their tool's name. */
export const HELPER_OPS = [
  "status",
  "request_access",
  "list_calendars",
  "list_events",
  "add_event",
  "change_event",
  "delete_event",
  "describe_event",
  "list_reminder_lists",
  "list_reminders",
  "add_reminder",
  "complete_reminder",
  "delete_reminder",
] as const;
export type HelperOp = (typeof HELPER_OPS)[number];

/** What a call came back with. */
export type HelperReply =
  | { kind: "result"; result: Record<string, unknown> }
  /** A problem the bot can fix, such as an id that is gone. */
  | { kind: "problem"; message: string }
  /** macOS has not given full access. `status` is the helper's word for it. */
  | { kind: "denied"; status: string }
  | { kind: "failure"; message: string }
  | { kind: "timeout" }
  | { kind: "too_long" }
  /** Nothing the client could read, such as a crash. */
  | { kind: "unreadable"; exitCode: number | null; stderr: string }
  /** The binary on disk is not the one KivoBot built, and building it again failed. Nothing ran. */
  | { kind: "broken"; detail: string };

/** The request line. Dates are milliseconds since 1970, so Swift never parses a date. */
export function helperRequest(op: HelperOp, input: Record<string, unknown>): string {
  return `${JSON.stringify({ op, input })}\n`;
}

/** Reads what the helper printed. */
export function parseHelperReply(output: ScriptOutput): HelperReply {
  if (output.timedOut) return { kind: "timeout" };
  if (output.tooLong) return { kind: "too_long" };
  const unreadable: HelperReply = {
    kind: "unreadable",
    exitCode: output.exitCode,
    stderr: output.stderr.slice(0, 2000),
  };
  let value: unknown;
  try {
    value = JSON.parse(output.stdout.trim());
  } catch {
    return unreadable;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return unreadable;
  const reply = value as Record<string, unknown>;
  const result = reply.result;
  if (typeof result === "object" && result !== null && !Array.isArray(result)) {
    return { kind: "result", result: result as Record<string, unknown> };
  }
  if (typeof reply.problem === "string") return { kind: "problem", message: reply.problem };
  const denied = reply.denied as Record<string, unknown> | undefined;
  if (typeof denied === "object" && denied !== null) {
    return { kind: "denied", status: typeof denied.status === "string" ? denied.status : "denied" };
  }
  const failure = reply.failure as Record<string, unknown> | undefined;
  if (typeof failure === "object" && failure !== null) {
    return {
      kind: "failure",
      message: typeof failure.message === "string" ? failure.message : "",
    };
  }
  return unreadable;
}

/** Where the helper comes from: built from source, or given ready (tests, a fake). */
export interface HelperSource {
  plan(): HelperPlan;
  build(options?: { retry?: boolean }): Promise<HelperBuild>;
  /** Optional: the binary is still the one that was built. Checked before each start. */
  intact?(binary: string): boolean;
}

export interface EventKitHelperOptions {
  source: HelperSource;
  /** The runner for one helper binary. Default: the binary, its input on standard input. */
  runner?: (binary: string) => ScriptRunner;
}

/** One helper shared by Calendar and Reminders. */
export class EventKitHelper {
  private readonly runners = new Map<string, ScriptRunner>();

  constructor(private readonly options: EventKitHelperOptions) {}

  plan(): HelperPlan {
    return this.options.source.plan();
  }

  prepare(options: { retry?: boolean } = {}): Promise<HelperBuild> {
    return this.options.source.build(options);
  }

  /** One call. Throws only when `signal` stops it. */
  async call(
    binary: string,
    op: HelperOp,
    input: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<HelperReply> {
    // A binary that changed after the build is never started. It is built again instead.
    const source = this.options.source;
    if (source.intact && !source.intact(binary)) {
      const rebuilt = await source.build({ retry: true });
      if (!rebuilt.ok) return { kind: "broken", detail: rebuilt.detail };
      if (!source.intact(rebuilt.binary)) {
        return { kind: "broken", detail: "The rebuilt helper does not match its stamp." };
      }
      binary = rebuilt.binary;
    }
    const output = await this.runner(binary).run({
      source: helperRequest(op, input),
      timeoutMs,
      ...(signal ? { signal } : {}),
    });
    return parseHelperReply(output);
  }

  private runner(binary: string): ScriptRunner {
    let runner = this.runners.get(binary);
    if (!runner) {
      runner =
        this.options.runner?.(binary) ??
        processRunner([binary], { maxOutputBytes: EVENTKIT_MAX_OUTPUT_BYTES });
      this.runners.set(binary, runner);
    }
    return runner;
  }
}

export interface EventKitOptions {
  /** KivoBot's data folder. The helper is built into its `bin/`. */
  dataDir: string;
  /** For tests: the builder's ports. */
  build?: Omit<HelperBuilderOptions, "binDir">;
  /** For tests: a helper source instead of the builder. */
  source?: HelperSource;
  /** For tests: the runner for a helper binary. */
  runner?: (binary: string) => ScriptRunner;
}

/** A source that never builds or starts anything. The default under `bun test`. */
export function refusingSource(): HelperSource {
  return {
    plan: () => ({ ok: false, fallback: "helper_failed" }),
    build: async () => ({
      ok: false,
      fallback: "helper_failed",
      detail: "KivoBot does not build its Calendar helper during tests.",
    }),
  };
}

/**
 * The helper for the daemon. Under `bun test` it never builds or runs the real helper unless
 * `KIVO_LIVE_MAC=1` is set, so a test can never reach the user's calendars by mistake.
 */
export function eventKitHelper(options: EventKitOptions): EventKitHelper {
  const underTest = process.env.NODE_ENV === "test" && process.env.KIVO_LIVE_MAC !== "1";
  const source =
    options.source ??
    (underTest && !options.build
      ? refusingSource()
      : new HelperBuilder({ binDir: join(options.dataDir, "bin"), ...options.build }));
  return new EventKitHelper({ source, ...(options.runner ? { runner: options.runner } : {}) });
}
