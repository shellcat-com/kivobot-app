import type { ObjectSchema } from "./schema";

/**
 * The time limit for one call to Mail or Calendar (packet T34). Both can be slow with a large
 * mailbox or calendar. Search mail stops itself after 15 seconds, well inside this.
 */
export const SLOW_APP_CALL_TIMEOUT_MS = 60_000;

/** One tool of a This Mac app. */
export interface MacTool {
  name: string;
  title: string;
  /** What the tool does, for the bot. Names the limits a bot should know. */
  description: string;
  /** `change` starts at Ask first in the gateway. */
  effect: "read" | "change";
  /** Sends mail or a message: never Always allow (master plan 7.7). */
  alwaysAsk?: boolean;
  input: ObjectSchema;
  /** What the script must return. A result of another shape is an error. */
  output: ObjectSchema;
  /** The script file under `src/scripts`, such as `notes/search_notes.js`. */
  script: string;
  /** Input fields that hold a date. A date with no time means local midnight. */
  dateFields?: readonly string[];
  /** A rule across fields, checked after the schema. Returns the problem, or null. */
  rule?: (input: Record<string, unknown>) => string | null;
}

/** One This Mac app. */
export interface MacApp {
  /** The catalogue id, such as `notes`. */
  id: string;
  name: string;
  /** Where the app lives. A Mac without it reports "not available". */
  bundle: string;
  /** A script that only reads, used by `status()` to see whether KivoBot may use the app. */
  statusScript: string;
  /** Reads the status script's result. Returns why the app cannot be used, or null. */
  statusProblem?: (result: Record<string, unknown>) => string | null;
  /** Said when a call takes too long. */
  slowNote?: string;
  /** The time limit for one tool call. Default: CALL_TIMEOUT_MS. */
  callTimeoutMs?: number;
  tools: MacTool[];
}
