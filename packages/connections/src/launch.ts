// Launch arguments, a custom agent's working folder, variable names, and the newest version
// per provider (M2, T40). Kept as JSON in the store's meta table beside the connection rows, so
// the connections table needs no new columns. Variable values are never here: they live in
// the Keychain (secrets/).

import { EnvNameSchema } from "@kivobot/contracts";
import type { CoreStore } from "@kivobot/core/ports";
import { isPresetId, PRESETS } from "@kivobot/engine-acp";
import { KEY_VARS } from "@kivobot/engine-kit/process";

export const LAUNCH_KEY = "connections.launch";
export const ENV_NAMES_KEY = "connections.envNames";
export const LATEST_KEY = "connections.latest";

export interface Launch {
  args: string[];
  workingFolder: string | null;
}

type Meta = Pick<CoreStore["meta"], "get" | "set">;

function readMap<T>(meta: Meta, key: string): Record<string, T> {
  try {
    const raw = JSON.parse(meta.get(key) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

export class LaunchStore {
  constructor(private readonly meta: Meta) {}

  get(id: string): Launch {
    const row = readMap<Partial<Launch>>(this.meta, LAUNCH_KEY)[id];
    return {
      args: Array.isArray(row?.args) ? row.args.filter((a) => typeof a === "string") : [],
      workingFolder: typeof row?.workingFolder === "string" ? row.workingFolder : null,
    };
  }

  set(id: string, launch: Launch): void {
    const map = readMap<Launch>(this.meta, LAUNCH_KEY);
    if (launch.args.length === 0 && launch.workingFolder === null) delete map[id];
    else map[id] = { args: launch.args, workingFolder: launch.workingFolder };
    this.meta.set(LAUNCH_KEY, JSON.stringify(map));
  }

  envNames(id: string): string[] {
    const names = readMap<unknown>(this.meta, ENV_NAMES_KEY)[id];
    return Array.isArray(names) ? names.filter((n): n is string => typeof n === "string") : [];
  }

  setEnvNames(id: string, names: string[]): void {
    const map = readMap<string[]>(this.meta, ENV_NAMES_KEY);
    if (names.length === 0) delete map[id];
    else map[id] = names;
    this.meta.set(ENV_NAMES_KEY, JSON.stringify(map));
  }

  latest(id: string): { version: string; at: number } | null {
    const row = readMap<{ version?: unknown; at?: unknown }>(this.meta, LATEST_KEY)[id];
    if (typeof row?.version !== "string" || typeof row.at !== "number") return null;
    return { version: row.version, at: row.at };
  }

  setLatest(id: string, value: { version: string; at: number }): void {
    const map = readMap<{ version: string; at: number }>(this.meta, LATEST_KEY);
    map[id] = value;
    this.meta.set(LATEST_KEY, JSON.stringify(map));
  }

  /** Drops everything kept for a removed provider. The caller deletes the Keychain values. */
  forget(id: string): void {
    for (const key of [LAUNCH_KEY, ENV_NAMES_KEY, LATEST_KEY]) {
      const map = readMap<unknown>(this.meta, key);
      if (!(id in map)) continue;
      delete map[id];
      this.meta.set(key, JSON.stringify(map));
    }
  }
}

/**
 * Flags that skip an agent's permission questions, for any agent. KivoBot asks through its own
 * cards, and never starts an engine that skips them (AGENTS.md). Anything that starts with
 * `--dangerously` is refused too.
 */
export const BYPASS_ARGS = [
  "--yolo",
  "--dangerously-skip-permissions",
  "--dangerously-bypass-approvals-and-sandbox",
  "--allow-all-tools",
  "--allow-all-paths",
  "--allow-all-urls",
  "--allow-all",
  "--allow-tool",
  "--yes-always",
  "--trust-all-tools",
  "--auto-approve",
  "--full-auto",
] as const;

/** `--allowAllTools` to `--allow-all-tools`, `-Y` to `-y`. Keeps the leading dashes. */
function kebab(flag: string): string {
  const dashes = /^-+/.exec(flag)?.[0] ?? "";
  const body = flag.slice(dashes.length);
  // A one-letter flag keeps its case: `-a` and `-A` may differ, and both are checked.
  if (dashes.length === 1 && body.length === 1) return flag;
  return (
    dashes +
    body
      .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
      .replace(/_/g, "-")
      .toLowerCase()
  );
}

/**
 * One argument as the forms an argument parser may read it as: the flag in kebab case, with
 * `--no-` taken off as well, its `=value`, and, for a group of short flags such as `-ya`, each
 * letter on its own.
 */
export function readArg(arg: string): { flags: string[]; value: string | null } {
  if (!arg.startsWith("-") || arg === "-" || arg === "--") return { flags: [], value: null };
  const eq = arg.indexOf("=");
  const raw = eq > 0 ? arg.slice(0, eq) : arg;
  const value = eq > 0 ? arg.slice(eq + 1) : null;
  const flag = kebab(raw);
  const flags = new Set<string>([flag]);
  if (flag.startsWith("--no-")) flags.add(`--${flag.slice(5)}`);
  if (flag.startsWith("-no-")) flags.add(`-${flag.slice(4)}`);
  // `-ya`: two short flags. Lower case too, so `-Y` matches `-y`.
  if (/^-[A-Za-z]{2,}$/.test(raw)) {
    for (const letter of raw.slice(1)) flags.add(`-${letter}`);
  }
  if (/^-[A-Za-z]$/.test(raw)) flags.add(raw.toLowerCase());
  // `-yolo` with one dash, as some parsers allow.
  if (/^-[a-z][a-z-]+$/i.test(raw)) flags.add(kebab(`-${raw}`));
  return { flags: [...flags], value };
}

/** A refused long flag that `flag` names, in full or as the unique start of it. */
function matchesLong(flag: string, refused: readonly string[]): string | null {
  for (const r of refused) {
    if (!r.startsWith("--")) continue;
    if (flag === r) return r;
    // Many parsers accept the start of a long flag: `--allow-all-t` for `--allow-all-tools`.
    if (flag.startsWith("--") && flag.length >= 4 && r.startsWith(flag)) return r;
  }
  return null;
}

/** "yolo", "auto_edit", and "Auto-Edit" are the same value. */
function normValue(value: string): string {
  return value.toLowerCase().replace(/_/g, "-");
}

/** Why these launch arguments are refused, or null when they are fine. */
export function checkLaunchArgs(preset: string | null, args: readonly string[]): string | null {
  const known = isPresetId(preset) ? PRESETS[preset] : null;
  const refused = [...BYPASS_ARGS, ...(known?.refusedArgs ?? [])].map(kebab);
  const reserved = (known?.reservedArgs ?? []).map(kebab);
  const refusedValues = new Map<string, string[]>(
    Object.entries(known?.refusedValues ?? {}).map(([flag, values]) => [
      kebab(flag),
      values.map(normValue),
    ]),
  );
  for (const [i, arg] of args.entries()) {
    if (arg.trim() === "" || arg !== arg.trim() || /[\r\n]/.test(arg)) {
      return "Each argument must be one piece of text without spaces at its ends.";
    }
    const { flags, value } = readArg(arg);
    for (const flag of flags) {
      if (flag.startsWith("--dangerously") || flag.startsWith("-dangerously")) {
        return `${arg} skips the agent's own permission questions. KivoBot asks you through its cards instead, so it cannot start an agent with it.`;
      }
      const bypass = refused.includes(flag) ? flag : matchesLong(flag, refused);
      if (bypass) {
        return `${arg} skips the agent's own permission questions (${bypass}). KivoBot asks you through its cards instead, so it cannot start an agent with it.`;
      }
      const own = reserved.includes(flag) ? flag : matchesLong(flag, reserved);
      if (own) {
        return `KivoBot sets ${own} itself, to keep the agent to KivoBot's settings.`;
      }
      // A value that turns permissions off, after its flag: `--approval-mode yolo`.
      for (const [valued, bad] of refusedValues) {
        if (
          flag !== valued &&
          !(flag.startsWith("--") && flag.length >= 4 && valued.startsWith(flag))
        )
          continue;
        const given = value ?? args[i + 1] ?? "";
        if (bad.includes(normValue(given))) {
          return `${valued} ${given} skips the agent's own permission questions, so KivoBot cannot start an agent with it.`;
        }
      }
    }
  }
  return null;
}

/**
 * Names that change how a program loads code or finds its settings. A user variable never sets
 * one, so a variable cannot load other code into an agent or point it at another config.
 */
export const REFUSED_ENV = [
  "PATH",
  "HOME",
  "SHELL",
  "NODE_OPTIONS",
  "NODE_PATH",
  "BUN_OPTIONS",
  "BASH_ENV",
  "ENV",
  "ZDOTDIR",
  "PYTHONPATH",
  "PYTHONSTARTUP",
  "PERL5OPT",
  "RUBYOPT",
  // Where each agent reads its config, from each one's docs (checked 2026-11-23).
  "OPENCODE_CONFIG",
  "OPENCODE_CONFIG_DIR",
  "OPENCODE_CONFIG_CONTENT",
  "OPENCODE_PERMISSION",
  "CODEX_HOME",
  "CLAUDE_CONFIG_DIR",
  "GEMINI_CLI_HOME",
  "GEMINI_CLI_SYSTEM_SETTINGS_PATH",
  "GEMINI_CLI_SYSTEM_DEFAULTS_PATH",
  "QWEN_HOME",
  "QWEN_CODE_SAFE_MODE",
  "QWEN_CODE_SYSTEM_SETTINGS_PATH",
  "COPILOT_HOME",
  "GOOSE_PATH_ROOT",
  "GOOSE_MODE",
  "KIMI_CODE_HOME",
  "KIMI_SHARE_DIR",
  "KIRO_HOME",
  "HERMES_HOME",
  // Billing switches: Claude Code on Bedrock, Vertex, or Foundry bills per token.
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
] as const;

/** Prefixes refused the same way: the dynamic loaders, and the XDG folders configs live in. */
export const REFUSED_ENV_PREFIXES = ["DYLD_", "LD_", "XDG_", "KIVOBOT_"] as const;

/**
 * Providers billed by the user's plan. On them the API-key names would switch to billing per
 * token (master plan 4.4, rule 2). OpenCode, Goose, Qwen Code, Hermes Agent, Gemini CLI, and a
 * custom agent may need such a key to work at all, so they may have one.
 */
export const PLAN_BILLED = [
  "claude",
  "codex",
  "cursor",
  "grok",
  "kimi",
  "copilot",
  "kiro",
  "antigravity",
] as const;

/** Why a variable name is refused, or null. */
export function envNameProblem(name: string, kind: string, preset: string | null): string | null {
  if (!EnvNameSchema.safeParse(name).success) {
    return `${name} is not a variable name. Use letters, digits, and _, and start with a letter.`;
  }
  const upper = name.toUpperCase();
  if (upper.startsWith("KIVOBOT_")) return "Names that start with KIVOBOT_ are KivoBot's own.";
  const prefix = REFUSED_ENV_PREFIXES.find((p) => upper.startsWith(p));
  if (prefix) {
    return `Names that start with ${prefix} change how programs load or find their settings, so KivoBot does not set them.`;
  }
  if ((REFUSED_ENV as readonly string[]).includes(upper)) {
    return `${name} changes how a program loads or where it finds its settings and billing, so KivoBot does not set it.`;
  }
  const id = kind === "acp" ? (preset ?? "") : kind;
  if (
    (PLAN_BILLED as readonly string[]).includes(id) &&
    (KEY_VARS as readonly string[]).includes(upper)
  ) {
    return `${name} would switch this provider to billing per token. KivoBot keeps it on your plan.`;
  }
  const known = isPresetId(preset) ? PRESETS[preset] : null;
  if (known?.reservedEnv.includes(upper)) {
    return `KivoBot sets or removes ${name} itself, to keep ${known.label} to KivoBot's settings.`;
  }
  return null;
}
