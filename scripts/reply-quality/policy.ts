// The harness's rules: which approval cards it allows, when it stops for usage, and which data
// folders it will open.

import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Approval, UsageSummary } from "../../packages/contracts/src/index";

// ---- Approval cards ----

export type CardDecision = { decision: "allow_once" | "deny"; reason: string };

/**
 * Commands the harness never allows, whatever folder they run in. Package installs of every
 * kind are here, not only npm and pip, since none of the tasks needs one.
 */
const DENIED_COMMANDS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /(^|[^\w-])(sudo|doas)(\s|$)/, reason: "runs as the administrator" },
  {
    pattern: /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z|da|k|fi)?sh\b/,
    reason: "pipes a download into a shell",
  },
  { pattern: /\bnpm\s+(install|i|ci|add)\b/, reason: "installs a package" },
  { pattern: /\b(pip|pip3|pipx)\s+install\b/, reason: "installs a package" },
  { pattern: /\bpython3?\s+-m\s+pip\s+install\b/, reason: "installs a package" },
  { pattern: /\b(bun|yarn|pnpm)\s+(add|install|i)\b/, reason: "installs a package" },
  { pattern: /\bbunx?\s+(-g|--global)\b/, reason: "installs a package" },
  { pattern: /(^|[^\w-])brew(\s|$)/, reason: "uses Homebrew" },
  { pattern: /\bgit\s+push\b/, reason: "pushes to a remote" },
  {
    pattern: /(^|[^\w-])(mail|mailx|sendmail|mutt|msmtp|osascript|shortcuts)(\s|$)/,
    reason: "could send mail or messages",
  },
  { pattern: /\bopen\s+["']?(mailto|sms|imessage|tel|facetime):/, reason: "opens a message" },
  { pattern: /(^|[^\w-])(ssh|scp|sftp|rsync)(\s|$)/, reason: "reaches another computer" },
];

/** Paths outside the bot's folder a command may name: programs and the null device. */
const SYSTEM_PATHS = [
  "/usr/",
  "/bin/",
  "/sbin/",
  "/opt/homebrew/",
  "/dev/null",
  "/dev/stdout",
  "/dev/stderr",
];

function inside(folder: string, path: string): boolean {
  const rel = relative(resolve(folder), resolve(folder, path));
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

function systemPath(path: string): boolean {
  return SYSTEM_PATHS.some((p) => path === p.replace(/\/$/, "") || path.startsWith(p));
}

/**
 * The paths a command names: words that start with `/` or `~`, and relative words with `..`.
 * A `/` inside a web address, after a word character, or in a closing tag such as `</text>`
 * is not a path start.
 */
export function pathsIn(command: string): string[] {
  const found: string[] = [];
  for (const m of command.matchAll(/(?<![\w:./<-])(~(?=\/|\s|$)|\/)[^\s'"`;|&()<>]*/g)) {
    // A lone "/" is the root folder only as a word of its own, as in `rm -rf /`. In code such
    // as `split('/')` it is text.
    if (m[0] === "/") {
      const at = m.index ?? 0;
      const before = command[at - 1] ?? " ";
      const after = command[at + 1] ?? " ";
      if (!/\s/.test(before) || !/[\s;|&]/.test(after)) continue;
    }
    found.push(m[0]);
  }
  for (const m of command.matchAll(/(?<![\w/])\.\.(?:\/[^\s'"`;|&()<>]*)?/g)) found.push(m[0]);
  return found;
}

/** Allow a shell command only when it stays in the bot's folder and is not on the deny list. */
export function decideCommand(command: string, folder: string, home: string): CardDecision {
  for (const rule of DENIED_COMMANDS) {
    if (rule.pattern.test(command)) return { decision: "deny", reason: rule.reason };
  }
  for (const raw of pathsIn(command)) {
    const path = raw.startsWith("~") ? `${home}${raw.slice(1)}` : raw;
    if (systemPath(path)) continue;
    if (!inside(folder, path)) {
      return { decision: "deny", reason: `names a path outside the bot's folder: ${raw}` };
    }
  }
  return { decision: "allow_once", reason: "runs inside the bot's folder" };
}

/**
 * What the harness answers on an approval card. It allows reading, web lookups, the engine's
 * own sub-agents, edits inside the bot's folder, and commands that pass `decideCommand`. It
 * denies the rest: apps, saving routines or bots, and anything outside the folder.
 */
export function decideApproval(
  approval: Pick<Approval, "toolKind" | "detail" | "origin">,
  folder: string,
  home: string,
): CardDecision {
  if (approval.origin === "save") {
    return { decision: "deny", reason: "the test saves nothing new" };
  }
  switch (approval.toolKind) {
    case "file_read":
    case "search":
    case "web_fetch":
    case "web_search":
    case "browser":
    case "todo":
    case "subagent":
      return { decision: "allow_once", reason: `${approval.toolKind} is allowed` };
    case "file_edit":
    case "file_write": {
      const path = approval.detail.trim();
      return path.length > 0 && inside(folder, path)
        ? { decision: "allow_once", reason: "edits inside the bot's folder" }
        : { decision: "deny", reason: "edits outside the bot's folder" };
    }
    case "shell":
      return decideCommand(approval.detail, folder, home);
    default:
      return { decision: "deny", reason: `${approval.toolKind} is not needed for the test` };
  }
}

// ---- Usage ----

export const USAGE_LIMITS = {
  /** Codex's 5-hour window: stop at this percent or more. */
  codexFiveHourPercent: 60,
  /** Codex's weekly window: stop at this percent or more. */
  codexWeeklyPercent: 80,
} as const;

export type UsageVerdict = { ok: true } | { ok: false; reason: string };

/**
 * Stops the pass when Codex's 5-hour window is at 60 % or more, its weekly window at 80 % or
 * more, or Claude Code says its limit is close or reached. Unknown limits do not stop it.
 */
export function usageGuard(
  summary: UsageSummary,
  ids: { claude: string; codex: string },
): UsageVerdict {
  for (const c of summary.connections) {
    const limits = c.limits;
    if (!limits) continue;
    if (c.connectionId === ids.claude && limits.state !== "ok") {
      return { ok: false, reason: `Claude Code reports its limit as ${limits.state}` };
    }
    if (c.connectionId === ids.codex) {
      if (limits.state === "reached") {
        return { ok: false, reason: "Codex reports its limit as reached" };
      }
      for (const w of limits.windows) {
        if (w.windowMinutes === 300 && w.usedPercent >= USAGE_LIMITS.codexFiveHourPercent) {
          return {
            ok: false,
            reason: `Codex's 5-hour window is at ${Math.round(w.usedPercent)} %`,
          };
        }
        if (w.windowMinutes === 10_080 && w.usedPercent >= USAGE_LIMITS.codexWeeklyPercent) {
          return {
            ok: false,
            reason: `Codex's weekly window is at ${Math.round(w.usedPercent)} %`,
          };
        }
      }
    }
  }
  return { ok: true };
}

// ---- The data folder ----

/**
 * Throws unless `dataDir` is a folder inside `<root>/.kivobot-dev/`. The harness never opens
 * the owner's data folder or the test copy's.
 */
export function assertScratchDataDir(dataDir: string, root: string): string {
  const base = resolve(root, ".kivobot-dev");
  const dir = resolve(dataDir);
  const rel = relative(base, dir);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(
      `The quality harness only uses a data folder inside ${base}. It refused ${dir}.`,
    );
  }
  return dir;
}
