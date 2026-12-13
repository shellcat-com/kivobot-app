import type { ToolKind } from "@kivobot/contracts";

/**
 * A run whose engine died is retried once, but only if no tool call of one of these kinds had
 * started: such a call may have changed something, and running it twice could do harm
 * (master plan 4.5).
 */
export const NO_RETRY_TOOL_KINDS: readonly ToolKind[] = [
  "shell",
  "file_edit",
  "file_write",
  "browser",
  "mcp",
];

export function forbidsRetry(kind: ToolKind): boolean {
  return NO_RETRY_TOOL_KINDS.includes(kind);
}

/** Error codes that mean the engine process died, as opposed to a turn that failed. */
export const CRASH_CODES: readonly string[] = ["engine_exited"];
