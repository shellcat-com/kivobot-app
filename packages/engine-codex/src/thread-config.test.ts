import { describe, expect, test } from "bun:test";
import { PERMISSION_MODES } from "@kivobot/contracts";
import {
  configOverride,
  modeSettings,
  type ThreadConfigInput,
  threadResumeParams,
  threadStartParams,
} from "./thread-config";

const input: ThreadConfigInput = {
  cwd: "/Users/dev/KivoBot/bots/ada",
  model: "gpt-6-luna",
  mode: "ask",
  instructions: "You are Ada.",
  loadProjectInstructions: true,
  mcp: { url: "http://127.0.0.1:47150/mcp", token: "test-token" },
  userServers: ["github", "notion", "codex_apps", "kivobot"],
};

describe("permission modes (master plan 4.6)", () => {
  test("each mode passes exactly the sandbox and approval policy of the table", () => {
    expect(modeSettings("read_only")).toEqual({ sandbox: "read-only", approvalPolicy: "never" });
    expect(modeSettings("ask")).toEqual({ sandbox: "read-only", approvalPolicy: "on-request" });
    expect(modeSettings("auto_edit")).toEqual({
      sandbox: "workspace-write",
      approvalPolicy: "on-request",
    });
    expect(modeSettings("full_auto")).toEqual({
      sandbox: "danger-full-access",
      approvalPolicy: "never",
    });
  });

  test("thread/start and thread/resume carry the mode's settings", () => {
    for (const mode of PERMISSION_MODES) {
      const start = threadStartParams({ ...input, mode });
      const resume = threadResumeParams("thr-1", { ...input, mode });
      expect({ sandbox: start.sandbox, approvalPolicy: start.approvalPolicy }).toEqual(
        modeSettings(mode),
      );
      expect({ sandbox: resume.sandbox, approvalPolicy: resume.approvalPolicy }).toEqual(
        modeSettings(mode),
      );
    }
  });

  test("danger-full-access appears only for Full auto", () => {
    for (const mode of PERMISSION_MODES) {
      const text = JSON.stringify([
        threadStartParams({ ...input, mode }),
        threadResumeParams("t", { ...input, mode }),
      ]);
      expect(text.includes("danger-full-access")).toBe(mode === "full_auto");
      expect(text.includes("dangerously")).toBe(false);
    }
  });
});

describe("the config override", () => {
  test("adds the KivoBot server with the bearer header and a 330 second tool limit", () => {
    const servers = configOverride(input).mcp_servers as Record<string, unknown>;
    expect(servers.kivobot).toEqual({
      url: "http://127.0.0.1:47150/mcp",
      http_headers: { Authorization: "Bearer test-token" },
      tool_timeout_sec: 330,
      startup_timeout_sec: 20,
      default_tools_approval_mode: "approve",
      enabled: true,
    });
  });

  test("turns off every MCP server of the user's own config, the apps server, and plugins", () => {
    const override = configOverride(input);
    expect(override.mcp_servers).toEqual({
      github: { enabled: false },
      notion: { enabled: false },
      kivobot: expect.objectContaining({ enabled: true }),
    });
    expect(override.features).toEqual({ apps: false, plugins: false });
  });

  test("turns off Codex's own skills: bundled ones, each listed one by name, and their instructions", () => {
    expect(configOverride(input).skills).toEqual({
      bundled: { enabled: false },
      include_instructions: false,
      config: [],
    });
    const override = configOverride({ ...input, codexSkills: ["xlsx", "pdf", "xlsx", " "] });
    expect(override.skills).toEqual({
      bundled: { enabled: false },
      include_instructions: false,
      config: [
        { name: "pdf", enabled: false },
        { name: "xlsx", enabled: false },
      ],
    });
    // The same override goes to thread/start and thread/resume.
    const withSkills = { ...input, codexSkills: ["xlsx"] };
    expect(threadStartParams(withSkills).config?.skills).toEqual(
      threadResumeParams("thr-1", withSkills).config?.skills,
    );
  });

  test("turns off AGENTS.md files only when the bot does not load project instructions", () => {
    expect("project_doc_max_bytes" in configOverride(input)).toBe(false);
    expect(configOverride({ ...input, loadProjectInstructions: false }).project_doc_max_bytes).toBe(
      0,
    );
  });

  test("thread/start passes the folder, the model, and the standing instructions", () => {
    const start = threadStartParams(input);
    expect(start).toMatchObject({
      cwd: input.cwd,
      model: "gpt-6-luna",
      developerInstructions: "You are Ada.",
      ephemeral: false,
    });
    expect("model" in threadStartParams({ ...input, model: null })).toBe(false);
    expect(threadResumeParams("thr-1", input)).toMatchObject({
      threadId: "thr-1",
      excludeTurns: true,
    });
  });
});
