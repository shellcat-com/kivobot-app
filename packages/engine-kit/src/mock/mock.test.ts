import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { EngineEvent, EngineSession, ExitReason, SessionContext } from "../types";
import { createMockAdapter } from "./adapter";
import { MOCK_A, MOCK_C, mockConnection } from "./connections";
import { McpClient } from "./mcp-client";
import { parseMockCommand } from "./parse";
import { scenarios } from "./scenarios";
import { longText } from "./scenarios/long";

function context(
  overrides: Partial<SessionContext> = {},
): SessionContext & { exits: ExitReason[] } {
  const exits: ExitReason[] = [];
  return {
    botId: "bot1",
    cwd: "/tmp/kivo",
    resumeId: null,
    binaryPath: null,
    model: null,
    effort: null,
    mode: "ask",
    instructions: "",
    loadProjectInstructions: false,
    mcp: { url: "http://127.0.0.1:1/mcp", token: "t", bridgeCommand: [] },
    env: {},
    onExit: (reason) => exits.push(reason),
    exits,
    ...overrides,
  };
}

async function open(ctx = context(), delayScale = 0) {
  const session = await createMockAdapter(MOCK_A, { delayScale }).openSession(ctx);
  return { session, ctx };
}

async function play(
  session: EngineSession,
  text: string,
  onEvent: (event: EngineEvent) => void | Promise<void> = () => {},
): Promise<EngineEvent[]> {
  const events: EngineEvent[] = [];
  for await (const event of session.runTurn({ context: "", text })) {
    events.push(event);
    await onEvent(event);
  }
  return events;
}

const types = (events: EngineEvent[]) => events.map((e) => e.type);
const textOf = (events: EngineEvent[]) =>
  events.filter((e) => e.type === "text_done").map((e) => (e as { text: string }).text);

describe("parseMockCommand", () => {
  test("finds the scenario and its words anywhere in the message", () => {
    expect(parseMockCommand("/mock tools")).toEqual({ name: "tools", args: [] });
    expect(parseMockCommand("please /mock helpers question user")).toEqual({
      name: "helpers",
      args: ["question", "user"],
    });
    expect(parseMockCommand("/mock")).toEqual({ name: "help", args: [] });
    expect(parseMockCommand("no command here")).toBeNull();
    expect(parseMockCommand("a/mock tools")).toBeNull();
  });
});

describe("the scenario list", () => {
  test("holds every scenario named in master plan 6.4, and a later task may add more", () => {
    const names = scenarios.map((s) => s.name);
    for (const name of [
      "hello",
      "tools",
      "approval",
      "question",
      "long",
      "crash",
      "rate_limit",
      "peer",
      "plan",
    ]) {
      expect(names).toContain(name);
    }
  });

  test("names are unique", () => {
    const names = scenarios.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("mock adapter", () => {
  test("Mock A is ready with two models, Mock C is not installed", async () => {
    const a = createMockAdapter(MOCK_A);
    expect(
      (await a.probe({ preset: null, path: "", binaryPathOverride: null, env: {}, timeoutMs: 1 }))
        .state,
    ).toBe("connected");
    expect(await a.listModels(mockConnection(MOCK_A, "2026-11-23T09:00:00.000Z"))).toHaveLength(2);
    const c = createMockAdapter(MOCK_C);
    expect(
      (await c.probe({ preset: null, path: "", binaryPathOverride: null, env: {}, timeoutMs: 1 }))
        .state,
    ).toBe("not_installed");
    expect(c.openSession(context())).rejects.toThrow("not installed");
    expect(mockConnection(MOCK_C, "2026-11-23T09:00:00.000Z").state).toBe("not_installed");
  });

  test("the first turn reports the session id and a resumed session keeps it", async () => {
    const { session } = await open();
    expect(session.engineSessionId()).toBeNull();
    const events = await play(session, "hi");
    const id = (events[0] as { engineSessionId: string }).engineSessionId;
    expect(events[0]?.type).toBe("session");
    expect(session.engineSessionId()).toBe(id);
    expect(types(await play(session, "again"))).not.toContain("session");

    const resumed = await open(context({ resumeId: id }));
    const again = await play(resumed.session, "hi");
    expect(again[0]).toEqual({ type: "session", engineSessionId: id });
  });
});

describe("scenarios", () => {
  test("hello streams text and ends with one turn_end", async () => {
    const { session } = await open();
    const events = await play(session, "/mock hello");
    expect(events.filter((e) => e.type === "text_delta").length).toBeGreaterThan(3);
    expect(events.at(-1)).toEqual({ type: "turn_end", status: "completed" });
    expect(events.filter((e) => e.type === "turn_end")).toHaveLength(1);
    const deltas = events
      .filter((e) => e.type === "text_delta")
      .map((e) => (e as { text: string }).text)
      .join("");
    expect(textOf(events)).toEqual([deltas]);
  });

  test("a message without /mock plays hello", async () => {
    const { session } = await open();
    const events = await play(session, "what can you do");
    expect(textOf(events)[0]).toContain('You wrote: "what can you do"');
  });

  test("tools runs five tools, each started and ended", async () => {
    const { session } = await open();
    const events = await play(session, "/mock tools");
    const starts = events.filter((e) => e.type === "tool_start");
    const ends = events.filter((e) => e.type === "tool_end");
    expect(starts.map((e) => (e as { toolKind: string }).toolKind)).toEqual([
      "file_read",
      "search",
      "shell",
      "file_edit",
      "shell",
    ]);
    expect(ends).toHaveLength(5);
    expect(events.some((e) => e.type === "tool_output")).toBe(true);
    expect(ends.some((e) => (e as { diff?: string }).diff?.includes("+++ b/src/app.ts"))).toBe(
      true,
    );
  });

  for (const decision of ["allow", "deny"] as const) {
    test(`approval waits for the answer, then follows ${decision}`, async () => {
      const { session } = await open();
      const events = await play(session, "/mock approval", async (event) => {
        if (event.type === "approval_request") {
          expect(event.detail).toBe("rm -rf build");
          expect(event.callId).not.toBeNull();
          await session.respondApproval(event.requestId, decision);
        }
      });
      const end = events.find((e) => e.type === "tool_end") as { status: string };
      expect(end.status).toBe(decision === "allow" ? "completed" : "denied");
      expect(events.at(-1)?.type).toBe("turn_end");
    });
  }

  test("question waits for the answers and uses them", async () => {
    const { session } = await open();
    const events = await play(session, "/mock question", async (event) => {
      if (event.type === "question_request") {
        expect(event.questions).toHaveLength(2);
        await session.answerQuestion(event.requestId, {
          color: ["Teal"],
          sizes: ["Small", "Large"],
        });
      }
    });
    expect(textOf(events).at(-1)).toBe("Got it: a teal button in small, large.");
  });

  test("long streams the whole long text, with reasoning first", async () => {
    const { session } = await open();
    const events = await play(session, "/mock long");
    expect(events[1]?.type).toBe("reasoning_delta");
    expect(textOf(events)).toEqual([longText()]);
    expect(longText().split(/\s+/).length).toBeGreaterThan(900);
  });

  test("crash ends the turn as failed and reports the exit", async () => {
    const { session, ctx } = await open();
    const events = await play(session, "/mock crash");
    expect(events.at(-1)).toMatchObject({
      type: "turn_end",
      status: "failed",
      error: { code: "engine_exited" },
    });
    expect(ctx.exits).toEqual([{ kind: "exited", code: 1, signal: null }]);
    expect(() => session.runTurn({ context: "", text: "hi" })).toThrow("ended");
  });

  test("rate_limit reports the limit and fails the turn", async () => {
    const { session } = await open();
    const events = await play(session, "/mock rate_limit");
    expect(events.some((e) => e.type === "rate_limit")).toBe(true);
    expect(events.at(-1)).toMatchObject({ status: "failed", error: { code: "rate_limited" } });
  });

  test("limits reports the windows it is given, then replies", async () => {
    const { session } = await open();
    const events = await play(session, "/mock limits 85 30");
    const report = events.find((e) => e.type === "limits");
    expect(report).toMatchObject({
      limits: {
        state: "close",
        windows: [
          { windowMinutes: 300, usedPercent: 85 },
          { windowMinutes: 10080, usedPercent: 30 },
        ],
      },
    });
    expect(events.at(-1)).toMatchObject({ type: "turn_end", status: "completed" });
    const state = (await play(session, "/mock limits state reached")).find(
      (e) => e.type === "limits",
    );
    expect(state).toMatchObject({ limits: { state: "reached", windows: [] } });
  });

  test("plan sends the plan as it changes", async () => {
    const { session } = await open();
    const plans = (await play(session, "/mock plan")).filter((e) => e.type === "plan");
    expect(plans).toHaveLength(4);
    expect(plans.at(-1)).toMatchObject({
      steps: [{ status: "done" }, { status: "done" }, { status: "done" }],
    });
  });

  test("an unknown name lists the scenarios", async () => {
    const { session } = await open();
    const text = textOf(await play(session, "/mock nope"))[0] ?? "";
    expect(text).toContain('There is no mock scenario named "nope"');
    expect(text).toContain("`tools`");
  });

  test("interrupt stops a long reply with turn_end interrupted", async () => {
    const { session } = await open(context(), 1);
    let deltas = 0;
    const events = await play(session, "/mock long", async (event) => {
      if (event.type === "text_delta" && ++deltas === 3) await session.interrupt();
    });
    expect(events.at(-1)).toEqual({ type: "turn_end", status: "interrupted" });
    expect(events.some((e) => e.type === "text_done")).toBe(false);
  });

  test("interrupt while waiting on a card ends the turn", async () => {
    const { session } = await open();
    const events = await play(session, "/mock approval", async (event) => {
      if (event.type === "approval_request") await session.interrupt();
    });
    expect(events.at(-1)).toEqual({ type: "turn_end", status: "interrupted" });
  });

  test("dispose reports a planned exit", async () => {
    const { session, ctx } = await open();
    await session.dispose();
    expect(ctx.exits).toEqual([{ kind: "disposed" }]);
  });
});

// A tiny MCP server: JSON for initialize, an event stream for tools/call.
describe("MCP client and the peer scenario", () => {
  let server: ReturnType<typeof Bun.serve>;
  const seen: Array<{ method: string; auth: string | null; session: string | null }> = [];

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        if (req.method === "DELETE") return new Response(null, { status: 204 });
        const body = (await req.json()) as {
          id?: number;
          method: string;
          params?: { name?: string; arguments?: Record<string, unknown> };
        };
        seen.push({
          method: body.method,
          auth: req.headers.get("authorization"),
          session: req.headers.get("mcp-session-id"),
        });
        if (req.headers.get("authorization") !== "Bearer good")
          return new Response("no", { status: 401 });
        if (body.method === "initialize") {
          return Response.json(
            {
              jsonrpc: "2.0",
              id: body.id,
              result: {
                protocolVersion: "2025-06-18",
                capabilities: {},
                serverInfo: { name: "fake", version: "1" },
              },
            },
            { headers: { "mcp-session-id": "s-1" } },
          );
        }
        if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
        if (body.method === "tools/call") {
          const args = body.params?.arguments ?? {};
          const text =
            body.params?.name === "team_list"
              ? JSON.stringify([{ name: "Researcher", job: "Looks things up" }])
              : `I am ${String(args.bot)}. You asked: ${String(args.message)}`;
          const stream = [
            `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: {} })}\n\n`,
            `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text }] } })}\n\n`,
          ].join("");
          return new Response(stream, { headers: { "content-type": "text/event-stream" } });
        }
        return Response.json({
          jsonrpc: "2.0",
          id: body.id,
          error: { code: -32601, message: "unknown" },
        });
      },
    });
  });

  afterAll(() => server.stop(true));

  const url = () => `http://127.0.0.1:${server.port}/mcp`;

  test("initializes, sends the bearer token and the session id, and reads an event stream", async () => {
    seen.length = 0;
    const client = new McpClient(url(), "good");
    const result = await client.callTool("team_ask", { bot: "Scout", message: "hi" });
    expect(result.content[0]?.text).toBe("I am Scout. You asked: hi");
    expect(seen.map((s) => s.method)).toEqual([
      "initialize",
      "notifications/initialized",
      "tools/call",
    ]);
    expect(seen.every((s) => s.auth === "Bearer good")).toBe(true);
    expect(seen[2]?.session).toBe("s-1");
    await client.close();
  });

  test("a refused token is an error", async () => {
    const client = new McpClient(url(), "bad");
    expect(client.callTool("team_list", {})).rejects.toThrow("HTTP 401");
  });

  test("peer asks the first teammate and shows the reply", async () => {
    const { session } = await open(
      context({ mcp: { url: url(), token: "good", bridgeCommand: [] } }),
    );
    const events = await play(session, "/mock peer");
    const ends = events.filter((e) => e.type === "tool_end");
    expect(ends.map((e) => (e as { status: string }).status)).toEqual(["completed", "completed"]);
    expect(textOf(events).at(-1)).toBe(
      "Researcher says: I am Researcher. You asked: What are you working on?",
    );
  });

  test("peer reports a failure when the tools cannot be reached", async () => {
    const { session } = await open(
      context({ mcp: { url: url(), token: "bad", bridgeCommand: [] } }),
    );
    const events = await play(session, "/mock peer Scout status?");
    expect(events.find((e) => e.type === "tool_end")).toMatchObject({ status: "failed" });
    expect(textOf(events).at(-1)).toContain("I could not reach the team tools");
  });
});

describe("attachments (T37)", () => {
  const attachments = [
    {
      id: "01KATTACH00000000000000001",
      name: "screen.png",
      kind: "image" as const,
      mime: "image/png",
      bytes: 48_213,
      path: "/data/attachments/b/1.png",
    },
    {
      id: "01KATTACH00000000000000002",
      name: "notes.pdf",
      kind: "file" as const,
      mime: "application/pdf",
      bytes: 900,
      path: "/data/attachments/b/2.pdf",
    },
  ];

  async function turn(text: string) {
    const { session } = await open();
    const events: EngineEvent[] = [];
    for await (const event of session.runTurn({ context: "", text, attachments }))
      events.push(event);
    return events;
  }

  test("hello echoes what it got", async () => {
    const events = await turn("look");
    expect(textOf(events)[0]).toContain(
      'You wrote: "look". You sent 2 attachments: screen.png (image, 47 KB), notes.pdf (file, 900 B).',
    );
  });

  test("noimages acts as a model that cannot see images", async () => {
    const events = await turn("/mock noimages");
    expect(events).toContainEqual({
      type: "images_not_seen",
      text: "This model can't see images, so I sent the file path only.",
    });
    expect(textOf(events)[0]).toBe(
      "I got 2 attachments: screen.png (image, 47 KB), notes.pdf (file, 900 B).",
    );
  });
});
