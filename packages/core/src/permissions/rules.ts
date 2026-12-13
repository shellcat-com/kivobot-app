import { realpathSync } from "node:fs";
import { posix } from "node:path";
import {
  PATH_TOOL_KINDS,
  type PermissionRule,
  type RuleEffect,
  SHELL_CONTROL,
  SHELL_WRAPPERS,
  shellCommandWord,
  type ToolKind,
} from "@kivobot/contracts";

export { SHELL_WRAPPERS };

// Permission rules (master plan 4.6). A rule names a tool kind and a prefix: the exact command
// or path the user allowed with "Always allow". A rule with no prefix covers the whole kind.

const PATH_KINDS = PATH_TOOL_KINDS;
const commandWord = shellCommandWord;

/**
 * A path with `.` and `..` removed and symbolic links followed: the real path of its nearest
 * existing folder, then the rest of the path. null for a path that is not absolute.
 */
export function resolvePath(path: string): string | null {
  if (!posix.isAbsolute(path)) return null;
  let head = posix.resolve(path);
  const tail: string[] = [];
  for (;;) {
    try {
      const real = realpathSync(head);
      return tail.length === 0 ? real : posix.join(real, ...tail.reverse());
    } catch {
      if (head === "/") return posix.join("/", ...tail.reverse());
      tail.push(posix.basename(head));
      head = posix.dirname(head);
    }
  }
}

function within(path: string, folder: string): boolean {
  if (path === folder) return true;
  return path.startsWith(folder.endsWith("/") ? folder : `${folder}/`);
}

/**
 * The prefix that "Always allow" saves for a card: its exact command, or its path with links
 * resolved. null when the card has no detail, so no rule is saved for it (a rule without a
 * prefix would cover the whole tool kind).
 */
export function prefixFor(toolKind: ToolKind, detail: string): string | null {
  const prefix = detail.trim();
  if (prefix.length === 0) return null;
  if (PATH_KINDS.includes(toolKind)) return resolvePath(prefix) ?? prefix;
  return prefix;
}

/**
 * True when the rule covers a request of this kind with this detail.
 * - A shell rule covers the same command. It covers that command with more arguments only
 *   when it does not start with a wrapper or an interpreter, and the added text has no shell
 *   control characters.
 * - A path rule covers the same path, or a path under it, after both are resolved: `..` and
 *   symbolic links cannot leave the allowed folder. A relative path must match exactly.
 * - Any other kind needs the same detail, or one that starts with the prefix.
 */
export function ruleMatches(
  rule: Pick<PermissionRule, "toolKind" | "prefix">,
  toolKind: ToolKind,
  detail: string,
): boolean {
  if (rule.toolKind !== toolKind) return false;
  if (rule.prefix === null) return true;
  const text = detail.trim();
  if (PATH_KINDS.includes(toolKind)) {
    const folder = resolvePath(rule.prefix);
    const path = resolvePath(text);
    if (folder === null || path === null) return text === rule.prefix;
    // The saved prefix is already resolved. If it now resolves elsewhere, a link replaced it.
    if (folder !== posix.resolve(rule.prefix)) return false;
    return within(path, folder);
  }
  if (text === rule.prefix) return true;
  if (!text.startsWith(rule.prefix)) return false;
  const rest = text.slice(rule.prefix.length);
  if (toolKind === "shell") {
    const word = commandWord(rule.prefix);
    if (word === null || SHELL_WRAPPERS.includes(word)) return false;
    return rest.startsWith(" ") && !SHELL_CONTROL.test(rest);
  }
  return true;
}

/** What the rules say about a request. A matching deny rule wins over an allow rule. */
export function decideByRules(
  rules: ReadonlyArray<Pick<PermissionRule, "effect" | "toolKind" | "prefix">>,
  toolKind: ToolKind,
  detail: string,
): RuleEffect | null {
  let allowed = false;
  for (const rule of rules) {
    if (!ruleMatches(rule, toolKind, detail)) continue;
    if (rule.effect === "deny") return "deny";
    allowed = true;
  }
  return allowed ? "allow" : null;
}
