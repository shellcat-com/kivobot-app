import type { ToolKind } from "./enums";

// What an "Always allow" rule covers (master plan 4.6 and section 17). The core's rule matcher
// and the approval card both read these, so the card says exactly what the rule will do.

/** Tool kinds whose detail is a file path. */
export const PATH_TOOL_KINDS: readonly ToolKind[] = ["file_read", "file_edit", "file_write"];

/**
 * Commands that run another command or a script. A rule for one of these covers that exact
 * command only: `env` with more words could be `env sh -c '...'`.
 */
export const SHELL_WRAPPERS: readonly string[] = [
  "env",
  "sudo",
  "doas",
  "sh",
  "bash",
  "zsh",
  "dash",
  "fish",
  "ksh",
  "python",
  "python3",
  "node",
  "bun",
  "deno",
  "perl",
  "ruby",
  "php",
  "osascript",
  "xargs",
  "find",
  "nohup",
  "time",
  "timeout",
  "nice",
  "exec",
  "eval",
  "command",
  "builtin",
  "watch",
  "script",
  "ssh",
];

/**
 * Text that joins, redirects, substitutes, or escapes in a shell. A command that adds any of
 * these after an allowed prefix is a different command, so the rule does not cover it.
 */
export const SHELL_CONTROL = /[;&|`<>\n\r\\]|\$\(|\$'/;

/** The command a shell line runs: the first word after any `NAME=value` assignments. */
export function shellCommandWord(line: string): string | null {
  for (const word of line.trim().split(/\s+/)) {
    if (word.length === 0) continue;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) continue;
    return word.slice(word.lastIndexOf("/") + 1);
  }
  return null;
}

/** How far an "Always allow" rule saved from this card reaches. */
export type AlwaysAllowReach =
  /** Only this exact command or text. */
  | "exact"
  /** This command, also with more arguments that have no shell control characters. */
  | "command_with_arguments"
  /** This path, and everything inside it when it is a folder. */
  | "path_and_inside"
  /** Anything that starts with this text. */
  | "prefix";

/** The reach of a rule saved from a card of this kind with this detail. null: no rule is saved. */
export function alwaysAllowReach(toolKind: ToolKind, detail: string): AlwaysAllowReach | null {
  const text = detail.trim();
  if (text.length === 0) return null;
  if (PATH_TOOL_KINDS.includes(toolKind)) return text.startsWith("/") ? "path_and_inside" : "exact";
  if (toolKind === "shell") {
    const word = shellCommandWord(text);
    return word === null || SHELL_WRAPPERS.includes(word) ? "exact" : "command_with_arguments";
  }
  return "prefix";
}
