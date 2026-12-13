// Session tests against a fake app-server: a real child process in its own process group.

import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Connection } from "@kivobot/contracts";
import type { EngineEvent, EngineSession, ExitReason, SessionContext } from "@kivobot/engine-kit";
import { groupAlive } from "@kivobot/engine-kit/process";
import { type CodexAdapterOptions, createCodexAdapter } from "./adapter";
import { SERVER_NAMES_TTL_MS, ServerNameCache } from "./server-cache";
import { SERVERS_NOT_OFF } from "./session";

const FAKE = join(import.meta.dir, "testing", "fake-app-server.ts");
const command = [process.execPath, FAKE];

let dir = "";
let open: EngineSession[] = [];

afterEach(async () => {
  for (const s of open) await s.dispose().catch(() => {});
  open = [];
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

function setup(overrides: Partial<SessionContext> = {}) {
  dir = mkdtempSync(join(tmpdir(), "kivobot-codex-test-"));
  const logPath = join(dir, "fake.jsonl");
  const exits: ExitReason[] = [];
  const ctx: SessionContext = {
    botId: "bot1",
    cwd: dir,
    resumeId: null,
    binaryPath: null,
    model: "gpt-fake-small",
    effort: "low",
    mode: "ask",
    instructions: "You are a test bot.",
    loadProjectInstructions: false,
    mcp: { url: "http://127.0.0.1:47150/mcp", token: "test-token", bridgeCommand: [] },
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: dir,
      FAKE_LOG: logPath,
      KEEP_ME: "yes",
      OPENAI_API_KEY: "sk-should-not-pass",
      CODEX_API_KEY: "should-not-pass",
    },
    onExit: (reason) => exits.push(reason),
    ...overrides,
  };
  const readLog = (): ReturnType<typeof JSON.parse>[] =>
    readFileSync(logPath, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
  /** The log cut into one part for each fake process, in start order. */
  const processes = () => {
    const parts: Array<{ pid: number; env: Record<string, unknown>; msgs: Json[] }> = [];
    for (const entry of readLog()) {
      if (entry.env) parts.push({ pid: entry.pid, env: entry.env, msgs: [] });
      else parts.at(-1)?.msgs.push(entry);
    }
    return parts;
  };
  return { ctx, exits, readLog, processes };
}

type Json = ReturnType<typeof JSON.parse>;
const isDiscovery = (m: Json) => m.method === "mcpServerStatus/list" && !m.params?.threadId;

async function openSession(
  ctx: SessionContext,
  options: CodexAdapterOptions = { command },
): Promise<EngineSession> {
  const session = await createCodexAdapter({ requestTimeoutMs: 5000, ...options }).openSession(ctx);
  open.push(session);
  return session;
}

async function collect(
  stream: AsyncIterable<EngineEvent>,
  onEvent?: (e: EngineEvent) => void,
): Promise<EngineEvent[]> {
  const events: EngineEvent[] = [];
  for await (const event of stream) {
    events.push(event);
    onEvent?.(event);
  }
  return events;
}

describe("openSession", () => {
  test("no child gets OPENAI_API_KEY or CODEX_API_KEY, and each keeps the rest", async () => {
    const { ctx, processes } = setup();
    await openSession(ctx);
    const all = processes();
    // The discovery app-server and the bot's app-server.
    expect(all).toHaveLength(2);
    for (const p of all) {
      expect(p.env).toEqual({
        OPENAI_API_KEY: null,
        CODEX_API_KEY: null,
        ANTHROPIC_API_KEY: null,
        KEEP_ME: "yes",
      });
    }
  });

  test("names are found in a separate app-server; the bot's first thread request turns them off", async () => {
    const { ctx, processes } = setup();
    const session = await openSession(ctx);
    expect(session.engineSessionId()).toBe("thr-fake");
    const [discovery, bot] = processes();
    const methods = (p: { msgs: Json[] } | undefined) =>
      (p?.msgs ?? []).filter((m) => m.method).map((m) => m.method);
    expect(methods(discovery)).toEqual(["initialize", "initialized", "mcpServerStatus/list"]);
    // The discovery app-server is gone before the bot's starts.
    expect(groupAlive(discovery?.pid ?? 0)).toBe(false);
    // The bot's app-server never lists the user's servers. After the handshake it lists the
    // skills Codex found for the folder, opens the thread, then checks its servers are off.
    expect(methods(bot)).toEqual([
      "initialize",
      "initialized",
      "skills/list",
      "thread/start",
      "mcpServerStatus/list",
    ]);
    expect(bot?.msgs.find((m) => m.method === "skills/list").params).toEqual({ cwds: [ctx.cwd] });
    expect(bot?.msgs.some(isDiscovery)).toBe(false);
    expect(bot?.msgs.find((m) => m.method === "mcpServerStatus/list").params.threadId).toBe(
      "thr-fake",
    );
    const start = bot?.msgs.find((m) => m.method === "thread/start").params;
    expect(start).toMatchObject({
      cwd: ctx.cwd,
      model: "gpt-fake-small",
      sandbox: "read-only",
      approvalPolicy: "on-request",
      developerInstructions: "You are a test bot.",
    });
    expect(start.config.mcp_servers).toEqual({
      github: { enabled: false },
      kivobot: {
        url: "http://127.0.0.1:47150/mcp",
        http_headers: { Authorization: "Bearer test-token" },
        tool_timeout_sec: 330,
        startup_timeout_sec: 20,
        default_tools_approval_mode: "approve",
        enabled: true,
      },
    });
    expect(start.config.features).toEqual({ apps: false, plugins: false });
    expect(start.config.project_doc_max_bytes).toBe(0);
    // Codex's own skills (the user's and the bundled ones) are off for the thread (T52b).
    expect(start.config.skills).toEqual({
      bundled: { enabled: false },
      include_instructions: false,
      config: [
        { name: "skill-creator", enabled: false },
        { name: "xlsx", enabled: false },
      ],
    });
  });

  test("when skills/list fails, a warning is logged and bundled skills and skill instructions stay off", async () => {
    const { ctx, processes } = setup();
    const warnings: Array<{ event: string; data: Record<string, unknown> }> = [];
    const session = await openSession(
      { ...ctx, env: { ...ctx.env, FAKE_NO_SKILLS_LIST: "1" } },
      { command, warn: (event, data) => warnings.push({ event, data }) },
    );
    expect(session.engineSessionId()).toBe("thr-fake");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.event).toBe("codex.skills_list_failed");
    expect(warnings[0]?.data).toMatchObject({ botId: ctx.botId });
    expect(String(warnings[0]?.data.message)).toContain("skills/list");
    expect(JSON.stringify(warnings)).not.toContain("test-token");
    const bot = processes().at(-1);
    const start = bot?.msgs.find((m) => m.method === "thread/start").params;
    expect(start.config.skills.bundled).toEqual({ enabled: false });
    expect(start.config.skills.include_instructions).toBe(false);
    expect(start.config.skills.config ?? []).toEqual([]);
  });

  test("starts the binary in ctx.binaryPath", async () => {
    const { ctx, readLog } = setup();
    // A stand-in `codex` binary that runs the fake.
    const binary = join(dir, "codex");
    writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
    chmodSync(binary, 0o755);
    const session = await openSession({ ...ctx, binaryPath: binary }, {});
    expect(session.engineSessionId()).toBe("thr-fake");
    expect(readLog()[0].argv).toEqual(["app-server"]);
  });

  test("resumes the thread it is given", async () => {
    const { ctx, readLog } = setup({ resumeId: "thr-old" });
    const session = await openSession(ctx);
    expect(session.engineSessionId()).toBe("thr-old");
    const resume = readLog().find((m) => m.method === "thread/resume");
    expect(resume.params).toMatchObject({
      threadId: "thr-old",
      sandbox: "read-only",
      excludeTurns: true,
    });
  });
});

describe("runTurn", () => {
  test("streams a reply and ends with one turn_end", async () => {
    const { ctx, readLog } = setup();
    const session = await openSession(ctx);
    const events = await collect(
      session.runTurn({ context: "<kivobot-context>now</kivobot-context>", text: "hello" }),
    );
    expect(events).toEqual([
      { type: "session", engineSessionId: "thr-fake" },
      { type: "text_delta", text: "Hi" },
      { type: "text_done", text: "Hi" },
      { type: "usage", inputTokens: 10, outputTokens: 2 },
      { type: "turn_end", status: "completed" },
    ]);
    const turnStart = readLog().find((m) => m.method === "turn/start");
    expect(turnStart.params).toMatchObject({
      threadId: "thr-fake",
      model: "gpt-fake-small",
      effort: "low",
      input: [
        { type: "text", text: "<kivobot-context>now</kivobot-context>", text_elements: [] },
        { type: "text", text: "hello", text_elements: [] },
      ],
    });
  });

  test("an approval card round trip: allow_always answers acceptForSession", async () => {
    const { ctx, readLog } = setup();
    const session = await openSession(ctx);
    const events = await collect(session.runTurn({ context: "", text: "approve" }), (e) => {
      if (e.type === "approval_request") void session.respondApproval(e.requestId, "allow_always");
    });
    expect(events.map((e) => e.type)).toEqual([
      "session",
      "tool_start",
      "approval_request",
      "tool_end",
      "turn_end",
    ]);
    expect(events[2]).toMatchObject({
      requestId: "codex-100",
      detail: "touch x",
      toolKind: "shell",
    });
    expect(events[3]).toEqual({ type: "tool_end", callId: "c1", status: "completed" });
    expect(readLog().find((m) => m.id === 100 && !m.method)).toEqual({
      id: 100,
      result: { decision: "acceptForSession" },
    });
  });

  test("deny declines the command", async () => {
    const { ctx } = setup();
    const session = await openSession(ctx);
    const events = await collect(session.runTurn({ context: "", text: "approve" }), (e) => {
      if (e.type === "approval_request") void session.respondApproval(e.requestId, "deny");
    });
    expect(events.find((e) => e.type === "tool_end")).toEqual({
      type: "tool_end",
      callId: "c1",
      status: "denied",
    });
  });

  test("a question card round trip", async () => {
    const { ctx } = setup();
    const session = await openSession(ctx);
    const events = await collect(session.runTurn({ context: "", text: "question" }), (e) => {
      if (e.type === "question_request") void session.answerQuestion(e.requestId, { q: ["A"] });
    });
    expect(events.find((e) => e.type === "text_done")).toEqual({
      type: "text_done",
      text: "picked A",
    });
  });

  test("a KivoBot tool's elicitation is accepted without a card; another server's is declined", async () => {
    const { ctx } = setup();
    const session = await openSession(ctx);
    const events = await collect(session.runTurn({ context: "", text: "elicit" }));
    expect(events.some((e) => e.type === "approval_request" || e.type === "question_request")).toBe(
      false,
    );
    expect(events.find((e) => e.type === "text_done")).toEqual({
      type: "text_done",
      text: "accept decline",
    });
  });

  test("survives an unknown notification, an unknown server request, and a line cut in two", async () => {
    const { ctx } = setup();
    const session = await openSession(ctx);
    const events = await collect(session.runTurn({ context: "", text: "strange" }));
    expect(events.find((e) => e.type === "text_done")).toEqual({
      type: "text_done",
      text: "error -32601",
    });
    expect(events.at(-1)).toEqual({ type: "turn_end", status: "completed" });
    // The session still works.
    const next = await collect(session.runTurn({ context: "", text: "hello" }));
    expect(next.at(-1)).toEqual({ type: "turn_end", status: "completed" });
  });

  test("a crash mid-turn ends the turn as failed and reports the exit", async () => {
    const { ctx, exits } = setup();
    const session = await openSession(ctx);
    const events = await collect(session.runTurn({ context: "", text: "crash" }));
    expect(events.map((e) => e.type)).toEqual(["session", "tool_start", "tool_end", "turn_end"]);
    expect(events[2]).toEqual({ type: "tool_end", callId: "c2", status: "failed" });
    expect(events[3]).toEqual({
      type: "turn_end",
      status: "failed",
      error: {
        code: "engine_exited",
        message: "Codex exited with code 3. fatal: the fake engine crashed",
      },
    });
    expect(exits).toEqual([{ kind: "exited", code: 3, signal: null }]);
    // A turn after the crash fails at once.
    const after = await collect(session.runTurn({ context: "", text: "hello" }));
    expect(after).toEqual([
      {
        type: "turn_end",
        status: "failed",
        error: { code: "engine_exited", message: "Codex is not running." },
      },
    ]);
  });

  test("interrupt sends turn/interrupt and the turn ends as interrupted", async () => {
    const { ctx, readLog } = setup();
    const session = await openSession(ctx);
    const events = await collect(session.runTurn({ context: "", text: "hang" }), (e) => {
      if (e.type === "tool_start") void session.interrupt();
    });
    expect(events.at(-1)).toEqual({ type: "turn_end", status: "interrupted" });
    expect(readLog().find((m) => m.method === "turn/interrupt").params).toEqual({
      threadId: "thr-fake",
      turnId: "turn-1",
    });
  });

  test("dispose kills the whole process group and reports disposed", async () => {
    const { ctx, exits, readLog } = setup();
    const session = await openSession(ctx);
    const stream = session.runTurn({ context: "", text: "hang" });
    const iterator = stream[Symbol.asyncIterator]();
    await iterator.next(); // session
    await iterator.next(); // tool_start: the grandchild is running
    // The last process in the log is the bot's app-server.
    const pid = readLog()
      .filter((m) => m.env)
      .at(-1).pid as number;
    const grandchild = readLog().find((m) => m.grandchild)?.grandchild as number;
    expect(groupAlive(pid)).toBe(true);
    await session.dispose();
    expect(groupAlive(pid)).toBe(false);
    expect(() => process.kill(grandchild, 0)).toThrow();
    expect(exits).toEqual([{ kind: "disposed" }]);
    const rest: EngineEvent[] = [];
    for (let r = await iterator.next(); !r.done; r = await iterator.next()) rest.push(r.value);
    expect(rest.at(-1)).toMatchObject({ type: "turn_end", status: "interrupted" });
  });

  test("a second turn while one runs is refused", async () => {
    const { ctx } = setup();
    const session = await openSession(ctx);
    const first = session.runTurn({ context: "", text: "hang" });
    expect(() => session.runTurn({ context: "", text: "hello" })).toThrow("already running");
    await session.interrupt();
    await collect(first);
  });
});

describe("probe and models", () => {
  const target = (env: Record<string, string>) => ({
    preset: null,
    path: process.env.PATH ?? "",
    binaryPathOverride: process.execPath,
    env,
    timeoutMs: 5000,
  });

  test("probe keeps the sign-in state, the method, and the plan, and drops the email", async () => {
    const { ctx } = setup();
    const result = await createCodexAdapter({ command }).probe(
      target({ PATH: ctx.env.PATH as string, HOME: dir }),
    );
    expect(result).toMatchObject({
      label: "Codex",
      binaryPath: process.execPath,
      state: "connected",
      signInMethod: "ChatGPT plan",
      planLabel: "Plus",
      billing: "plan",
      error: null,
    });
    expect(JSON.stringify(result)).not.toContain("example.com");
    expect(JSON.stringify(result)).not.toContain("user-123");
  });

  test("probe without a binary reports not_installed", async () => {
    const result = await createCodexAdapter().probe({
      preset: null,
      path: "/nonexistent",
      binaryPathOverride: null,
      env: {},
      timeoutMs: 1000,
    });
    expect(result.state).toBe("not_installed");
    expect(result.binaryPath).toBeNull();
  });

  test("listModels maps model/list with its reasoning efforts", async () => {
    const connection = {
      binaryPath: process.execPath,
      binaryPathOverride: null,
      billing: "plan",
    } as Connection;
    const models = await createCodexAdapter({ command }).listModels(connection);
    expect(models).toEqual([
      {
        id: "gpt-fake-small",
        label: "Fake small",
        efforts: ["low", "high"],
        defaultEffort: "low",
        isDefault: false,
        tags: ["plan"],
        note: null,
        favorite: false,
        hidden: false,
      },
    ]);
  });

  test("signInCommand is codex login", () => {
    const connection = {
      binaryPath: "/opt/homebrew/bin/codex",
      binaryPathOverride: null,
    } as Connection;
    expect(createCodexAdapter().signInCommand(connection)).toEqual({
      argv: ["/opt/homebrew/bin/codex", "login"],
    });
  });
});

describe("the cache of the user's MCP server names", () => {
  const lists = (log: Json[]) => log.filter(isDiscovery).length;
  const lastStart = (log: ReturnType<typeof JSON.parse>[]) =>
    log.filter((m) => m.method === "thread/start").at(-1).params.config.mcp_servers;

  test("a second session within 10 minutes uses the cached names and lists nothing", async () => {
    const { ctx, readLog } = setup();
    let now = 1_000_000;
    const serverNames = new ServerNameCache(SERVER_NAMES_TTL_MS, () => now);
    await openSession(ctx, { command, serverNames });
    expect(lists(readLog())).toBe(1);
    expect(serverNames.get(command.join("\u0000"))).toEqual(["github", "codex_apps"]);
    now += SERVER_NAMES_TTL_MS - 1;
    await openSession(ctx, { command, serverNames });
    const log = readLog();
    expect(lists(log)).toBe(1);
    expect(log.filter((m) => m.method === "thread/start")).toHaveLength(2);
    expect(Object.keys(lastStart(log))).toEqual(["github", "kivobot"]);
  });

  test("after 10 minutes the names are listed again", async () => {
    const { ctx, readLog } = setup();
    let now = 1_000_000;
    const serverNames = new ServerNameCache(SERVER_NAMES_TTL_MS, () => now);
    await openSession(ctx, { command, serverNames });
    now += SERVER_NAMES_TTL_MS;
    await openSession(ctx, { command, serverNames });
    expect(lists(readLog())).toBe(2);
  });

  test("a server Codex no longer knows makes the session list the names again", async () => {
    const { ctx, readLog } = setup();
    const serverNames = new ServerNameCache();
    // The user removed gone_server since the list was made.
    serverNames.set(command.join("\u0000"), ["github", "gone_server"]);
    const session = await openSession(ctx, { command, serverNames });
    expect(session.engineSessionId()).toBe("thr-fake");
    const log = readLog();
    expect(lists(log)).toBe(1);
    expect(Object.keys(lastStart(log))).toEqual(["github", "kivobot"]);
    expect(serverNames.get(command.join("\u0000"))).toEqual(["github", "codex_apps"]);
  });

  test("a server added since the names were cached: that app-server is stopped, names listed again", async () => {
    const { ctx, readLog, processes } = setup();
    const serverNames = new ServerNameCache();
    serverNames.set(command.join("\u0000"), ["github"]);
    const session = await openSession(
      { ...ctx, env: { ...ctx.env, FAKE_ADDED_SERVER: "new_server" } },
      { command, serverNames },
    );
    expect(session.engineSessionId()).toBe("thr-fake");
    const [first, discovery, second] = processes();
    expect(first?.msgs.some((m) => m.method === "thread/start")).toBe(true);
    expect(groupAlive(first?.pid ?? 0)).toBe(false);
    expect(discovery?.msgs.some(isDiscovery)).toBe(true);
    expect(
      second?.msgs.find((m) => m.method === "thread/start").params.config.mcp_servers.new_server,
    ).toEqual({ enabled: false });
    expect(lists(readLog())).toBe(1);
    expect(serverNames.get(command.join("\u0000"))).toEqual(["github", "codex_apps", "new_server"]);
  });

  test("ServerNameCache keeps names for 10 minutes and returns copies", () => {
    let now = 0;
    const cache = new ServerNameCache(SERVER_NAMES_TTL_MS, () => now);
    const names = ["a"];
    cache.set("codex", names);
    names.push("b");
    expect(cache.get("codex")).toEqual(["a"]);
    now = SERVER_NAMES_TTL_MS - 1;
    expect(cache.get("codex")).toEqual(["a"]);
    now = SERVER_NAMES_TTL_MS;
    expect(cache.get("codex")).toBeUndefined();
    cache.set("codex", ["c"]);
    cache.delete("codex");
    expect(cache.get("codex")).toBeUndefined();
  });
});

describe("failing closed when a user server cannot be turned off", () => {
  test("a server thread/start refuses to turn off: no session, and the error names no server", async () => {
    const { ctx, exits, processes } = setup();
    const serverNames = new ServerNameCache();
    const error = await createCodexAdapter({ command, serverNames, requestTimeoutMs: 5000 })
      .openSession({ ...ctx, env: { ...ctx.env, FAKE_UNDISABLEABLE: "stuck_server" } })
      .then(
        () => null,
        (e: Error) => e,
      );
    expect(error?.message).toBe(SERVERS_NOT_OFF);
    expect(error?.message).not.toContain("stuck_server");
    expect(exits).toEqual([{ kind: "error", message: SERVERS_NOT_OFF }]);
    // The fresh list could not help, so nothing was retried and nothing is cached.
    const all = processes();
    expect(all).toHaveLength(2);
    for (const p of all) expect(groupAlive(p.pid)).toBe(false);
    expect(serverNames.get(command.join("\u0000"))).toBeUndefined();
  });

  test("a server that still runs in the thread: one fresh list, then no session", async () => {
    const { ctx, exits, readLog, processes } = setup();
    const serverNames = new ServerNameCache();
    serverNames.set(command.join("\u0000"), ["github"]);
    const error = await createCodexAdapter({ command, serverNames, requestTimeoutMs: 5000 })
      .openSession({ ...ctx, env: { ...ctx.env, FAKE_HIDDEN_SERVER: "project_server" } })
      .then(
        () => null,
        (e: Error) => e,
      );
    expect(error?.message).toBe(SERVERS_NOT_OFF);
    expect(error?.message).not.toContain("project_server");
    expect(exits).toHaveLength(1);
    // A bot app-server with the cached names, the discovery, and a bot app-server with the
    // fresh names. Each was stopped.
    const all = processes();
    expect(all).toHaveLength(3);
    for (const p of all) expect(groupAlive(p.pid)).toBe(false);
    expect(readLog().filter(isDiscovery)).toHaveLength(1);
    expect(serverNames.get(command.join("\u0000"))).toBeUndefined();
  });
});
