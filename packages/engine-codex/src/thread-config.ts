// The settings a bot thread starts with: the folder, the model, the standing instructions,
// the sandbox and approval policy for the bot's mode, and the `config` override.
//
// The override adds the KivoBot MCP server and turns off everything else that would give the
// bot tools: each MCP server from the user's own Codex config, the ChatGPT apps server,
// plugins (master plan 4.7 and the 2026-11-23 decision in section 17), and Codex's own skills
// (T52b): the user's, the project's, the admin's, and the ones bundled with Codex. A bot gets
// skills only from KivoBot, through `skill_read`.

import type { PermissionMode } from "@kivobot/contracts";
import { modeFor } from "@kivobot/engine-kit";
import type { JsonValue } from "./generated/serde_json/JsonValue";
import type { ThreadResumeParams } from "./generated/v2/ThreadResumeParams";
import type { ThreadStartParams } from "./generated/v2/ThreadStartParams";

/** The name the KivoBot server has in every bot thread. */
export const KIVOBOT_SERVER = "kivobot";

/** How long Codex lets one KivoBot tool call run. KivoBot holds a call at most 4 minutes (4.7). */
export const KIVOBOT_TOOL_TIMEOUT_SEC = 330;

/** How long Codex waits for the KivoBot server to start. */
export const KIVOBOT_STARTUP_TIMEOUT_SEC = 20;

/** Codex runs the KivoBot server's tools without asking, in every mode. */
export const KIVOBOT_TOOLS_APPROVAL = "approve";

/** Built-in servers that are not entries of the user's config and are turned off by a feature. */
export const BUILT_IN_SERVERS = new Set(["codex_apps"]);

export interface ThreadConfigInput {
  cwd: string;
  model: string | null;
  mode: PermissionMode;
  instructions: string;
  /** False keeps Codex from reading AGENTS.md files in the bot's folder. */
  loadProjectInstructions: boolean;
  mcp: { url: string; token: string };
  /** Names of the user's own MCP servers, as the app-server listed them. Turned off. */
  userServers: string[];
  /**
   * Names of the skills Codex found for the bot's folder (`skills/list`), from every scope.
   * Each is turned off by name. Left out: none were listed.
   */
  codexSkills?: string[];
}

/**
 * The `skills` part of the override, as Codex's config reference documents it:
 * `skills.bundled.enabled` turns off the skills bundled with Codex, `skills.config` entries
 * with a `name` and `enabled = false` turn off one skill each, and
 * `skills.include_instructions = false` leaves Codex's skill instructions out of the prompt.
 * Nothing is written to the user's own config.
 */
export function skillsOverride(names: readonly string[] = []): { [key: string]: JsonValue } {
  const unique = [...new Set(names.filter((name) => name.trim() !== ""))].sort();
  return {
    bundled: { enabled: false },
    include_instructions: false,
    config: unique.map((name) => ({ name, enabled: false })),
  };
}

/** The `config` override for `thread/start` and `thread/resume`. */
export function configOverride(input: ThreadConfigInput): { [key: string]: JsonValue } {
  const servers: { [name: string]: JsonValue } = {};
  for (const name of input.userServers) {
    if (name === KIVOBOT_SERVER || BUILT_IN_SERVERS.has(name)) continue;
    servers[name] = { enabled: false };
  }
  servers[KIVOBOT_SERVER] = {
    url: input.mcp.url,
    http_headers: { Authorization: `Bearer ${input.mcp.token}` },
    tool_timeout_sec: KIVOBOT_TOOL_TIMEOUT_SEC,
    startup_timeout_sec: KIVOBOT_STARTUP_TIMEOUT_SEC,
    // KivoBot's tools never raise an engine card (4.7). Without this, approval policy "never"
    // (Read only, Full auto) fails every KivoBot call, and "on-request" asks first. It covers
    // only this server's tools.
    default_tools_approval_mode: KIVOBOT_TOOLS_APPROVAL,
    enabled: true,
  };
  const override: { [key: string]: JsonValue } = {
    mcp_servers: servers,
    // `apps` is the ChatGPT apps server (codex_apps). `plugins` brings MCP servers and skills.
    features: { apps: false, plugins: false },
    skills: skillsOverride(input.codexSkills),
  };
  if (!input.loadProjectInstructions) override.project_doc_max_bytes = 0;
  return override;
}

/** The sandbox and approval policy for a mode, from the table in engine-kit. */
export function modeSettings(mode: PermissionMode): {
  sandbox: ThreadStartParams["sandbox"];
  approvalPolicy: ThreadStartParams["approvalPolicy"];
} {
  const row = modeFor("codex", mode);
  return { sandbox: row.sandbox, approvalPolicy: row.approvalPolicy };
}

export function threadStartParams(input: ThreadConfigInput): ThreadStartParams {
  return {
    cwd: input.cwd,
    ...(input.model ? { model: input.model } : {}),
    ...modeSettings(input.mode),
    developerInstructions: input.instructions,
    config: configOverride(input),
    ephemeral: false,
  };
}

export function threadResumeParams(threadId: string, input: ThreadConfigInput): ThreadResumeParams {
  return {
    threadId,
    cwd: input.cwd,
    ...(input.model ? { model: input.model } : {}),
    ...modeSettings(input.mode),
    developerInstructions: input.instructions,
    config: configOverride(input),
    // The chat history lives in KivoBot. Codex need not send the old turns back.
    excludeTurns: true,
  };
}
