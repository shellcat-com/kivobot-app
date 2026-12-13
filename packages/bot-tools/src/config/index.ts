// @kivobot/bot-tools/config: how each engine kind is told about the `kivobot` server
// (master plan 4.7), in two forms: HTTP straight to /mcp, and the stdio bridge for an engine
// without HTTP MCP. Each builder also says how the engine lets KivoBot's tools run without
// raising an engine card. Values match research/spike-results.md (Q4): every engine may hold
// one call for 330 seconds, a margin over KivoBot's 4-minute limit.

/** The server name. Engines see the tools as `mcp__kivobot__<tool>` or `kivobot_<tool>`. */
export const KIVOBOT_SERVER = "kivobot";
/** One call's time limit in the engine, in milliseconds. */
export const ENGINE_TOOL_TIMEOUT_MS = 330_000;
/** Claude Code: the allow-list entry for every KivoBot tool. */
export const CLAUDE_ALLOW = "mcp__kivobot__*";
/** OpenCode: the permission key for every KivoBot tool. */
export const OPENCODE_ALLOW = "kivobot_*";
/** Codex: the per-server approval mode that lets the tools run without a card. */
export const CODEX_APPROVAL = "approve";

export interface ServerTarget {
  /** The daemon's /mcp address. */
  url: string;
  /** The session's bearer token. A secret: never log it. */
  token: string;
  /** The command that starts the stdio bridge, such as `[bun, bridge/main.ts]`. */
  bridgeCommand: readonly string[];
}

/** The bridge reads these two variables (engine-acp `bridge/main.ts`). */
function bridgeEnv(target: ServerTarget): Record<string, string> {
  return { KIVOBOT_MCP_URL: target.url, KIVOBOT_MCP_TOKEN: target.token };
}

function split(command: readonly string[]): { command: string; args: string[] } {
  const [first, ...args] = command;
  if (!first) throw new Error("The bridge command is empty.");
  return { command: first, args };
}

function bearer(token: string): string {
  return `Bearer ${token}`;
}

/** Claude Code: an entry for the `mcpServers` option, and the allow-list pattern. */
export function claudeServer(target: ServerTarget) {
  const { command, args } = split(target.bridgeCommand);
  return {
    name: KIVOBOT_SERVER,
    allow: CLAUDE_ALLOW,
    http: {
      type: "http" as const,
      url: target.url,
      headers: { Authorization: bearer(target.token) },
      timeout: ENGINE_TOOL_TIMEOUT_MS,
    },
    stdio: {
      type: "stdio" as const,
      command,
      args,
      env: bridgeEnv(target),
      timeout: ENGINE_TOOL_TIMEOUT_MS,
    },
  };
}

/** Codex: an entry for `mcp_servers.kivobot` in the `thread/start` config override. */
export function codexServer(target: ServerTarget) {
  const { command, args } = split(target.bridgeCommand);
  const common = {
    tool_timeout_sec: ENGINE_TOOL_TIMEOUT_MS / 1000,
    default_tools_approval_mode: CODEX_APPROVAL,
    enabled: true,
  };
  return {
    name: KIVOBOT_SERVER,
    http: { url: target.url, http_headers: { Authorization: bearer(target.token) }, ...common },
    stdio: { command, args, env: bridgeEnv(target), ...common },
  };
}

/** An ACP agent: an entry for the `mcpServers` list of `session/new`. */
export function acpServer(target: ServerTarget) {
  const { command, args } = split(target.bridgeCommand);
  return {
    name: KIVOBOT_SERVER,
    http: {
      type: "http" as const,
      name: KIVOBOT_SERVER,
      url: target.url,
      headers: [{ name: "Authorization", value: bearer(target.token) }],
    },
    stdio: {
      name: KIVOBOT_SERVER,
      command,
      args,
      env: Object.entries(bridgeEnv(target)).map(([name, value]) => ({ name, value })),
    },
  };
}

/** OpenCode: an entry for `mcp.kivobot` in `OPENCODE_CONFIG_CONTENT`, and the permission key. */
export function opencodeServer(target: ServerTarget) {
  return {
    name: KIVOBOT_SERVER,
    allow: OPENCODE_ALLOW,
    http: {
      type: "remote" as const,
      url: target.url,
      headers: { Authorization: bearer(target.token) },
      timeout: ENGINE_TOOL_TIMEOUT_MS,
      enabled: true,
    },
    stdio: {
      type: "local" as const,
      command: [...target.bridgeCommand],
      environment: bridgeEnv(target),
      timeout: ENGINE_TOOL_TIMEOUT_MS,
      enabled: true,
    },
  };
}

/** The builder for each engine kind. The mock engine reaches /mcp over HTTP itself. */
export const SERVER_CONFIG = {
  claude: claudeServer,
  codex: codexServer,
  acp: acpServer,
  opencode: opencodeServer,
} as const;
