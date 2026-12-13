// The OPENCODE_CONFIG_CONTENT for one bot session (master plan 4.4, 4.6, 4.7, 4.12).
// OpenCode merges it over the user's own config, last, so the keys here win. The user's files
// are never read or changed.

import type { PermissionMode } from "@kivobot/contracts";
import { modeFor, type OpenCodePermission } from "@kivobot/engine-kit";

/** The name of KivoBot's MCP server inside OpenCode. Its tools are `kivobot_<tool>`. */
export const KIVOBOT_SERVER = "kivobot";
/** OpenCode's permission key for KivoBot's tools. They never raise a card (4.7). */
export const KIVOBOT_PERMISSION = `${KIVOBOT_SERVER}_*`;
/** How long one KivoBot tool call may stay open, in milliseconds (spike Q4). */
export const KIVOBOT_TOOL_TIMEOUT_MS = 330_000;

/**
 * OpenCode's permission keys in 1.19.5. Full auto sets each one to `allow`, so a value from
 * the user's own config cannot keep a question in place.
 */
export const OPENCODE_PERMISSION_KEYS = [
  "read",
  "edit",
  "bash",
  "task",
  "skill",
  "webfetch",
  "websearch",
  "question",
  "external_directory",
  "doom_loop",
] as const;

export type PermissionBlock = Record<string, OpenCodePermission>;

/**
 * Set for every OpenCode bot process (master plan 4.4, rule 3). A bot start never updates the
 * user's OpenCode, and the user's Claude Code skills and other external skills do not load.
 * The user's global ~/.config/opencode/AGENTS.md has no switch in OpenCode 1.19.5 and is read.
 */
export const OPENCODE_BOT_ENV: Readonly<Record<string, string>> = {
  OPENCODE_DISABLE_AUTOUPDATE: "1",
  OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: "1",
  OPENCODE_DISABLE_EXTERNAL_SKILLS: "1",
};

/**
 * Set when the bot's "load project instructions" is off. In OpenCode 1.19.5 the first stops
 * the project's opencode.json, .opencode folders, and AGENTS.md, CLAUDE.md, and CONTEXT.md.
 * The second stops CLAUDE.md, the project's and ~/.claude/CLAUDE.md. When the switch is on,
 * OpenCode's default applies.
 */
export const NO_PROJECT_INSTRUCTIONS: Readonly<Record<string, string>> = {
  OPENCODE_DISABLE_PROJECT_CONFIG: "1",
  OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: "1",
};

/**
 * Removed from every OpenCode bot process. OPENCODE_PERMISSION is merged after
 * OPENCODE_CONFIG_CONTENT, so a value in the user's shell would replace the mode's permission
 * block. A user name for OpenCode's local server would break the MCP check.
 */
export const OPENCODE_DROP_ENV = ["OPENCODE_PERMISSION", "OPENCODE_SERVER_USERNAME"] as const;

/** The `permission` block for a mode, from the OpenCode column of modes.ts. */
export function permissionBlock(mode: PermissionMode): PermissionBlock {
  const row = modeFor("opencode", mode);
  if (row.allowEverything) {
    const block: PermissionBlock = { "*": "allow" };
    for (const key of OPENCODE_PERMISSION_KEYS) block[key] = "allow";
    block[KIVOBOT_PERMISSION] = "allow";
    return block;
  }
  return {
    edit: row.edit,
    bash: row.bash,
    webfetch: row.webfetch,
    [KIVOBOT_PERMISSION]: "allow",
  };
}

export interface OpenCodeConfigInput {
  mode: PermissionMode;
  model: string | null;
  instructions: string;
  mcp: { url: string; token: string };
  /** The user's MCP servers to turn off for this session. */
  disabledMcp: readonly string[];
}

export interface OpenCodeConfig {
  $schema: string;
  model?: string;
  permission: PermissionBlock;
  mcp: Record<string, Record<string, unknown>>;
  agent?: { build: { prompt: string } };
}

export function buildOpenCodeConfig(input: OpenCodeConfigInput): OpenCodeConfig {
  const mcp: OpenCodeConfig["mcp"] = {};
  for (const name of input.disabledMcp) {
    if (name !== KIVOBOT_SERVER) mcp[name] = { enabled: false };
  }
  mcp[KIVOBOT_SERVER] = {
    type: "remote",
    url: input.mcp.url,
    headers: { Authorization: `Bearer ${input.mcp.token}` },
    timeout: KIVOBOT_TOOL_TIMEOUT_MS,
    enabled: true,
  };
  return {
    $schema: "https://opencode.ai/config.json",
    ...(input.model ? { model: input.model } : {}),
    permission: permissionBlock(input.mode),
    mcp,
    ...(input.instructions ? { agent: { build: { prompt: input.instructions } } } : {}),
  };
}
