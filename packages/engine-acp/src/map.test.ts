import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { EngineEvent } from "@kivobot/engine-kit";
import { loadTranscript, replay } from "@kivobot/engine-kit/replay";
import { AcpEventMapper, diffOf, toolKind, unifiedDiff } from "./map";

const DIR = join(import.meta.dir, "../../../tests/fixtures/transcripts/opencode");
const CWD = "/Users/dev/kivobot/.kivobot-dev/t02/opencode-cwd";

function play(file: string): EngineEvent[] {
  const mapper = new AcpEventMapper();
  return replay(
    join(DIR, file),
    { map: (msg, line) => mapper.map(msg, line.dir) },
    {
      dirs: ["in", "out"],
    },
  );
}

/** Joins runs of deltas so the expected lists stay short. */
function squash(events: EngineEvent[]): EngineEvent[] {
  const out: EngineEvent[] = [];
  for (const event of events) {
    const last = out[out.length - 1];
    if (
      last &&
      (event.type === "text_delta" || event.type === "reasoning_delta") &&
      last.type === event.type
    ) {
      last.text += event.text;
    } else {
      out.push({ ...event });
    }
  }
  return out;
}

describe("OpenCode transcripts", () => {
  test("plain-reply", () => {
    expect(play("plain-reply.jsonl")).toEqual([
      { type: "text_delta", text: "hello from kivobot" },
      { type: "text_done", text: "hello from kivobot" },
      { type: "usage", inputTokens: 41896, outputTokens: 7, costUsd: 0 },
      { type: "turn_end", status: "completed" },
    ]);
  });

  test("tool-approval-and-mcp-hold", () => {
    const events = squash(play("tool-approval-and-mcp-hold.jsonl"));
    const thought = events[0];
    expect(thought?.type).toBe("reasoning_delta");
    const thinking = thought?.type === "reasoning_delta" ? thought.text : "";
    expect(thinking.startsWith("The user wants me to run a bash command")).toBe(true);
    expect(events.slice(1)).toEqual([
      { type: "reasoning_done", text: thinking },
      {
        type: "tool_start",
        callId: "chatcmpl-tool-b8a8febd7495ec49",
        toolKind: "shell",
        title: "date > approval-probe.txt",
        input: { command: "date > approval-probe.txt", cwd: CWD },
      },
      {
        type: "approval_request",
        requestId: "0",
        callId: "chatcmpl-tool-b8a8febd7495ec49",
        toolKind: "shell",
        title: "date > approval-probe.txt",
        detail: "date > approval-probe.txt",
        canAlwaysAllow: true,
      },
      {
        type: "tool_end",
        callId: "chatcmpl-tool-b8a8febd7495ec49",
        status: "completed",
        output: "(no output)",
      },
      {
        type: "tool_start",
        callId: "chatcmpl-tool-a349d45bf0848e6c",
        toolKind: "mcp",
        title: "kivobot_hold",
        input: { seconds: 300 },
      },
      {
        type: "tool_end",
        callId: "chatcmpl-tool-a349d45bf0848e6c",
        status: "completed",
        output: "held 300 seconds",
      },
      { type: "text_delta", text: "held 300 seconds" },
      { type: "text_done", text: "held 300 seconds" },
      { type: "usage", inputTokens: 42182, outputTokens: 6, costUsd: 0 },
      { type: "turn_end", status: "completed" },
    ]);
  });

  test("cancel", () => {
    const events = squash(play("cancel.jsonl"));
    const last = events.slice(-3);
    expect(last[0]?.type).toBe("text_done");
    expect(last.slice(1)).toEqual([
      { type: "usage", inputTokens: 0, outputTokens: 0, costUsd: 0 },
      { type: "turn_end", status: "interrupted" },
    ]);
    const text = events.find((e) => e.type === "text_delta");
    expect(text?.type === "text_delta" && text.text.startsWith("1\n2\n3")).toBe(true);
  });

  test("session-load: the replayed history maps to nothing", () => {
    const lines = loadTranscript(join(DIR, "session-load.jsonl"));
    const updates = lines.filter(
      (l) => l.dir === "in" && (l.msg as { method?: string }).method === "session/update",
    );
    expect(updates.length).toBe(9);
    expect(play("session-load.jsonl")).toEqual([]);
  });
});

describe("mapper", () => {
  const start = (m: AcpEventMapper) => m.beginTurn();

  test("plan entries become steps", () => {
    const m = new AcpEventMapper();
    start(m);
    expect(
      m.mapUpdate({
        sessionUpdate: "plan",
        entries: [
          { content: "read", priority: "high", status: "completed" },
          { content: "edit", priority: "high", status: "in_progress" },
          { content: "test", priority: "low", status: "pending" },
        ],
      }),
    ).toEqual([
      {
        type: "plan",
        steps: [
          { text: "read", status: "done" },
          { text: "edit", status: "active" },
          { text: "test", status: "pending" },
        ],
      },
    ]);
  });

  test("an edit with a diff ends with a unified diff", () => {
    const m = new AcpEventMapper({ cwd: "/w" });
    start(m);
    const events = [
      ...m.mapUpdate({
        sessionUpdate: "tool_call",
        toolCallId: "e1",
        title: "a.txt",
        kind: "edit",
        status: "in_progress",
        locations: [{ path: "/w/a.txt" }],
        rawInput: { filePath: "/w/a.txt" },
      }),
      ...m.mapUpdate({
        sessionUpdate: "tool_call_update",
        toolCallId: "e1",
        status: "completed",
        content: [{ type: "diff", path: "/w/a.txt", oldText: "a\n", newText: "b\n" }],
      }),
    ];
    expect(events).toEqual([
      {
        type: "tool_start",
        callId: "e1",
        toolKind: "file_edit",
        title: "a.txt",
        input: { filePath: "/w/a.txt" },
      },
      {
        type: "tool_end",
        callId: "e1",
        status: "completed",
        diff: "--- a/a.txt\n+++ b/a.txt\n@@ -1,1 +1,1 @@\n-a\n+b\n",
      },
    ]);
  });

  test("a denied call ends as denied", () => {
    const m = new AcpEventMapper();
    start(m);
    m.mapUpdate({
      sessionUpdate: "tool_call",
      toolCallId: "x",
      title: "ls",
      kind: "execute",
      status: "in_progress",
      rawInput: { command: "ls" },
    });
    m.markDenied("x");
    expect(
      m.mapUpdate({ sessionUpdate: "tool_call_update", toolCallId: "x", status: "failed" }),
    ).toEqual([{ type: "tool_end", callId: "x", status: "denied" }]);
  });

  test("cost is counted per turn from the session total", () => {
    const m = new AcpEventMapper();
    start(m);
    m.mapUpdate({
      sessionUpdate: "usage_update",
      used: 1,
      size: 2,
      cost: { amount: 0.5, currency: "USD" },
    });
    expect(m.endTurn({ stopReason: "end_turn" })).toEqual([
      { type: "usage", costUsd: 0.5 },
      { type: "turn_end", status: "completed" },
    ]);
    start(m);
    m.mapUpdate({
      sessionUpdate: "usage_update",
      used: 1,
      size: 2,
      cost: { amount: 0.75, currency: "USD" },
    });
    expect(m.endTurn({ stopReason: "end_turn" })[0]).toEqual({ type: "usage", costUsd: 0.25 });
  });

  test("streamed tool output is sent as appends", () => {
    const m = new AcpEventMapper();
    start(m);
    const out = (text: string) =>
      m.mapUpdate({
        sessionUpdate: "tool_call_update",
        toolCallId: "t",
        kind: "execute",
        status: "in_progress",
        rawInput: { command: "yes" },
        content: [{ type: "content", content: { type: "text", text } }],
      });
    out("a");
    expect(out("ab")).toEqual([{ type: "tool_output", callId: "t", append: "b" }]);
  });

  test("an error response fails the turn, and a rate limit is reported", () => {
    const m = new AcpEventMapper();
    start(m);
    expect(
      m.failTurn("failed", { code: "engine_error", message: "429 Too Many Requests" }),
    ).toEqual([
      { type: "rate_limit", message: "The model's usage limit is reached." },
      {
        type: "turn_end",
        status: "failed",
        error: { code: "engine_error", message: "429 Too Many Requests" },
      },
    ]);
  });

  test("updates outside a turn produce nothing", () => {
    const m = new AcpEventMapper();
    expect(
      m.mapUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "x" } }),
    ).toEqual([]);
  });

  test("tool kinds", () => {
    expect(toolKind("other", "kivobot_team_ask")).toBe("mcp");
    expect(toolKind("execute", "ls")).toBe("shell");
    expect(toolKind("read", "a.txt")).toBe("file_read");
    expect(toolKind("other", "todowrite")).toBe("todo");
    expect(toolKind("other", "task")).toBe("subagent");
    expect(toolKind("fetch", "webfetch")).toBe("web_fetch");
    expect(toolKind(null, "something")).toBe("other");
  });

  test("diffs", () => {
    expect(unifiedDiff("n.txt", null, "x\n")).toBe(
      "--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1,1 @@\n+x\n",
    );
    expect(diffOf([{ type: "content" }])).toBeUndefined();
    expect(unifiedDiff("a", "1\n2\n3\n4\n5\n6\n7\n8\n", "1\n2\n3\n4\nX\n6\n7\n8\n")).toBe(
      "--- a/a\n+++ b/a\n@@ -2,7 +2,7 @@\n 2\n 3\n 4\n-5\n+X\n 6\n 7\n 8\n",
    );
  });
});
