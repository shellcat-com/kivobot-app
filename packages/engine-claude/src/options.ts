// The options passed to the Agent SDK's query() for one bot session.
// The permission settings come from the Claude column of the mode table in engine-kit/modes.ts.

import type {
  CanUseTool,
  EffortLevel,
  Options,
  SpawnedProcess,
  SpawnOptions,
} from "@anthropic-ai/claude-agent-sdk";
import { isBypass, modeFor, type SessionContext } from "@kivobot/engine-kit";
import { stripKeyVars } from "@kivobot/engine-kit/process";
import { KIVOBOT_SERVER } from "./map";
import { supportsInitializeDelivery } from "./version";

/** How long one call to a KivoBot tool may stay open: 5 minutes plus a margin (4.7, spike Q4). */
export const KIVOBOT_TOOL_TIMEOUT_MS = 330_000;

/** Tools of the account's claude.ai connectors. A bot sees only KivoBot's server. */
export const CONNECTOR_TOOLS_PATTERN = "mcp__claude_ai_*";

/**
 * The built-in tools a bot keeps. Every other built-in tool is off: schedulers, cron, remote
 * triggers, worktrees, background sessions, notifications, plan-mode switches, and any tool a
 * later Claude Code adds. Where versions name a tool differently, both names are listed
 * (KillShell, KillBash, and TaskStop, which stops a background shell
 * in Claude Code 2.1.328; Task and Agent). A name this version does not have is ignored.
 * MCP tools are not built-in tools: KivoBot's come from the kivobot server and allowedTools.
 */
export const BOT_TOOLS = [
  "Read",
  "Write",
  "Edit",
  "MultiEdit",
  "Glob",
  "Grep",
  "Bash",
  "BashOutput",
  "KillShell",
  "KillBash",
  "TaskStop",
  "WebFetch",
  "WebSearch",
  "TodoWrite",
  "Task",
  "Agent",
  "NotebookEdit",
  "AskUserQuestion",
  "ToolSearch",
] as const;

/**
 * Variables that tell Claude Code it runs inside another Claude Code or agent. They leak in when
 * the daemon itself is started from an agent, and a bot must not inherit them.
 */
export const NESTING_VARS = [
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SSE_PORT",
  "CLAUDE_AGENT_SDK_VERSION",
  "CODEX_THREAD_ID",
  "CODEX_SANDBOX",
] as const;

const EFFORTS: readonly string[] = ["low", "medium", "high", "xhigh", "max"];

export interface QueryOptionsInput {
  ctx: SessionContext;
  /** The user's own `claude` binary. */
  binaryPath: string;
  /** Its version, from `claude --version`. Decides how the MCP server is handed over. */
  version: string | null;
  canUseTool: CanUseTool;
  spawn: (options: SpawnOptions) => SpawnedProcess;
}

/** The environment Claude Code starts with: API-key and nesting variables removed. */
export function childEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out = stripKeyVars(env);
  for (const name of NESTING_VARS) delete out[name];
  // Turns off the account's claude.ai connectors, next to the setting below.
  out.ENABLE_CLAUDEAI_MCP_SERVERS = "false";
  return out;
}

export function buildQueryOptions(input: QueryOptionsInput): Options {
  const { ctx } = input;
  const mode = modeFor("claude", ctx.mode);
  const bypass = isBypass("claude", ctx.mode);
  const effort = ctx.effort && EFFORTS.includes(ctx.effort) ? (ctx.effort as EffortLevel) : null;
  const options: Options = {
    pathToClaudeCodeExecutable: input.binaryPath,
    spawnClaudeCodeProcess: input.spawn,
    cwd: ctx.cwd,
    env: childEnv(ctx.env),
    // 4.4 rule 3: no user settings, skills, hooks, or plugins. Project files only when asked.
    settingSources: ctx.loadProjectInstructions ? ["project"] : [],
    // Only the servers passed below. No .mcp.json, no user servers, no claude.ai connectors.
    strictMcpConfig: true,
    settings: { disableClaudeAiConnectors: true },
    tools: [...BOT_TOOLS],
    disallowedTools: [CONNECTOR_TOOLS_PATTERN],
    systemPrompt: { type: "preset", preset: "claude_code", append: ctx.instructions },
    includePartialMessages: true,
    // Ask first on Claude Code: commands that Claude Code itself judges read-only (such as
    // `echo hi`) run without a card. Everything that changes something asks. Accepted by the
    // lead; master plan 4.6 records it.
    permissionMode: mode.permissionMode,
    allowedTools: [...mode.allowedTools],
    mcpServers: {
      [KIVOBOT_SERVER]: {
        type: "http",
        url: ctx.mcp.url,
        headers: { Authorization: `Bearer ${ctx.mcp.token}` },
        timeout: KIVOBOT_TOOL_TIMEOUT_MS,
        alwaysLoad: true,
      },
    },
    // Before 2.1.330 the server goes on the command line (accepted by the lead, plan 17).
    mcpServersDelivery: supportsInitializeDelivery(input.version) ? "initialize" : "argv",
  };
  if (mode.canUseTool) options.canUseTool = input.canUseTool;
  if (mode.sandbox) {
    options.sandbox = { enabled: true, autoAllowBashIfSandboxed: mode.allowSandboxedCommands };
  }
  if (bypass) options.allowDangerouslySkipPermissions = true;
  if (ctx.model) options.model = ctx.model;
  if (effort) options.effort = effort;
  if (ctx.resumeId) options.resume = ctx.resumeId;
  return options;
}
