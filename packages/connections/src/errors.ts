// The error line a connection keeps. Adapters end a session that cannot start with one of
// six codes. Each becomes a fixed sentence, so no engine text reaches the row.

import { plainLine } from "./privacy";

export const START_ERROR_CODES = [
  "needs_sign_in",
  "foreign_mcp",
  "protocol_version",
  "start_timeout",
  "engine_exited",
  "engine_error",
] as const;
export type StartErrorCode = (typeof START_ERROR_CODES)[number];

export function isStartErrorCode(value: unknown): value is StartErrorCode {
  return typeof value === "string" && (START_ERROR_CODES as readonly string[]).includes(value);
}

/** The plain sentence for a start error code. */
export function startErrorText(code: StartErrorCode, label: string): string {
  switch (code) {
    case "needs_sign_in":
      return `${label} needs you to sign in.`;
    case "foreign_mcp":
      return `${label} loaded tools from outside KivoBot, so KivoBot stopped it.`;
    case "protocol_version":
      return `${label} speaks a protocol version KivoBot does not support.`;
    case "start_timeout":
      return `${label} did not start in time.`;
    case "engine_exited":
      return `${label} stopped while starting.`;
    case "engine_error":
      return `${label} reported an error while starting.`;
  }
}

/**
 * The error line for anything a probe or a session start threw. An error with a start code
 * gets its fixed sentence. Anything else becomes one plain line with identity removed.
 */
export function errorLine(error: unknown, label: string): string {
  const code =
    typeof error === "object" && error !== null ? (error as { code?: unknown }).code : null;
  if (isStartErrorCode(code)) return startErrorText(code, label);
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const line = plainLine(message);
  return line ? line : `${label} reported an error.`;
}
