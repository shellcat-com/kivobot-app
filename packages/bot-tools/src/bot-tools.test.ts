import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { acpServer, claudeServer, codexServer, opencodeServer } from "./config";
import { TOOL_GROUPS } from "./tools";

const target = {
  url: "http://127.0.0.1:47210/mcp",
  token: "t0k",
  bridgeCommand: ["/bin/bun", "/b/main.ts"],
};

describe("the tool registry", () => {
  test("the M1 tools, chat_read, skill_read, the browser tools, page_share, progress_update, and the web tools, each group for the bot scope only", () => {
    expect(TOOL_GROUPS.flatMap((g) => g.tools.map((t) => t.name)).sort()).toEqual([
      "apps_find_tools",
      "apps_list",
      "apps_request_connect",
      "apps_use",
      "ask_user",
      "browser_back",
      "browser_click",
      "browser_close",
      "browser_open",
      "browser_press",
      "browser_screenshot",
      "browser_snapshot",
      "browser_type",
      "chat_read",
      "helper_answer",
      "helper_cancel",
      "helper_run",
      "helper_status",
      "helpers_models",
      "memory_read",
      "memory_write",
      "notify_user",
      "page_share",
      "progress_update",
      "routine_create",
      "routine_delete",
      "routine_list",
      "routine_run_now",
      "routine_update",
      "skill_read",
      "team_ask",
      "team_create_bot",
      "team_list",
      "web_fetch",
      "web_search",
    ]);
    for (const group of TOOL_GROUPS) expect(group.scopes).toEqual(["bot"]);
  });

  test("every input schema is strict", () => {
    for (const tool of TOOL_GROUPS.flatMap((g) => g.tools)) {
      const schema = z.toJSONSchema(tool.input, { io: "input" }) as {
        additionalProperties?: boolean;
      };
      expect(schema.additionalProperties).toBe(false);
      expect(tool.input.safeParse({ unknownField: 1 }).success).toBe(false);
    }
  });
});

describe("engine config builders (master plan 4.7)", () => {
  test("Claude Code", () => {
    expect(claudeServer(target)).toEqual({
      name: "kivobot",
      allow: "mcp__kivobot__*",
      http: {
        type: "http",
        url: target.url,
        headers: { Authorization: "Bearer t0k" },
        timeout: 330_000,
      },
      stdio: {
        type: "stdio",
        command: "/bin/bun",
        args: ["/b/main.ts"],
        env: { KIVOBOT_MCP_URL: target.url, KIVOBOT_MCP_TOKEN: "t0k" },
        timeout: 330_000,
      },
    });
  });

  test("Codex", () => {
    const built = codexServer(target);
    expect(built.http).toEqual({
      url: target.url,
      http_headers: { Authorization: "Bearer t0k" },
      tool_timeout_sec: 330,
      default_tools_approval_mode: "approve",
      enabled: true,
    });
    expect(built.stdio).toMatchObject({ command: "/bin/bun", args: ["/b/main.ts"] });
  });

  test("ACP and OpenCode", () => {
    expect(acpServer(target).http).toEqual({
      type: "http",
      name: "kivobot",
      url: target.url,
      headers: [{ name: "Authorization", value: "Bearer t0k" }],
    });
    expect(acpServer(target).stdio.env).toEqual([
      { name: "KIVOBOT_MCP_URL", value: target.url },
      { name: "KIVOBOT_MCP_TOKEN", value: "t0k" },
    ]);
    const open = opencodeServer(target);
    expect(open.allow).toBe("kivobot_*");
    expect(open.http).toMatchObject({ type: "remote", timeout: 330_000, enabled: true });
    expect(open.stdio).toMatchObject({ type: "local", command: ["/bin/bun", "/b/main.ts"] });
  });
});
