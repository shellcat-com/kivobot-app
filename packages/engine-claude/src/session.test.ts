// Fake-process tests: the real Agent SDK drives fake-claude.ts in place of Claude Code.

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PermissionMode } from "@kivobot/contracts";
import type { EngineEvent, ExitReason, SessionContext } from "@kivobot/engine-kit";
import { groupAlive } from "@kivobot/engine-kit/process";
import { removeEmptyWritesFolder, workFolderState } from "./leftovers";
import { type ClaudeSession, openClaudeSession } from "./session";
import { type FakeBinary, makeFakeBinary } from "./testing/fake-binary";

let fake: FakeBinary | null = null;
let open: ClaudeSession | null = null;

afterEach(async () => {
  await open?.dispose();
  open = null;
  fake?.remove();
  fake = null;
});

interface Started {
  session: ClaudeSession;
  fake: FakeBinary;
  exits: ExitReason[];
  /** What onMessage saw. */
  messages: Array<{ dir: "in" | "out"; msg: unknown }>;
  /** For each reported exit: was the fake's grandchild still alive at that moment? */
  grandchildAliveAtExit: boolean[];
}

async function start(
  scenario: string,
  extra: { env?: Record<string, string>; mode?: PermissionMode } = {},
): Promise<Started> {
  fake = makeFakeBinary();
  const exits: ExitReason[] = [];
  const messages: Started["messages"] = [];
  const grandchildAliveAtExit: boolean[] = [];
  const binary = fake;
  const ctx: SessionContext = {
    botId: "01KBOT00000000000000000001",
    cwd: fake.dir,
    resumeId: null,
    binaryPath: fake.path,
    model: null,
    effort: null,
    mode: extra.mode ?? "ask",
    instructions: "You are a test bot.",
    loadProjectInstructions: false,
    mcp: { url: "http://127.0.0.1:47140/mcp", token: "session-token", bridgeCommand: [] },
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: process.env.HOME ?? "/tmp",
      FAKE_CLAUDE_OUT: fake.out,
      FAKE_CLAUDE_SCENARIO: scenario,
      ...extra.env,
    },
    onExit: (reason) => {
      exits.push(reason);
      const pid = binary.records().find((r) => "grandchild" in r)?.grandchild;
      if (typeof pid === "number") grandchildAliveAtExit.push(alive(pid));
    },
  };
  open = await openClaudeSession({
    ctx,
    binaryPath: fake.path,
    version: "2.1.328",
    startTimeoutMs: 15_000,
    onMessage: (dir, msg) => messages.push({ dir, msg }),
  });
  return { session: open, fake, exits, messages, grandchildAliveAtExit };
}

type Handler = (event: EngineEvent, session: ClaudeSession) => void | Promise<void>;

async function collect(session: ClaudeSession, onEvent?: Handler): Promise<EngineEvent[]> {
  const events: EngineEvent[] = [];
  for await (const event of session.runTurn({
    context: "<kivobot-context>t</kivobot-context>",
    text: "hi",
  })) {
    events.push(event);
    await onEvent?.(event, session);
  }
  return events;
}

async function waitFor(check: () => boolean, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await Bun.sleep(20);
  }
  return check();
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("a turn on a fake Claude Code", () => {
  test("streams text, reports usage, and ends completed", async () => {
    const { session } = await start("reply");
    const events = await collect(session);
    expect(events).toEqual([
      {
        type: "session",
        engineSessionId: "00000000-0000-4000-8000-000000000001",
        model: "claude-haiku-5-5",
      },
      { type: "text_delta", text: "hello from the fake" },
      { type: "text_done", text: "hello from the fake" },
      { type: "usage", inputTokens: 3, outputTokens: 2, costUsd: 0.001 },
      { type: "turn_end", status: "completed" },
    ]);
    expect(session.engineSessionId()).toBe("00000000-0000-4000-8000-000000000001");
  });

  test("the context block and the text go in as two parts of one user message", async () => {
    const { session, fake } = await start("reply");
    await collect(session);
    const user = fake.records().find((r) => "user" in r)?.user;
    expect(user).toEqual({
      role: "user",
      content: [
        { type: "text", text: "<kivobot-context>t</kivobot-context>" },
        { type: "text", text: "hi" },
      ],
    });
  });

  test("ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN are absent from the child environment", async () => {
    const { session, fake } = await start("reply", {
      env: { ANTHROPIC_API_KEY: "sk-test", ANTHROPIC_AUTH_TOKEN: "tok", KEEP_ME: "1" },
    });
    await collect(session);
    const names = fake.records().find((r) => "envNames" in r)?.envNames as string[];
    expect(names).toContain("KEEP_ME");
    expect(names).toContain("ENABLE_CLAUDEAI_MCP_SERVERS");
    expect(names).not.toContain("ANTHROPIC_API_KEY");
    expect(names).not.toContain("ANTHROPIC_AUTH_TOKEN");
  });

  test("Claude Code runs as the leader of its own process group", async () => {
    const { session, fake } = await start("reply");
    await collect(session);
    const pgid = fake.records().find((r) => "pgid" in r)?.pgid;
    expect(session.pgid()).not.toBeNull();
    expect(pgid).toBe(session.pgid() ?? -1);
    const out = Bun.spawnSync(["ps", "-o", "pgid=", "-p", String(pgid)])
      .stdout.toString()
      .trim();
    expect(out).toBe(String(pgid));
  });

  test("the command line asks for the options of Ask first and the kivobot server", async () => {
    const { session, fake } = await start("reply");
    await collect(session);
    const argv = fake.records().find((r) => "argv" in r)?.argv as string[];
    const text = argv.join(" ");
    expect(text).toContain("--permission-prompt-tool=stdio");
    expect(text).toContain("--allowedTools=mcp__kivobot__*");
    expect(text).toContain("--strict-mcp-config");
    expect(argv).toContain(
      "--tools=Read,Write,Edit,MultiEdit,Glob,Grep,Bash,BashOutput,KillShell,KillBash,TaskStop,WebFetch,WebSearch,TodoWrite,Task,Agent,NotebookEdit,AskUserQuestion,ToolSearch",
    );
    expect(text).toContain('"timeout":330000');
    expect(text).toContain("disableClaudeAiConnectors");
    expect(text).not.toContain("bypassPermissions");
    expect(text).not.toContain("dangerously");
  });
});

describe("cards", () => {
  test("allow_always passes back the SDK's suggested rule, kept for the session", async () => {
    const { session, fake } = await start("approval");
    const events = await collect(session, async (e, s) => {
      if (e.type === "approval_request") await s.respondApproval(e.requestId, "allow_always");
    });
    expect(events.find((e) => e.type === "approval_request")).toEqual({
      type: "approval_request",
      requestId: "toolu_fake_1",
      callId: "toolu_fake_1",
      toolKind: "shell",
      title: "Run echo hi",
      detail: "echo hi",
      canAlwaysAllow: true,
    });
    expect(events.find((e) => e.type === "tool_end")).toMatchObject({ status: "completed" });
    const permission = fake.records().find((r) => "permission" in r)?.permission;
    expect(permission).toMatchObject({
      behavior: "allow",
      updatedInput: { command: "echo hi" },
      updatedPermissions: [
        {
          type: "addRules",
          rules: [{ toolName: "Bash", ruleContent: "echo hi" }],
          behavior: "allow",
          destination: "session",
        },
      ],
    });
  });

  test("allow once sends no rule", async () => {
    const { session, fake } = await start("approval");
    await collect(session, async (e, s) => {
      if (e.type === "approval_request") await s.respondApproval(e.requestId, "allow");
    });
    const permission = fake.records().find((r) => "permission" in r)?.permission as object;
    expect(permission).toMatchObject({ behavior: "allow" });
    expect(permission).not.toHaveProperty("updatedPermissions");
  });

  test("deny refuses the call and its tool row ends as denied", async () => {
    const { session, fake } = await start("approval");
    const events = await collect(session, async (e, s) => {
      if (e.type === "approval_request") await s.respondApproval(e.requestId, "deny", "Not now");
    });
    expect(events.find((e) => e.type === "tool_end")).toMatchObject({ status: "denied" });
    expect(fake.records().find((r) => "permission" in r)?.permission).toMatchObject({
      behavior: "deny",
      message: "Not now",
    });
  });

  test("AskUserQuestion becomes a question card and the answer goes back by question text", async () => {
    const { session, fake } = await start("question");
    const events = await collect(session, async (e, s) => {
      if (e.type === "question_request") await s.answerQuestion(e.requestId, { q1: ["Blue"] });
    });
    expect(events.find((e) => e.type === "question_request")).toEqual({
      type: "question_request",
      requestId: "toolu_fake_q",
      questions: [{ id: "q1", text: "Which colour?", options: ["Red", "Blue"], multi: false }],
    });
    expect(events.some((e) => e.type === "tool_start")).toBe(false);
    expect(fake.records().find((r) => "permission" in r)?.permission).toMatchObject({
      behavior: "allow",
      updatedInput: { answers: { "Which colour?": "Blue" } },
    });
  });

  test("interrupt while a card is open ends the turn as interrupted", async () => {
    const { session, fake } = await start("approval");
    const events = await collect(session, async (e, s) => {
      if (e.type === "approval_request") await s.interrupt();
    });
    expect(events.at(-1)).toEqual({ type: "turn_end", status: "interrupted" });
    expect(fake.records().some((r) => r.control === "interrupt")).toBe(true);
  });
});

describe("crashes, hangs, and dispose", () => {
  test("a crash mid-turn fails the turn and reports the exit", async () => {
    const { session, exits, fake, grandchildAliveAtExit } = await start("crash");
    const events = await collect(session);
    expect(events.map((e) => e.type)).toEqual(["session", "text_delta", "text_done", "turn_end"]);
    expect(events.at(-1)).toEqual({
      type: "turn_end",
      status: "failed",
      error: { code: "engine_exited", message: "Claude Code stopped during the turn." },
    });
    expect(await waitFor(() => exits.length > 0)).toBe(true);
    expect(exits).toEqual([{ kind: "exited", code: 3, signal: null }]);
    // The child Claude Code started was killed with its group before the exit was reported.
    const grandchild = fake.records().find((r) => "grandchild" in r)?.grandchild as number;
    expect(typeof grandchild).toBe("number");
    expect(grandchildAliveAtExit).toEqual([false]);
    expect(alive(grandchild)).toBe(false);
    // The session is gone: the next turn fails at once.
    const next = await collect(session);
    expect(next).toEqual([
      {
        type: "turn_end",
        status: "failed",
        error: { code: "engine_exited", message: "Claude Code is no longer running." },
      },
    ]);
  });

  test("a hang, then dispose: the turn ends, the whole group is killed, onExit says disposed", async () => {
    const { session, fake, exits } = await start("hang", { env: { FAKE_CLAUDE_IGNORE_EOF: "1" } });
    const pgid = session.pgid() ?? -1;
    const events: EngineEvent[] = [];
    const turn = (async () => {
      for await (const e of session.runTurn({ context: "", text: "hang" })) events.push(e);
    })();
    expect(await waitFor(() => events.some((e) => e.type === "text_delta"))).toBe(true);
    const grandchild = fake.records().find((r) => "grandchild" in r)?.grandchild as number;
    expect(alive(grandchild)).toBe(true);
    await session.dispose();
    await turn;
    expect(events.at(-1)).toEqual({ type: "turn_end", status: "interrupted" });
    expect(groupAlive(pgid)).toBe(false);
    expect(alive(grandchild)).toBe(false);
    expect(exits).toEqual([{ kind: "disposed" }]);
    // dispose can be called again.
    await session.dispose();
    expect(exits).toHaveLength(1);
  }, 20_000);

  test("the empty .claude/.cc-writes folder Claude Code leaves behind is removed at the end", async () => {
    const { session, fake } = await start("reply");
    await collect(session);
    // What Claude Code 2.1.328 leaves in its working folder.
    mkdirSync(join(fake.dir, ".claude", ".cc-writes"), { recursive: true });
    await session.dispose();
    expect(existsSync(join(fake.dir, ".claude"))).toBe(false);
  });

  test("a .claude folder that was there before, or that holds a file, stays", async () => {
    fake = makeFakeBinary();
    const dir = fake.dir;
    const before = { hadClaudeDir: false };
    mkdirSync(join(dir, ".claude", ".cc-writes"), { recursive: true });
    writeFileSync(join(dir, ".claude", "settings.json"), "{}");
    removeEmptyWritesFolder(dir, before);
    expect(existsSync(join(dir, ".claude", ".cc-writes"))).toBe(false);
    expect(existsSync(join(dir, ".claude", "settings.json"))).toBe(true);

    // A write still staged keeps its folder.
    mkdirSync(join(dir, ".claude", ".cc-writes"));
    writeFileSync(join(dir, ".claude", ".cc-writes", "a.tmp"), "x");
    removeEmptyWritesFolder(dir, before);
    expect(existsSync(join(dir, ".claude", ".cc-writes", "a.tmp"))).toBe(true);

    // The user's own empty .claude folder is not this session's to remove.
    rmSync(join(dir, ".claude"), { recursive: true });
    mkdirSync(join(dir, ".claude", ".cc-writes"), { recursive: true });
    removeEmptyWritesFolder(dir, workFolderState(dir));
    expect(existsSync(join(dir, ".claude"))).toBe(true);
    expect(existsSync(join(dir, ".claude", ".cc-writes"))).toBe(false);
  });

  test("an init that lists a server other than kivobot fails the turn and closes the session", async () => {
    const { session, exits } = await start("foreign");
    const pgid = session.pgid() ?? -1;
    const events = await collect(session);
    expect(events).toEqual([
      {
        type: "turn_end",
        status: "failed",
        error: {
          code: "foreign_mcp",
          message:
            "Claude Code loaded MCP servers other than KivoBot's, so the session was stopped.",
        },
      },
    ]);
    expect(await waitFor(() => exits.length > 0)).toBe(true);
    expect(exits[0]?.kind).toBe("error");
    expect(await waitFor(() => !groupAlive(pgid))).toBe(true);
  });

  test("onMessage sees the init without the connector server, its tools, or the MCP token", async () => {
    const { session, messages, fake } = await start("foreign");
    await collect(session);
    // The fake really sent them: its command line holds the token.
    const argv = ((fake.records().find((r) => "argv" in r)?.argv ?? []) as string[]).join(" ");
    expect(argv).toContain("session-token");
    const init = messages.find((m) => (m.msg as { subtype?: string }).subtype === "init")?.msg as {
      mcp_servers: Array<{ name: string }>;
      tools: string[];
    };
    expect(init).toBeDefined();
    expect(init.mcp_servers.map((s) => s.name)).toEqual(["kivobot"]);
    expect(init.tools).toEqual(["Bash", "Read", "mcp__kivobot__echo"]);
    const text = JSON.stringify(messages);
    for (const word of ["session-token", "claudeai", "claude_ai", "claude.ai Example"]) {
      expect(text).not.toContain(word);
    }
  });
});
