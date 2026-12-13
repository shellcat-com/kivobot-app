// The ACP session against the scripted fake agent in testing/fake-agent.ts.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PermissionMode } from "@kivobot/contracts";
import type { EngineEvent, ExitReason, SessionContext } from "@kivobot/engine-kit";
import { groupAlive, stripKeyVars } from "@kivobot/engine-kit/process";
import { ForeignMcpCache, mcpCacheKey } from "./opencode/mcp-check";
import { type AcpPreset, PRESETS } from "./presets";
import { AcpSession, AcpStartError, childEnv, openAcpSession } from "./session";
import { type FakeBinary, makeFakeBinary } from "./testing/fake-binary";

/** A preset like Cursor's, with an auth method the fake agent offers. */
const GENERIC: AcpPreset = { ...PRESETS.cursor, label: "Fake agent", authMethodId: "fake-login" };

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

interface Setup {
  fake: FakeBinary;
  exits: ExitReason[];
  ctx: SessionContext;
}

/** The test's environment without the API-key variables and without any OPENCODE_ variable. */
function shellEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(stripKeyVars(process.env)).filter(([name]) => !name.startsWith("OPENCODE_")),
  );
}

function setup(env: Record<string, string> = {}, over: Partial<SessionContext> = {}): Setup {
  const fake = makeFakeBinary();
  const cwd = mkdtempSync(join(tmpdir(), "kivo-acp-cwd-"));
  cleanups.push(() => {
    fake.remove();
    rmSync(cwd, { recursive: true, force: true });
  });
  const exits: ExitReason[] = [];
  const ctx: SessionContext = {
    botId: "bot1",
    cwd,
    resumeId: null,
    binaryPath: fake.path,
    model: null,
    effort: null,
    mode: "ask" as PermissionMode,
    instructions: "You are a test bot.",
    loadProjectInstructions: false,
    mcp: {
      url: "http://127.0.0.1:1/mcp",
      token: "secret-token-123",
      bridgeCommand: ["kivobot-bridge"],
    },
    env: { ...shellEnv(), FAKE_ACP_OUT: fake.out, ...env },
    onExit: (reason) => exits.push(reason),
    ...over,
  };
  return { fake, exits, ctx };
}

async function open(s: Setup, preset: AcpPreset = PRESETS.opencode, cache = new ForeignMcpCache()) {
  const session = await openAcpSession({
    ctx: s.ctx,
    preset,
    binaryPath: s.fake.path,
    foreignMcp: cache,
  });
  cleanups.push(() => session.dispose());
  return session;
}

/** Reads a turn. `onEvent` may act on the session as events arrive. */
async function collect(
  turn: AsyncIterable<EngineEvent>,
  onEvent?: (e: EngineEvent) => void | Promise<void>,
): Promise<EngineEvent[]> {
  const events: EngineEvent[] = [];
  for await (const event of turn) {
    events.push(event);
    await onEvent?.(event);
  }
  return events;
}

type Start = { argv: string[]; config: string; env: Record<string, string>; hasPassword: boolean };
const isDiscovery = (start: Start) =>
  (start.argv[start.argv.indexOf("--cwd") + 1] ?? "").includes("kivo-opencode-mcp-");
const starts = (fake: FakeBinary) =>
  fake
    .records()
    .map((r) => r.start as Start | undefined)
    .filter((x): x is Start => x !== undefined);
/** Starts of bot sessions, without the discovery runs. */
const botStarts = (fake: FakeBinary) => starts(fake).filter((x) => !isDiscovery(x));
const discoveryStarts = (fake: FakeBinary) => starts(fake).filter(isDiscovery);

const sent = (fake: FakeBinary, method: string) =>
  fake
    .records()
    .map((r) => r.in as { method?: string; params?: Record<string, unknown> } | undefined)
    .filter((m) => m?.method === method);

describe("ACP session with the fake agent", () => {
  test("a plain turn, then dispose", async () => {
    const s = setup();
    const session = await open(s);
    const events = await collect(session.runTurn({ context: "<kivobot-context/>", text: "hi" }));
    expect(events).toEqual([
      { type: "session", engineSessionId: "ses_fake_1" },
      { type: "text_delta", text: "hello" },
      { type: "text_done", text: "hello" },
      { type: "usage", inputTokens: 10, outputTokens: 2 },
      { type: "turn_end", status: "completed" },
    ]);
    expect(session.engineSessionId()).toBe("ses_fake_1");
    // The last initialize is the bot session's. The first is the discovery run's.
    const init = sent(s.fake, "initialize").at(-1)?.params;
    expect(init).toEqual({
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "kivobot", title: "KivoBot", version: "0.0.0" },
    });
    // OpenCode gets KivoBot through its config, not through session/new.
    expect(sent(s.fake, "session/new")[0]?.params?.mcpServers).toEqual([]);
    const prompt = sent(s.fake, "session/prompt")[0]?.params?.prompt;
    expect(prompt).toEqual([
      { type: "text", text: "<kivobot-context/>" },
      { type: "text", text: "hi" },
    ]);
    const pgid = session.pgid();
    await session.dispose();
    expect(s.exits).toEqual([{ kind: "disposed" }]);
    expect(pgid !== null && groupAlive(pgid)).toBe(false);
  });

  test("the OpenCode config carries the model, mode, KivoBot server, and agent prompt", async () => {
    const s = setup({}, { model: "opencode/x-free", mode: "auto_edit" });
    await open(s);
    const start = botStarts(s.fake)[0] as { argv: string[]; config: string };
    const port = start.argv[start.argv.indexOf("--port") + 1] ?? "";
    expect(Number(port)).toBeGreaterThan(0);
    // T40: --port first, so a launch argument that swallows it stops the session (no MCP check).
    expect(start.argv).toEqual([
      "acp",
      "--port",
      port,
      "--hostname",
      "127.0.0.1",
      "--pure",
      "--cwd",
      s.ctx.cwd,
    ]);
    const config = JSON.parse(start.config);
    expect(config.model).toBe("opencode/x-free");
    expect(config.permission).toEqual({
      edit: "allow",
      bash: "ask",
      webfetch: "allow",
      "kivobot_*": "allow",
    });
    expect(config.mcp.kivobot).toEqual({
      type: "remote",
      url: "http://127.0.0.1:1/mcp",
      headers: { Authorization: "Bearer secret-token-123" },
      timeout: 330000,
      enabled: true,
    });
    expect(config.agent).toEqual({ build: { prompt: "You are a test bot." } });
  });

  test("project instructions off: the exact OpenCode variables the agent gets", async () => {
    const s = setup({}, { loadProjectInstructions: false });
    await open(s);
    const start = botStarts(s.fake)[0] as {
      env: Record<string, string>;
      hasPassword: boolean;
    };
    expect(start.env).toEqual({
      OPENCODE_DISABLE_AUTOUPDATE: "1",
      OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: "1",
      OPENCODE_DISABLE_EXTERNAL_SKILLS: "1",
      OPENCODE_DISABLE_PROJECT_CONFIG: "1",
      OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: "1",
    });
    expect(start.hasPassword).toBe(true);
  });

  test("project instructions on: OpenCode's default, autoupdate still off", async () => {
    const s = setup({}, { loadProjectInstructions: true });
    await open(s);
    const start = botStarts(s.fake)[0] as { env: Record<string, string> };
    expect(start.env).toEqual({
      OPENCODE_DISABLE_AUTOUPDATE: "1",
      OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: "1",
      OPENCODE_DISABLE_EXTERNAL_SKILLS: "1",
    });
  });

  test("OPENCODE_PERMISSION from the user's shell does not reach OpenCode", async () => {
    const s = setup({ OPENCODE_PERMISSION: '{"bash":"allow"}', OPENCODE_SERVER_USERNAME: "x" });
    const env = childEnv(s.ctx.env, PRESETS.opencode, {
      ctx: s.ctx,
      disabledMcp: [],
      port: 1,
      serverPassword: "pw",
    });
    expect("OPENCODE_PERMISSION" in env).toBe(false);
    expect("OPENCODE_SERVER_USERNAME" in env).toBe(false);
    expect(env.OPENCODE_SERVER_PASSWORD).toBe("pw");
    expect(JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? "{}").permission.bash).toBe("ask");
    // The session still opens and the MCP check passes.
    await open(s);
    const start = botStarts(s.fake)[0] as { env: Record<string, string> };
    expect(Object.keys(start.env).sort()).toEqual([
      "OPENCODE_DISABLE_AUTOUPDATE",
      "OPENCODE_DISABLE_CLAUDE_CODE_PROMPT",
      "OPENCODE_DISABLE_CLAUDE_CODE_SKILLS",
      "OPENCODE_DISABLE_EXTERNAL_SKILLS",
      "OPENCODE_DISABLE_PROJECT_CONFIG",
    ]);
  });

  test("auth required: authenticates once with the preset's method, then opens", async () => {
    const s = setup({ FAKE_ACP_AUTH: "once" });
    await open(s, GENERIC);
    expect(sent(s.fake, "authenticate").map((m) => m?.params)).toEqual([
      { methodId: "fake-login" },
    ]);
    expect(sent(s.fake, "session/new").length).toBe(2);
  });

  test("auth required and still refused: needs sign-in, nothing reported as an exit", async () => {
    const s = setup({ FAKE_ACP_AUTH: "never" });
    const error = await open(s, GENERIC).catch((e) => e);
    expect(error).toBeInstanceOf(AcpStartError);
    expect((error as AcpStartError).code).toBe("needs_sign_in");
    expect(s.exits).toEqual([]);
  });

  test("auth required on a preset that may not authenticate: no authenticate call", async () => {
    const s = setup({ FAKE_ACP_AUTH: "once" });
    const error = await open(s, PRESETS.cursor).catch((e) => e);
    expect((error as AcpStartError).code).toBe("needs_sign_in");
    expect(sent(s.fake, "authenticate")).toEqual([]);
  });

  test("permission allowed through a card", async () => {
    const s = setup({ FAKE_ACP_SCENARIO: "permission" });
    const session = await open(s);
    const events = await collect(session.runTurn({ context: "", text: "go" }), async (e) => {
      if (e.type === "approval_request") await session.respondApproval(e.requestId, "allow");
    });
    const card = events.find((e) => e.type === "approval_request");
    expect(card).toMatchObject({
      type: "approval_request",
      callId: "call_1",
      toolKind: "shell",
      title: "touch probe.txt",
      detail: "touch probe.txt",
      canAlwaysAllow: true,
    });
    expect(events.indexOf(card as EngineEvent)).toBeGreaterThan(
      events.findIndex((e) => e.type === "tool_start"),
    );
    expect(events).toContainEqual({
      type: "tool_end",
      callId: "call_1",
      status: "completed",
      output: "done",
    });
    expect(events.at(-1)).toEqual({ type: "turn_end", status: "completed" });
    const answer = s.fake.records().find((r) => r.permissionAnswer)?.permissionAnswer;
    expect(answer).toEqual({ outcome: { outcome: "selected", optionId: "once" } });
  });

  test("Always allow goes back as the agent's own always option", async () => {
    const s = setup({ FAKE_ACP_SCENARIO: "permission" });
    const session = await open(s);
    await collect(session.runTurn({ context: "", text: "go" }), async (e) => {
      if (e.type === "approval_request") await session.respondApproval(e.requestId, "allow_always");
    });
    const answer = s.fake.records().find((r) => r.permissionAnswer)?.permissionAnswer;
    expect(answer).toEqual({ outcome: { outcome: "selected", optionId: "always" } });
  });

  test("permission denied through a card", async () => {
    const s = setup({ FAKE_ACP_SCENARIO: "permission" });
    const session = await open(s);
    const events = await collect(session.runTurn({ context: "", text: "go" }), async (e) => {
      if (e.type === "approval_request") await session.respondApproval(e.requestId, "deny");
    });
    expect(events).toContainEqual({
      type: "tool_end",
      callId: "call_1",
      status: "denied",
      output: "rejected",
    });
    const answer = s.fake.records().find((r) => r.permissionAnswer)?.permissionAnswer;
    expect(answer).toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
  });

  test("another ACP agent in Read only: an execute call is rejected without a card", async () => {
    const s = setup({ FAKE_ACP_SCENARIO: "permission" }, { mode: "read_only" });
    const session = await open(s, GENERIC);
    const events = await collect(session.runTurn({ context: "", text: "go" }));
    expect(events.some((e) => e.type === "approval_request")).toBe(false);
    expect(events).toContainEqual({
      type: "tool_end",
      callId: "call_1",
      status: "denied",
      output: "rejected",
    });
  });

  test("another ACP agent in Auto edit: a move out of the bot's folder raises a card", async () => {
    const s = setup({ FAKE_ACP_SCENARIO: "move" }, { mode: "auto_edit" });
    const session = await open(s, GENERIC);
    const events = await collect(session.runTurn({ context: "", text: "go" }), async (e) => {
      if (e.type === "approval_request") await session.respondApproval(e.requestId, "deny");
    });
    const card = events.find((e) => e.type === "approval_request");
    expect(card).toMatchObject({
      type: "approval_request",
      callId: "call_1",
      toolKind: "file_edit",
    });
  });

  test("another ACP agent in Full auto: allowed without a card", async () => {
    const s = setup({ FAKE_ACP_SCENARIO: "permission" }, { mode: "full_auto" });
    const session = await open(s, GENERIC);
    const events = await collect(session.runTurn({ context: "", text: "go" }));
    expect(events.some((e) => e.type === "approval_request")).toBe(false);
    const answer = s.fake.records().find((r) => r.permissionAnswer)?.permissionAnswer;
    expect(answer).toEqual({ outcome: { outcome: "selected", optionId: "once" } });
  });

  test("another ACP agent: KivoBot over HTTP in session/new, instructions in the first prompt only", async () => {
    const s = setup({}, { model: "fake/b", effort: "low" });
    const session = await open(s, GENERIC);
    await collect(session.runTurn({ context: "ctx", text: "one" }));
    await collect(session.runTurn({ context: "ctx", text: "two" }));
    expect(sent(s.fake, "session/new")[0]?.params?.mcpServers).toEqual([
      {
        type: "http",
        name: "kivobot",
        url: "http://127.0.0.1:1/mcp",
        headers: [{ name: "Authorization", value: "Bearer secret-token-123" }],
      },
    ]);
    const prompts = sent(s.fake, "session/prompt").map((m) => m?.params?.prompt);
    expect(prompts[0]).toEqual([
      {
        type: "text",
        text: "<kivobot-instructions>\nYou are a test bot.\n</kivobot-instructions>",
      },
      { type: "text", text: "ctx" },
      { type: "text", text: "one" },
    ]);
    expect(prompts[1]).toEqual([
      { type: "text", text: "ctx" },
      { type: "text", text: "two" },
    ]);
    expect(sent(s.fake, "session/set_config_option").map((m) => m?.params)).toEqual([
      { sessionId: "ses_fake_1", configId: "model", value: "fake/b" },
      { sessionId: "ses_fake_1", configId: "effort", value: "low" },
    ]);
  });

  test("cancel mid-prompt ends the turn as interrupted, and the session stays usable", async () => {
    const s = setup({ FAKE_ACP_SCENARIO: "cancel" });
    const session = await open(s);
    let asked = false;
    const events = await collect(session.runTurn({ context: "", text: "count" }), async (e) => {
      if (e.type === "text_delta" && !asked) {
        asked = true;
        await session.interrupt();
      }
    });
    expect(events.at(-1)).toEqual({ type: "turn_end", status: "interrupted" });
    expect(sent(s.fake, "session/cancel").map((m) => m?.params)).toEqual([
      { sessionId: "ses_fake_1" },
    ]);
    expect(s.exits).toEqual([]);
  });

  test("interrupt while a card is open answers the agent with cancelled", async () => {
    const s = setup({ FAKE_ACP_SCENARIO: "permission" });
    const session = await open(s);
    const events = await collect(session.runTurn({ context: "", text: "go" }), async (e) => {
      if (e.type === "approval_request") await session.interrupt();
    });
    expect(events.at(-1)).toEqual({ type: "turn_end", status: "interrupted" });
    const answer = s.fake.records().find((r) => r.permissionAnswer)?.permissionAnswer;
    expect(answer).toEqual({ outcome: { outcome: "cancelled" } });
  });

  test("the agent exits mid-prompt: the turn fails, its group is killed, the exit is reported", async () => {
    const s = setup({ FAKE_ACP_SCENARIO: "exit" });
    const session = await open(s);
    const events = await collect(session.runTurn({ context: "", text: "go" }));
    expect(events.at(-1)).toEqual({
      type: "turn_end",
      status: "failed",
      error: { code: "engine_exited", message: "OpenCode stopped during the turn." },
    });
    for (let i = 0; i < 50 && s.exits.length === 0; i++) await Bun.sleep(20);
    expect(s.exits).toEqual([{ kind: "exited", code: 3, signal: null }]);
    const child = s.fake.records().find((r) => r.child)?.child as number;
    expect(child).toBeGreaterThan(0);
    let alive = true;
    for (let i = 0; i < 50 && alive; i++) {
      try {
        process.kill(child, 0);
        await Bun.sleep(20);
      } catch {
        alive = false;
      }
    }
    expect(alive).toBe(false);
    const after = await collect(session.runTurn({ context: "", text: "again" }));
    expect(after).toEqual([
      {
        type: "turn_end",
        status: "failed",
        error: { code: "engine_exited", message: "OpenCode is no longer running." },
      },
    ]);
  });

  test("resume loads the session; the replayed history is not part of the turn", async () => {
    const s = setup({}, { resumeId: "ses_fake_1" });
    const session = await open(s);
    const events = await collect(session.runTurn({ context: "", text: "hi" }));
    expect(sent(s.fake, "session/load").length).toBe(1);
    expect(sent(s.fake, "session/new").length).toBe(0);
    expect(events.filter((e) => e.type === "text_delta")).toEqual([
      { type: "text_delta", text: "hello" },
    ]);
  });

  test("resume of a session the agent no longer has starts a new one", async () => {
    const s = setup({}, { resumeId: "ses_gone" });
    const session = await open(s);
    expect(session.engineSessionId()).toBe("ses_fake_1");
    expect(sent(s.fake, "session/new").length).toBe(1);
  });

  test("an agent on another protocol version is refused", async () => {
    const s = setup({ FAKE_ACP_VERSION: "2" });
    const error = await open(s).catch((e) => e);
    expect((error as AcpStartError).code).toBe("protocol_version");
  });
});

describe("only KivoBot's MCP server", () => {
  test("discovery lists the user's servers first, so the first bot session has them off", async () => {
    const s = setup({
      FAKE_MCP_STATUS: JSON.stringify({
        kivobot: "connected",
        github: "connected",
        off: "disabled",
      }),
    });
    const cache = new ForeignMcpCache();
    const session = await open(s, PRESETS.opencode, cache);
    expect(session).toBeInstanceOf(AcpSession);
    const [found] = discoveryStarts(s.fake);
    const bots = botStarts(s.fake);
    expect(discoveryStarts(s.fake).length).toBe(1);
    expect(bots.length).toBe(1);
    // Discovery: --pure, an empty temp folder, no KivoBot server, the bot switches.
    const tmp = found?.argv[3] ?? "";
    expect(tmp).toContain("kivo-opencode-mcp-");
    expect(found?.argv).toEqual([
      "acp",
      "--pure",
      "--cwd",
      tmp,
      "--port",
      found?.argv[5] ?? "",
      "--hostname",
      "127.0.0.1",
    ]);
    expect(JSON.parse(found?.config ?? "")).toEqual({ $schema: "https://opencode.ai/config.json" });
    expect(found?.env).toEqual({
      OPENCODE_DISABLE_AUTOUPDATE: "1",
      OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: "1",
      OPENCODE_DISABLE_EXTERNAL_SKILLS: "1",
      OPENCODE_DISABLE_PROJECT_CONFIG: "1",
      OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: "1",
    });
    expect(found?.hasPassword).toBe(true);
    // The first bot session turns both off from the start.
    const config = JSON.parse(bots[0]?.config ?? "{}");
    expect(config.mcp.github).toEqual({ enabled: false });
    expect(config.mcp.off).toEqual({ enabled: false });
    // The discovery process and its folder are gone.
    const { existsSync } = await import("node:fs");
    expect(existsSync(tmp)).toBe(false);
    // A later session within 10 minutes does not run discovery again.
    await open({ ...s, ctx: { ...s.ctx } }, PRESETS.opencode, cache);
    expect(discoveryStarts(s.fake).length).toBe(1);
    expect(botStarts(s.fake).length).toBe(2);
  });

  test("the names are kept for 10 minutes, then discovered again", async () => {
    let now = 1_000_000;
    const cache = new ForeignMcpCache(10 * 60 * 1000, () => now);
    const s = setup({
      FAKE_MCP_STATUS: JSON.stringify({ kivobot: "connected", github: "connected" }),
    });
    await open(s, PRESETS.opencode, cache);
    now += 10 * 60 * 1000 - 1;
    await open({ ...s, ctx: { ...s.ctx } }, PRESETS.opencode, cache);
    expect(discoveryStarts(s.fake).length).toBe(1);
    now += 1;
    await open({ ...s, ctx: { ...s.ctx } }, PRESETS.opencode, cache);
    expect(discoveryStarts(s.fake).length).toBe(2);
  });

  test("discovery that fails starts no bot session", async () => {
    const s = setup({ FAKE_MCP_DISCOVERY_FAIL: "1" });
    const error = await open(s).catch((e) => e);
    expect(error).toBeInstanceOf(AcpStartError);
    expect((error as AcpStartError).code).toBe("foreign_mcp");
    expect(botStarts(s.fake).length).toBe(0);
  });

  test("a server only the bot's folder adds is turned off in a second session", async () => {
    const s = setup({ FAKE_MCP_PROJECT: JSON.stringify({ proj: "connected" }) });
    const cache = new ForeignMcpCache();
    await open(s, PRESETS.opencode, cache);
    const bots = botStarts(s.fake);
    expect(bots.length).toBe(2);
    expect(JSON.parse(bots[0]?.config ?? "{}").mcp.proj).toBeUndefined();
    expect(JSON.parse(bots[1]?.config ?? "{}").mcp.proj).toEqual({ enabled: false });
    expect(cache.get(mcpCacheKey(s.fake.path, s.ctx.env))).toEqual(["proj"]);
  });

  test("a foreign server that stays on fails the session", async () => {
    const s = setup({
      FAKE_MCP_STATUS: JSON.stringify({ kivobot: "connected", github: "connected" }),
      FAKE_MCP_IGNORE_DISABLE: "1",
    });
    const error = await open(s).catch((e) => e);
    expect(error).toBeInstanceOf(AcpStartError);
    expect((error as AcpStartError).code).toBe("foreign_mcp");
    expect(s.exits).toEqual([]);
  });

  test("the local server rejects a request without the session's password", async () => {
    const s = setup();
    await open(s);
    const argv = (botStarts(s.fake)[0] as { argv: string[] } | undefined)?.argv ?? [];
    const port = argv[argv.indexOf("--port") + 1];
    const response = await fetch(`http://127.0.0.1:${port}/mcp`);
    expect(response.status).toBe(401);
  });
});

describe("attachments (T37)", () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

  function stored(dir: string) {
    const image = join(dir, "01KATTACH00000000000000001.png");
    const file = join(dir, "01KATTACH00000000000000002.txt");
    writeFileSync(image, PNG);
    writeFileSync(file, "two lines\nof notes\n");
    return [
      {
        id: "01KATTACH00000000000000001",
        name: "screen.png",
        kind: "image" as const,
        mime: "image/png",
        bytes: PNG.length,
        path: image,
      },
      {
        id: "01KATTACH00000000000000002",
        name: "notes.txt",
        kind: "file" as const,
        mime: "text/plain",
        bytes: 18,
        path: file,
      },
    ];
  }

  test("an agent that cannot take images gets the paths and the chat says so", async () => {
    const s = setup();
    const data = mkdtempSync(join(tmpdir(), "kivo-acp-data-"));
    cleanups.push(() => rmSync(data, { recursive: true, force: true }));
    const session = await open(s);
    const events = await collect(
      session.runTurn({ context: "", text: "what is this?", attachments: stored(data) }),
    );
    expect(events).toContainEqual({
      type: "images_not_seen",
      text: "This model can't see images, so I sent the file path only.",
    });
    expect(events.at(-1)).toEqual({ type: "turn_end", status: "completed" });
    const prompt = sent(s.fake, "session/prompt")[0]?.params?.prompt as Array<{
      type: string;
      text?: string;
    }>;
    expect(prompt.some((b) => b.type === "image")).toBe(false);
    expect(prompt.at(-1)).toEqual({
      type: "text",
      text: "what is this?\n\nAttached: screen.png at ./attachments/screen.png\nAttached: notes.txt at ./attachments/notes.txt",
    });
    expect(readFileSync(join(s.ctx.cwd, "attachments", "screen.png"))).toEqual(PNG);
    expect(readFileSync(join(s.ctx.cwd, "attachments", "notes.txt"), "utf8")).toBe(
      "two lines\nof notes\n",
    );
  });

  test("an agent that takes images gets an image block, and no note", async () => {
    const s = setup({ FAKE_ACP_IMAGES: "1" });
    const data = mkdtempSync(join(tmpdir(), "kivo-acp-data-"));
    cleanups.push(() => rmSync(data, { recursive: true, force: true }));
    const session = await open(s);
    const [image] = stored(data);
    const events = await collect(
      session.runTurn({ context: "", text: "", attachments: image ? [image] : [] }),
    );
    expect(events.some((e) => e.type === "images_not_seen")).toBe(false);
    const prompt = sent(s.fake, "session/prompt")[0]?.params?.prompt;
    expect(prompt).toEqual([
      { type: "text", text: "Attached image: screen.png" },
      { type: "image", mimeType: "image/png", data: PNG.toString("base64") },
    ]);
  });
});
