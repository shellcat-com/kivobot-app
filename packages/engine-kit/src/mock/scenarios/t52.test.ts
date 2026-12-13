import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { EngineEvent, EngineSession, SessionContext } from "../../types";
import { createMockAdapter } from "../adapter";
import { MOCK_A } from "../connections";

// The T52 scenarios: sources, progress, choices, and chart.

interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

const calls: ToolCall[] = [];
/** When false, ask_user refuses option objects, as before T52. */
let objectsAccepted = true;

let server: ReturnType<typeof Bun.serve>;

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
      const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: body.id, result });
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
        const name = body.params?.name ?? "";
        const args = body.params?.arguments ?? {};
        calls.push({ name, args });
        if (name === "ask_user") {
          const questions = args.questions as Array<{ options: unknown[] }>;
          const objects = questions.some((q) => q.options.some((o) => typeof o !== "string"));
          if (objects && !objectsAccepted) {
            return reply({
              content: [{ type: "text", text: "Invalid input: options: expected string" }],
              isError: true,
            });
          }
          return reply({ content: [{ type: "text", text: "The user picked: Full plan" }] });
        }
        return reply({ content: [{ type: "text", text: "Progress saved." }] });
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

beforeEach(() => {
  calls.length = 0;
  objectsAccepted = true;
});

function context(): SessionContext {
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
    mcp: { url: `http://127.0.0.1:${server.port}/mcp`, token: "t", bridgeCommand: [] },
    env: {},
    onExit: () => {},
  };
}

async function play(text: string): Promise<EngineEvent[]> {
  const session: EngineSession = await createMockAdapter(MOCK_A, { delayScale: 0 }).openSession(
    context(),
  );
  const events: EngineEvent[] = [];
  for await (const event of session.runTurn({ context: "", text })) events.push(event);
  await session.dispose();
  return events;
}

const replyOf = (events: EngineEvent[]) =>
  events
    .filter((e) => e.type === "text_done")
    .map((e) => (e as { text: string }).text)
    .join("\n");

describe("/mock progress", () => {
  test("calls progress_update four times with the step and total, then replies", async () => {
    const events = await play("/mock progress");
    const updates = calls.filter((c) => c.name === "progress_update").map((c) => c.args);
    expect(updates).toEqual([
      { text: "Reading the sales file", step: 1, total: 4 },
      { text: "Adding up each region", step: 2, total: 4 },
      { text: "Comparing with last month", step: 3, total: 4 },
      { text: "Writing the summary", step: 4, total: 4 },
    ]);
    expect(replyOf(events)).toContain("Sales are up 4 percent");
    expect(events.at(-1)).toEqual({ type: "turn_end", status: "completed" });
  });

  test("nocount sends text alone", async () => {
    await play("/mock progress nocount");
    const updates = calls.filter((c) => c.name === "progress_update").map((c) => c.args);
    expect(updates).toEqual([
      { text: "Reading the sales file" },
      { text: "Adding up each region" },
    ]);
  });
});

describe("/mock choices", () => {
  test("asks with option objects, one recommended", async () => {
    const events = await play("/mock choices");
    const asks = calls.filter((c) => c.name === "ask_user");
    expect(asks).toHaveLength(1);
    const questions = (asks[0]?.args.questions ?? []) as Array<{ options: unknown[] }>;
    const options = questions[0]?.options;
    expect(options).toEqual([
      { label: "Quick list", detail: "Five lines you can act on today" },
      { label: "Full plan", detail: "Goals, steps, owners, and dates", recommended: true },
      { label: "Just the dates" },
    ]);
    expect(replyOf(events)).toBe("Thanks. The user picked: Full plan");
  });

  test("asks again with plain labels when ask_user takes only strings", async () => {
    objectsAccepted = false;
    const events = await play("/mock choices several");
    const asks = calls.filter((c) => c.name === "ask_user");
    expect(asks).toHaveLength(2);
    const plain = asks[1]?.args.questions as Array<{ options: unknown[]; multi?: boolean }>;
    expect(plain[0]?.options).toEqual(["Quick list", "Full plan", "Just the dates"]);
    expect(plain[1]?.multi).toBe(true);
    expect(replyOf(events)).toBe("Thanks. The user picked: Full plan");
  });
});

describe("/mock sources", () => {
  test("web tool calls in each engine's shape, then a reply with links", async () => {
    const events = await play("/mock sources");
    const starts = events.filter((e) => e.type === "tool_start") as Array<
      Extract<EngineEvent, { type: "tool_start" }>
    >;
    expect(starts.map((s) => s.toolKind)).toEqual(["web_search", "web_fetch", "mcp", "mcp"]);
    expect(starts.map((s) => s.title)).toContain("KivoBot: web_search");
    expect(replyOf(events)).toContain("https://maps.example.org/rain");
    expect(calls).toEqual([]);
  });

  test("none has no web tools and no links", async () => {
    const events = await play("/mock sources none");
    expect(events.some((e) => e.type === "tool_start")).toBe(false);
    expect(replyOf(events)).not.toContain("http");
  });
});

describe("/mock chart", () => {
  const blocks = (text: string) =>
    [...text.matchAll(/```chart\n([\s\S]*?)\n```/g)].map((m) => JSON.parse(m[1] as string));

  test("a bar chart and a line chart", async () => {
    const charts = blocks(replyOf(await play("/mock chart")));
    expect(charts.map((c) => c.type)).toEqual(["bar", "line"]);
    for (const c of charts) {
      for (const s of c.series) expect(s.values).toHaveLength(c.x.length);
    }
  });

  test("invalid: values that do not match the labels", async () => {
    const [bad] = blocks(replyOf(await play("/mock chart invalid")));
    expect(bad.series[0].values.length).not.toBe(bad.x.length);
  });

  test("many: 60 labels; single: one value; csv: a csv block", async () => {
    expect(blocks(replyOf(await play("/mock chart many")))[0].x).toHaveLength(60);
    expect(blocks(replyOf(await play("/mock chart single")))[0].x).toEqual(["Today"]);
    expect(replyOf(await play("/mock chart csv"))).toContain("```csv\nRegion,");
  });
});
