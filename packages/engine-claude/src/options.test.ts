// The exact Agent SDK options for each permission mode (master plan 4.6), read from the Claude
// column of engine-kit/modes.ts.

import { describe, expect, test } from "bun:test";
import type { CanUseTool, SpawnedProcess } from "@anthropic-ai/claude-agent-sdk";
import { PERMISSION_MODES, type PermissionMode } from "@kivobot/contracts";
import type { SessionContext } from "@kivobot/engine-kit";
import { BOT_TOOLS, buildQueryOptions, childEnv, KIVOBOT_TOOL_TIMEOUT_MS } from "./options";

const canUseTool: CanUseTool = async () => ({ behavior: "deny", message: "test" });
const spawn = () => ({}) as SpawnedProcess;

function ctx(mode: PermissionMode, extra: Partial<SessionContext> = {}): SessionContext {
  return {
    botId: "01KBOT00000000000000000001",
    cwd: "/Users/dev/KivoBot/kivo",
    resumeId: null,
    binaryPath: null,
    model: null,
    effort: null,
    mode,
    instructions: "You are Kivo.",
    loadProjectInstructions: false,
    mcp: { url: "http://127.0.0.1:47140/mcp", token: "session-token", bridgeCommand: [] },
    env: { PATH: "/usr/bin:/bin", HOME: "/Users/dev" },
    onExit: () => {},
    ...extra,
  };
}

const build = (mode: PermissionMode, extra: Partial<SessionContext> = {}, version = "2.1.328") =>
  buildQueryOptions({
    ctx: ctx(mode, extra),
    binaryPath: "/Users/dev/.local/bin/claude",
    version,
    canUseTool,
    spawn,
  });

/** What every mode shares. */
const common = {
  pathToClaudeCodeExecutable: "/Users/dev/.local/bin/claude",
  spawnClaudeCodeProcess: spawn,
  cwd: "/Users/dev/KivoBot/kivo",
  env: { PATH: "/usr/bin:/bin", HOME: "/Users/dev", ENABLE_CLAUDEAI_MCP_SERVERS: "false" },
  settingSources: [],
  strictMcpConfig: true,
  settings: { disableClaudeAiConnectors: true },
  tools: [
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
  ],
  disallowedTools: ["mcp__claude_ai_*"],
  systemPrompt: { type: "preset", preset: "claude_code", append: "You are Kivo." },
  includePartialMessages: true,
  mcpServers: {
    kivobot: {
      type: "http",
      url: "http://127.0.0.1:47140/mcp",
      headers: { Authorization: "Bearer session-token" },
      timeout: 330_000,
      alwaysLoad: true,
    },
  },
  mcpServersDelivery: "argv",
};

describe("SDK options for each mode", () => {
  test("Read only: dontAsk with the read allow list, sandbox on, no callback", () => {
    expect(build("read_only")).toEqual({
      ...common,
      permissionMode: "dontAsk",
      allowedTools: ["Read", "Glob", "Grep", "WebFetch", "WebSearch", "mcp__kivobot__*"],
      sandbox: { enabled: true, autoAllowBashIfSandboxed: false },
    } as never);
  });

  test("Ask first: default with canUseTool, sandbox on", () => {
    expect(build("ask")).toEqual({
      ...common,
      permissionMode: "default",
      allowedTools: ["mcp__kivobot__*"],
      canUseTool,
      sandbox: { enabled: true, autoAllowBashIfSandboxed: false },
    } as never);
  });

  test("Auto edit: acceptEdits with canUseTool, sandboxed commands allowed", () => {
    expect(build("auto_edit")).toEqual({
      ...common,
      permissionMode: "acceptEdits",
      allowedTools: ["mcp__kivobot__*"],
      canUseTool,
      sandbox: { enabled: true, autoAllowBashIfSandboxed: true },
    } as never);
  });

  test("Full auto: bypassPermissions, no sandbox, no callback", () => {
    expect(build("full_auto")).toEqual({
      ...common,
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      allowedTools: ["mcp__kivobot__*"],
    } as never);
  });

  test("bypassPermissions appears only for Full auto", () => {
    for (const mode of PERMISSION_MODES) {
      const options = build(mode);
      const text = JSON.stringify(options);
      const bypass = mode === "full_auto";
      expect(options.permissionMode === "bypassPermissions").toBe(bypass);
      expect(options.allowDangerouslySkipPermissions === true).toBe(bypass);
      expect(text.includes("bypassPermissions")).toBe(bypass);
      expect(text.includes("allowDangerouslySkipPermissions")).toBe(bypass);
    }
  });

  test("KivoBot's tools are allowed in every mode, with a 5-minute call limit", () => {
    for (const mode of PERMISSION_MODES) {
      const options = build(mode);
      expect(options.allowedTools).toContain("mcp__kivobot__*");
      expect(options.mcpServers?.kivobot).toMatchObject({ timeout: KIVOBOT_TOOL_TIMEOUT_MS });
      expect(KIVOBOT_TOOL_TIMEOUT_MS).toBeGreaterThanOrEqual(5 * 60_000);
    }
  });
});

describe("built-in tools", () => {
  test("a bot gets exactly the allowed built-in tools, in every mode", () => {
    for (const mode of PERMISSION_MODES) expect(build(mode).tools).toEqual([...BOT_TOOLS]);
  });

  test("schedulers, worktrees, triggers, notifications, and plan-mode switches are not in it", () => {
    const tools: readonly string[] = BOT_TOOLS;
    for (const name of [
      "CronCreate",
      "CronDelete",
      "CronList",
      "ScheduleWakeup",
      "RemoteTrigger",
      "EnterWorktree",
      "ExitWorktree",
      "PushNotification",
      "EnterPlanMode",
      "ExitPlanMode",
      "Monitor",
      "Workflow",
      "SendToProject",
      "Skill",
    ]) {
      expect(tools).not.toContain(name);
    }
  });
});

describe("session settings", () => {
  test("project settings load only when the bot asks for project instructions", () => {
    expect(build("ask", { loadProjectInstructions: true }).settingSources).toEqual(["project"]);
    expect(build("ask").settingSources).toEqual([]);
  });

  test("model, effort, and resume are passed when set", () => {
    const options = build("ask", { model: "haiku", effort: "low", resumeId: "abc" });
    expect(options.model).toBe("haiku");
    expect(options.effort).toBe("low");
    expect(options.resume).toBe("abc");
    expect(build("ask", { effort: "turbo" }).effort).toBeUndefined();
  });

  test("the MCP server goes through initialize from Claude Code 2.1.330, on argv before", () => {
    expect(build("ask", {}, "2.1.328").mcpServersDelivery).toBe("argv");
    expect(build("ask", {}, "2.1.330").mcpServersDelivery).toBe("initialize");
    expect(build("ask", {}, "2.2.0").mcpServersDelivery).toBe("initialize");
  });
});

describe("child environment", () => {
  test("ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN are removed", () => {
    const env = childEnv({
      PATH: "/usr/bin",
      ANTHROPIC_API_KEY: "sk-test",
      ANTHROPIC_AUTH_TOKEN: "tok",
      OPENAI_API_KEY: "o",
      CLAUDECODE: "1",
      KEEP: "yes",
    });
    expect(env).toEqual({ PATH: "/usr/bin", KEEP: "yes", ENABLE_CLAUDEAI_MCP_SERVERS: "false" });
  });

  test("the options never carry the key variables, even when the context has them", () => {
    const options = build("ask", {
      env: { PATH: "/usr/bin", ANTHROPIC_API_KEY: "sk-test", ANTHROPIC_AUTH_TOKEN: "tok" },
    });
    expect(options.env).not.toHaveProperty("ANTHROPIC_API_KEY");
    expect(options.env).not.toHaveProperty("ANTHROPIC_AUTH_TOKEN");
  });
});
