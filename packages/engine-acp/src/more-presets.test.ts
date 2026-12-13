// The ACP presets T40 added: the command each one runs, how it keeps the user's MCP servers
// out, and launch arguments and a working folder reaching the agent process.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACP_PRESET_IDS } from "@kivobot/contracts";
import type { SessionContext } from "@kivobot/engine-kit";
import { stripKeyVars } from "@kivobot/engine-kit/process";
import { createAcpAdapters } from "./adapter";
import { ForeignMcpCache } from "./opencode/mcp-check";
import { PRESET_IDS, PRESETS, type PresetSessionInput } from "./presets";
import { probe } from "./probe";
import { childEnv, openAcpSession } from "./session";
import { makeFakeBinary } from "./testing/fake-binary";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

function ctx(over: Partial<SessionContext> = {}): SessionContext {
  return {
    botId: "bot1",
    cwd: "/tmp/bot",
    resumeId: null,
    binaryPath: null,
    model: null,
    effort: null,
    mode: "ask",
    instructions: "Be brief.",
    loadProjectInstructions: false,
    mcp: { url: "http://127.0.0.1:1/mcp", token: "secret-token-123", bridgeCommand: ["b"] },
    env: {},
    onExit: () => {},
    ...over,
  };
}

const input = (over: Partial<SessionContext> = {}): PresetSessionInput => ({
  ctx: ctx(over),
  disabledMcp: [],
  port: null,
  serverPassword: null,
});

describe("the presets of this build", () => {
  test("the preset ids are the contract's, and each has a label, docs, and install steps", () => {
    expect([...PRESET_IDS]).toEqual([...ACP_PRESET_IDS]);
    for (const id of PRESET_IDS) {
      const preset = PRESETS[id];
      expect(preset.id).toBe(id);
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.docsUrl.startsWith("https://")).toBe(true);
      expect(preset.installSteps.length).toBeGreaterThan(0);
    }
  });

  test("only OpenCode is tested; every new preset is marked untested", () => {
    for (const id of PRESET_IDS) {
      expect(PRESETS[id].tested).toBe(id === "opencode");
      if (id !== "opencode") expect(PRESETS[id].testedVersions).toEqual([]);
    }
  });

  test("each new preset starts its agent with the command and arguments from its docs", () => {
    const argv = (id: keyof typeof PRESETS) => [
      PRESETS[id].command,
      ...PRESETS[id].subcommand,
      ...PRESETS[id].args(input()),
    ];
    expect(argv("gemini")).toEqual([
      "gemini",
      "--acp",
      "--allowed-mcp-server-names=kivobot",
      "--extensions=none",
    ]);
    expect(argv("goose")).toEqual(["goose", "acp"]);
    expect(argv("qwen")).toEqual(["qwen", "--acp", "--safe-mode"]);
    expect(argv("kimi")).toEqual(["kimi", "acp"]);
    expect(argv("copilot")).toEqual(["copilot", "--acp", "--stdio", "--disable-builtin-mcps"]);
    expect(argv("kiro")).toEqual(["kiro-cli", "acp"]);
    expect(argv("antigravity")).toEqual(["agy", "acp"]);
    expect(argv("hermes")).toEqual(["hermes", "acp"]);
    expect(argv("custom")).toEqual([""]);
  });

  test("no preset starts with a flag that skips permission questions", () => {
    const bypass = /yolo|dangerously|allow-all|trust-all|auto-approve|autopilot|--force/;
    for (const id of PRESET_IDS) {
      for (const arg of PRESETS[id].args(input())) expect(arg).not.toMatch(bypass);
      for (const arg of PRESETS[id].refusedArgs)
        expect(PRESETS[id].args(input())).not.toContain(arg);
    }
  });

  test("Goose asks before each tool: GOOSE_MODE=approve wins over the user's own value", () => {
    const env = childEnv({ GOOSE_MODE: "auto", PATH: "/usr/bin" }, PRESETS.goose, input());
    expect(env.GOOSE_MODE).toBe("approve");
    expect(env.PATH).toBe("/usr/bin");
  });

  test("bypass variables are removed: Copilot's COPILOT_ALLOW_ALL, Hermes's yolo mode", () => {
    expect(childEnv({ COPILOT_ALLOW_ALL: "1" }, PRESETS.copilot, input()).COPILOT_ALLOW_ALL).toBe(
      undefined,
    );
    expect(childEnv({ HERMES_YOLO_MODE: "1" }, PRESETS.hermes, input()).HERMES_YOLO_MODE).toBe(
      undefined,
    );
  });

  test("auto-update is off where the program has a variable for it", () => {
    expect(PRESETS.kimi.env(input())).toEqual({ KIMI_CODE_NO_AUTO_UPDATE: "1" });
    expect(PRESETS.copilot.env(input())).toEqual({ COPILOT_AUTO_UPDATE: "false" });
    expect(PRESETS.antigravity.env(input())).toEqual({ AGY_CLI_DISABLE_AUTO_UPDATE: "true" });
  });

  test("Goose says it cannot keep the user's servers out until that has run on a real Goose", () => {
    expect(PRESETS.goose.mcpIsolation).toBe("none");
    expect(PRESETS.gemini.mcpIsolation).toBe("flags");
    expect(PRESETS.qwen.mcpIsolation).toBe("flags");
  });

  test("the bot prompt goes in the first message and KivoBot's server in session/new", () => {
    for (const id of PRESET_IDS) {
      if (id === "opencode") continue;
      expect(PRESETS[id].instructionsDelivery).toBe("first_prompt");
      expect(PRESETS[id].mcpDelivery).toBe("session");
      // Never call an auth method: some open a browser, Qwen's clears stored credentials.
      expect(PRESETS[id].authMethodId).toBe(null);
    }
  });

  test("a custom agent has no sign-in command; the others run their own", () => {
    const adapters = createAcpAdapters();
    const row = (preset: string, binaryPath: string | null) => ({
      id: preset,
      kind: "acp" as const,
      preset,
      label: preset,
      enabled: true,
      displayName: null,
      binaryPathOverride: null,
      binaryPath,
      version: null,
      state: "connected" as const,
      signInMethod: null,
      planLabel: null,
      billing: "unknown" as const,
      capabilities: {
        resume: true,
        approvals: true,
        questions: false,
        interrupt: true,
        modelList: "dynamic" as const,
        effort: false,
        mcp: "both" as const,
        images: false,
        usage: true,
        sandbox: false,
      },
      lastCheckedAt: null,
      error: null,
    });
    expect(adapters.custom.signInCommand(row("custom", "/x/agent"))).toBe(null);
    expect(adapters.kiro.signInCommand(row("kiro", "/x/kiro-cli"))).toEqual({
      argv: ["/x/kiro-cli", "login"],
    });
    expect(adapters.copilot.signInCommand(row("copilot", null))).toEqual({
      argv: ["copilot", "login"],
    });
  });
});

describe("launch arguments and a working folder (T40)", () => {
  function fakeSetup() {
    const fake = makeFakeBinary();
    const cwd = mkdtempSync(join(tmpdir(), "kivo-acp-bot-"));
    const folder = mkdtempSync(join(tmpdir(), "kivo-acp-folder-"));
    cleanups.push(() => {
      fake.remove();
      rmSync(cwd, { recursive: true, force: true });
      rmSync(folder, { recursive: true, force: true });
    });
    return { fake, cwd, folder };
  }

  test("a custom agent starts with the user's arguments, in its working folder", async () => {
    const { fake, cwd, folder } = fakeSetup();
    const session = await openAcpSession({
      ctx: ctx({
        cwd,
        binaryPath: fake.path,
        env: { ...stripKeyVars(process.env), FAKE_ACP_OUT: fake.out },
        launchArgs: ["--profile", "work"],
        launchCwd: folder,
      }),
      preset: PRESETS.custom,
      binaryPath: fake.path,
      foreignMcp: new ForeignMcpCache(),
    });
    cleanups.push(() => session.dispose());
    const start = fake.records().find((r) => r.start)?.start as { argv: string[]; cwd: string };
    expect(start.argv).toEqual(["--profile", "work"]);
    expect(realpathSync(start.cwd)).toBe(realpathSync(folder));
    // The session itself still works in the bot's folder.
    const opened = fake.records().find((r) => r.newSession)?.newSession as { cwd: string };
    expect(opened.cwd).toBe(cwd);
  });

  test("the user's arguments come before the preset's flags, which come last", async () => {
    const { fake, cwd } = fakeSetup();
    const session = await openAcpSession({
      ctx: ctx({
        cwd,
        binaryPath: fake.path,
        env: { ...stripKeyVars(process.env), FAKE_ACP_OUT: fake.out },
        launchArgs: ["--debug"],
      }),
      preset: PRESETS.gemini,
      binaryPath: fake.path,
      foreignMcp: new ForeignMcpCache(),
    });
    cleanups.push(() => session.dispose());
    const start = fake.records().find((r) => r.start)?.start as { argv: string[]; cwd: string };
    // The user's words come first, so none can join a preset list such as --extensions.
    expect(start.argv).toEqual([
      "--debug",
      "--acp",
      "--allowed-mcp-server-names=kivobot",
      "--extensions=none",
    ]);
    expect(realpathSync(start.cwd)).toBe(realpathSync(cwd));
  });

  test("Goose: approve mode in the process, its subcommand first, KivoBot's server in session/new", async () => {
    const { fake, cwd } = fakeSetup();
    const session = await openAcpSession({
      ctx: ctx({
        cwd,
        binaryPath: fake.path,
        env: { ...stripKeyVars(process.env), FAKE_ACP_OUT: fake.out, GOOSE_MODE: "auto" },
        launchArgs: ["--with-builtin", "developer"],
      }),
      preset: PRESETS.goose,
      binaryPath: fake.path,
      foreignMcp: new ForeignMcpCache(),
    });
    cleanups.push(() => session.dispose());
    const start = fake.records().find((r) => r.start)?.start as { goose: string; argv: string[] };
    expect(start.goose).toBe("approve");
    expect(start.argv).toEqual(["acp", "--with-builtin", "developer"]);
    const opened = fake.records().find((r) => r.newSession)?.newSession as {
      servers: string[];
      extensions: string[] | null;
    };
    expect(opened.servers).toEqual(["http:kivobot"]);
    expect(opened.extensions).toBe(null);
  });

  test("the probe of a custom agent skips the version and opens a session with its arguments", async () => {
    const { fake } = fakeSetup();
    const result = await probe({
      preset: "custom",
      path: "/usr/bin:/bin",
      binaryPathOverride: fake.path,
      env: { ...stripKeyVars(process.env), FAKE_ACP_OUT: fake.out },
      timeoutMs: 10_000,
      launchArgs: ["serve-acp"],
    });
    expect(result).toMatchObject({ state: "connected", version: null, binaryPath: fake.path });
    const start = fake.records().find((r) => r.start)?.start as { argv: string[] };
    expect(start.argv).toEqual(["serve-acp"]);
  });

  test("a custom agent with no program is not installed", async () => {
    const result = await probe({
      preset: "custom",
      path: "/usr/bin:/bin",
      binaryPathOverride: null,
      env: {},
      timeoutMs: 1_000,
    });
    expect(result.state).toBe("not_installed");
  });
});
