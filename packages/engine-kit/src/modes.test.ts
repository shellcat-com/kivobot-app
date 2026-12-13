import { describe, expect, test } from "bun:test";
import { PERMISSION_MODES } from "@kivobot/contracts";
import { isBypass, KIVOBOT_TOOLS_PATTERN, MODE_ENGINES, MODE_TABLE, modeFor } from "./modes";

describe("permission mode table", () => {
  test("has all four modes for every engine column", () => {
    expect(Object.keys(MODE_TABLE).sort()).toEqual([...PERMISSION_MODES].sort());
    for (const mode of PERMISSION_MODES) {
      expect(Object.keys(MODE_TABLE[mode]).sort()).toEqual([...MODE_ENGINES].sort());
      for (const engine of MODE_ENGINES) {
        expect(modeFor(engine, mode)).toBe(MODE_TABLE[mode][engine]);
      }
    }
  });

  test("only Full auto starts an engine without permission checks", () => {
    for (const mode of PERMISSION_MODES) {
      for (const engine of MODE_ENGINES) {
        expect(isBypass(engine, mode)).toBe(mode === "full_auto");
      }
      expect(modeFor("claude", mode).permissionMode === "bypassPermissions").toBe(
        mode === "full_auto",
      );
      expect(modeFor("codex", mode).sandbox === "danger-full-access").toBe(mode === "full_auto");
      expect(modeFor("opencode", mode).allowEverything).toBe(mode === "full_auto");
    }
  });

  test("the Claude Code column matches master plan 4.6", () => {
    expect(modeFor("claude", "read_only")).toEqual({
      permissionMode: "dontAsk",
      allowedTools: ["Read", "Glob", "Grep", "WebFetch", "WebSearch", "mcp__kivobot__*"],
      canUseTool: false,
      sandbox: true,
      allowSandboxedCommands: false,
    });
    expect(modeFor("claude", "ask")).toMatchObject({
      permissionMode: "default",
      canUseTool: true,
      sandbox: true,
      allowSandboxedCommands: false,
    });
    expect(modeFor("claude", "auto_edit")).toMatchObject({
      permissionMode: "acceptEdits",
      sandbox: true,
      allowSandboxedCommands: true,
    });
    expect(modeFor("claude", "full_auto").permissionMode).toBe("bypassPermissions");
  });

  test("KivoBot's own tools are allowed in every Claude Code mode", () => {
    for (const mode of PERMISSION_MODES) {
      expect(modeFor("claude", mode).allowedTools).toContain(KIVOBOT_TOOLS_PATTERN);
    }
  });

  test("the Codex column matches master plan 4.6", () => {
    expect(modeFor("codex", "read_only")).toEqual({
      sandbox: "read-only",
      approvalPolicy: "never",
    });
    expect(modeFor("codex", "ask")).toEqual({ sandbox: "read-only", approvalPolicy: "on-request" });
    expect(modeFor("codex", "auto_edit")).toEqual({
      sandbox: "workspace-write",
      approvalPolicy: "on-request",
    });
    expect(modeFor("codex", "full_auto")).toEqual({
      sandbox: "danger-full-access",
      approvalPolicy: "never",
    });
  });

  test("the OpenCode column matches master plan 4.6", () => {
    expect(modeFor("opencode", "read_only")).toMatchObject({
      edit: "deny",
      bash: "deny",
      webfetch: "allow",
    });
    expect(modeFor("opencode", "ask")).toMatchObject({ edit: "ask", bash: "ask", webfetch: "ask" });
    expect(modeFor("opencode", "auto_edit")).toMatchObject({
      edit: "allow",
      bash: "ask",
      webfetch: "allow",
    });
    expect(modeFor("opencode", "full_auto")).toEqual({
      edit: "allow",
      bash: "allow",
      webfetch: "allow",
      allowEverything: true,
    });
  });

  test("the rule for other ACP agents matches master plan 4.6", () => {
    expect(modeFor("acp", "read_only")).toEqual({
      edit: "reject",
      execute: "reject",
      other: "card",
    });
    expect(modeFor("acp", "ask")).toEqual({ edit: "card", execute: "card", other: "card" });
    expect(modeFor("acp", "auto_edit")).toEqual({
      edit: "allow_inside_workspace",
      execute: "card",
      other: "card",
    });
    expect(modeFor("acp", "full_auto")).toEqual({
      edit: "allow",
      execute: "allow",
      other: "allow",
    });
  });

  test("no mode below Full auto changes files or runs a command without a card", () => {
    for (const mode of ["read_only", "ask"] as const) {
      expect(modeFor("codex", mode).sandbox).toBe("read-only");
      expect(modeFor("opencode", mode).edit).not.toBe("allow");
      expect(modeFor("opencode", mode).bash).not.toBe("allow");
      expect(modeFor("acp", mode).edit).not.toBe("allow");
      expect(modeFor("acp", mode).execute).not.toBe("allow");
    }
    expect(modeFor("opencode", "auto_edit").bash).toBe("ask");
    expect(modeFor("acp", "auto_edit").execute).toBe("card");
  });
});
