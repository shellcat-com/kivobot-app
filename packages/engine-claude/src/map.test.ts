// Replay tests: each Claude transcript recorded in T02 maps to the expected EngineEvent list.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { EngineEvent } from "@kivobot/engine-kit";
import { loadTranscript, replay, type TranscriptLine } from "@kivobot/engine-kit/replay";
import {
  answeredInput,
  approvalRequest,
  ClaudeEventMapper,
  diffOf,
  foreignMcp,
  questionRequest,
  toolKind,
  toolTitle,
} from "./map";

const DIR = join(import.meta.dir, "../../../tests/fixtures/transcripts/claude");
const CWD = "/Users/dev/kivobot/.kivobot-dev/t02/claude-cwd";
const SESSION = "679a5c17-26b2-453e-82d6-d7676869b69b";

type CanUseToolLine = {
  canUseTool: { toolName: string; input: unknown; toolUseID?: string; suggestions?: unknown[] };
};

/**
 * Plays a transcript the way the session does: SDK messages go through the mapper, and each
 * `canUseTool` call becomes the card the session would raise. The recorder's note after
 * interrupt() stands for the session calling markInterruptRequested.
 */
function play(name: string): EngineEvent[] {
  const mapper = new ClaudeEventMapper({ cwd: CWD });
  return replay(
    join(DIR, `${name}.jsonl`),
    (msg: unknown, line: TranscriptLine) => {
      if (line.dir === "note") {
        if ((msg as { note?: string }).note === "interrupt() returned") {
          mapper.markInterruptRequested();
        }
        return null;
      }
      const ask = (msg as Partial<CanUseToolLine>).canUseTool;
      if (ask) {
        const id = ask.toolUseID ?? "request-1";
        return ask.toolName === "AskUserQuestion"
          ? questionRequest(id, ask.input)
          : approvalRequest(id, ask.toolName, ask.input, {
              toolUseID: ask.toolUseID,
              suggestions: ask.suggestions,
            });
      }
      return mapper.map(msg);
    },
    { dirs: ["in", "note"] },
  );
}

const session: EngineEvent = {
  type: "session",
  engineSessionId: SESSION,
  model: "claude-haiku-5-5",
};

describe("the model in the init message", () => {
  const init = (sessionId: string, model?: string) => ({
    type: "system",
    subtype: "init",
    session_id: sessionId,
    ...(model === undefined ? {} : { model }),
  });

  test("is sent with the session, once, and again when it changes", () => {
    const mapper = new ClaudeEventMapper({ cwd: CWD });
    expect(mapper.map(init("s1", "claude-opus-5-5"))).toEqual([
      { type: "session", engineSessionId: "s1", model: "claude-opus-5-5" },
    ]);
    // Each turn starts with an init. The same session and model say nothing new.
    expect(mapper.map(init("s1", "claude-opus-5-5"))).toEqual([]);
    expect(mapper.map(init("s1", "claude-sonnet-5-5"))).toEqual([
      { type: "session", engineSessionId: "s1", model: "claude-sonnet-5-5" },
    ]);
  });

  test("is left out when the init names none", () => {
    const mapper = new ClaudeEventMapper({ cwd: CWD });
    expect(mapper.map(init("s1"))).toEqual([{ type: "session", engineSessionId: "s1" }]);
    expect(mapper.map(init("s1", "  "))).toEqual([]);
  });
});

describe("replay of the Claude transcripts", () => {
  test("plain-reply", () => {
    expect(play("plain-reply")).toEqual([
      session,
      { type: "text_delta", text: "hello from kivobot" },
      { type: "text_done", text: "hello from kivobot" },
      { type: "usage", inputTokens: 21605, outputTokens: 9, costUsd: 0.00190551 },
      { type: "turn_end", status: "completed" },
    ]);
  });

  test("tool-approval", () => {
    const callId = "toolu_01JSHqpB64vFxuhYWQijgi9i";
    const input = {
      command: "date > approval-probe.txt",
      description: "Write current date into approval-probe.txt",
    };
    expect(play("tool-approval")).toEqual([
      session,
      {
        type: "tool_start",
        callId,
        toolKind: "shell",
        title: "Run date > approval-probe.txt",
        input,
      },
      {
        type: "approval_request",
        requestId: callId,
        callId,
        toolKind: "shell",
        title: "Run date > approval-probe.txt",
        detail: "date > approval-probe.txt",
        canAlwaysAllow: true,
      },
      {
        type: "tool_end",
        callId,
        status: "completed",
        output: "(Bash completed with no output)",
      },
      { type: "text_delta", text: "done" },
      { type: "text_done", text: "done" },
      { type: "usage", inputTokens: 43482, outputTokens: 92, costUsd: 0.00328938 },
      { type: "turn_end", status: "completed" },
    ]);
  });

  test("question", () => {
    expect(play("question")).toEqual([
      session,
      {
        type: "question_request",
        requestId: "toolu_01EHvWpmUriw8vtCzvZ2pMkr",
        questions: [
          { id: "q1", text: "Which colour do you prefer?", options: ["Red", "Blue"], multi: false },
        ],
      },
      { type: "text_delta", text: "Blue" },
      { type: "text_done", text: "Blue" },
      { type: "usage", inputTokens: 44190, outputTokens: 137, costUsd: 0.0038949500000000003 },
      { type: "turn_end", status: "completed" },
    ]);
  });

  test("mcp-hold: a KivoBot tool runs without a card, and ToolSearch gets no row", () => {
    const callId = "toolu_01HhhH8udBHpfX9k7mtMUrdz";
    expect(play("mcp-hold")).toEqual([
      session,
      {
        type: "tool_start",
        callId,
        toolKind: "mcp",
        title: "KivoBot: hold",
        input: { seconds: 300 },
      },
      { type: "tool_end", callId, status: "completed", output: "held 300 seconds" },
      { type: "text_delta", text: "held 300 seconds" },
      { type: "text_done", text: "held 300 seconds" },
      { type: "usage", inputTokens: 97258, outputTokens: 186, costUsd: 0.006914460000000001 },
      { type: "turn_end", status: "completed" },
    ]);
  });

  test("interrupt: error_during_execution after interrupt() ends the turn as interrupted", () => {
    expect(play("interrupt")).toEqual([
      session,
      { type: "text_delta", text: "1" },
      { type: "text_done", text: "1" },
      { type: "usage", inputTokens: 0, outputTokens: 0, costUsd: 0.007339690000000001 },
      { type: "turn_end", status: "interrupted" },
    ]);
  });

  test("the same error result without an interrupt is a failed turn", () => {
    const mapper = new ClaudeEventMapper();
    const result = loadTranscript(join(DIR, "interrupt.jsonl")).find(
      (l) => (l.msg as { type?: string }).type === "result",
    );
    const end = mapper.map(result?.msg).at(-1);
    expect(end).toMatchObject({ type: "turn_end", status: "failed" });
  });

  test("every turn ends with exactly one turn_end", () => {
    for (const name of ["plain-reply", "tool-approval", "question", "mcp-hold", "interrupt"]) {
      const events = play(name);
      expect(events.filter((e) => e.type === "turn_end")).toHaveLength(1);
      expect(events.at(-1)?.type).toBe("turn_end");
    }
  });
});

describe("only KivoBot's MCP server in the init message", () => {
  test("every recorded init lists kivobot and no other server or MCP tool", () => {
    for (const name of ["plain-reply", "tool-approval", "question", "mcp-hold", "interrupt"]) {
      const init = loadTranscript(join(DIR, `${name}.jsonl`)).find(
        (l) => (l.msg as { subtype?: string }).subtype === "init",
      );
      expect(init).toBeDefined();
      const msg = init?.msg as { mcp_servers: Array<{ name: string }> };
      expect(msg.mcp_servers.map((s) => s.name)).toEqual(["kivobot"]);
      expect(foreignMcp(msg)).toEqual({ servers: 0, tools: 0 });
    }
  });

  test("an init with a connector server or tool is counted, without its name", () => {
    const init = {
      type: "system",
      subtype: "init",
      tools: ["Bash", "mcp__kivobot__echo", "mcp__claude_ai_Example__search", "mcp__other__x"],
      mcp_servers: [
        { name: "kivobot", source: "dynamic" },
        { name: "claude.ai Example", source: "claudeai" },
      ],
    };
    expect(foreignMcp(init)).toEqual({ servers: 1, tools: 2 });
    expect(foreignMcp({ type: "assistant" })).toEqual({ servers: 0, tools: 0 });
  });
});

describe("tool kinds and titles", () => {
  test("kinds", () => {
    expect(toolKind("Bash")).toBe("shell");
    expect(toolKind("Read")).toBe("file_read");
    expect(toolKind("Edit")).toBe("file_edit");
    expect(toolKind("Write")).toBe("file_write");
    expect(toolKind("Grep")).toBe("search");
    expect(toolKind("WebFetch")).toBe("web_fetch");
    expect(toolKind("WebSearch")).toBe("web_search");
    expect(toolKind("Task")).toBe("subagent");
    expect(toolKind("TodoWrite")).toBe("todo");
    expect(toolKind("mcp__kivobot__team_ask")).toBe("mcp");
    expect(toolKind("SomethingNew")).toBe("other");
  });

  test("titles show paths inside the bot's folder relative to it", () => {
    expect(toolTitle("Read", { file_path: "/w/bot/notes.md" }, "/w/bot")).toBe("Read notes.md");
    expect(toolTitle("Edit", { file_path: "/elsewhere/a.ts" }, "/w/bot")).toBe(
      "Edit /elsewhere/a.ts",
    );
    expect(toolTitle("Bash", { command: "echo hi\n  && ls" })).toBe("Run echo hi && ls");
    expect(toolTitle("mcp__kivobot__team_ask", {})).toBe("KivoBot: team_ask");
    expect(toolTitle("WebSearch", { query: "bun" })).toBe("Search the web for bun");
  });
});

describe("edits, plans, and limits", () => {
  test("an Edit result carries a unified diff", () => {
    const mapper = new ClaudeEventMapper({ cwd: "/w" });
    mapper.map({
      type: "assistant",
      parent_tool_use_id: null,
      message: {
        id: "m1",
        content: [
          {
            type: "tool_use",
            id: "t1",
            name: "Edit",
            input: { file_path: "/w/a.txt", old_string: "a", new_string: "b" },
          },
        ],
      },
    });
    const events = mapper.map({
      type: "user",
      parent_tool_use_id: null,
      message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] },
      tool_use_result: {
        filePath: "/w/a.txt",
        structuredPatch: [
          { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-a", "+b"] },
        ],
      },
    });
    expect(events).toEqual([
      {
        type: "tool_end",
        callId: "t1",
        status: "completed",
        output: "ok",
        diff: "--- a/a.txt\n+++ b/a.txt\n@@ -1,1 +1,1 @@\n-a\n+b\n",
      },
    ]);
    expect(diffOf({ type: "create", filePath: "n.txt", structuredPatch: [] })).toBeUndefined();
  });

  test("TodoWrite becomes a plan", () => {
    const mapper = new ClaudeEventMapper();
    const events = mapper.map({
      type: "assistant",
      parent_tool_use_id: null,
      message: {
        id: "m1",
        content: [
          {
            type: "tool_use",
            id: "t1",
            name: "TodoWrite",
            input: {
              todos: [
                { content: "Read", status: "completed", activeForm: "Reading" },
                { content: "Write", status: "in_progress", activeForm: "Writing" },
                { content: "Check", status: "pending", activeForm: "Checking" },
              ],
            },
          },
        ],
      },
    });
    expect(events[0]).toMatchObject({ type: "tool_start", toolKind: "todo" });
    expect(events[1]).toEqual({
      type: "plan",
      steps: [
        { text: "Read", status: "done" },
        { text: "Write", status: "active" },
        { text: "Check", status: "pending" },
      ],
    });
  });

  test("a denied tool call ends as denied", () => {
    const mapper = new ClaudeEventMapper();
    mapper.map({
      type: "assistant",
      parent_tool_use_id: null,
      message: { id: "m", content: [{ type: "tool_use", id: "t9", name: "Bash", input: {} }] },
    });
    mapper.markDenied("t9");
    const events = mapper.map({
      type: "user",
      parent_tool_use_id: null,
      message: {
        content: [{ type: "tool_result", tool_use_id: "t9", content: "no", is_error: true }],
      },
    });
    expect(events).toEqual([{ type: "tool_end", callId: "t9", status: "denied", output: "no" }]);
  });

  test("rate limits: a notice only near or at the limit, with the reset time and no figures", () => {
    const mapper = new ClaudeEventMapper({ now: () => Date.parse("2026-11-23T10:00:00.000Z") });
    const at = (status: string) =>
      mapper.map({
        type: "rate_limit_event",
        rate_limit_info: { status, resetsAt: 1_800_000_000, utilization: 0.97 },
      });
    const reset = "2027-01-15T08:00:00.000Z";
    const report = (state: "ok" | "close" | "reached", resetsAt: string | null): EngineEvent => ({
      type: "limits",
      limits: { state, resetsAt, windows: [] },
    });
    expect(at("allowed")).toEqual([report("ok", null)]);
    expect(at("allowed_warning")).toEqual([
      report("close", reset),
      { type: "rate_limit", message: "Claude's usage limit is close.", resetsAt: reset },
    ]);
    expect(at("rejected")).toEqual([
      report("reached", reset),
      { type: "rate_limit", message: "Claude's usage limit is reached.", resetsAt: reset },
    ]);
    // The same window allowed again clears it.
    expect(at("allowed")).toEqual([report("ok", null)]);
    // A status it does not know reports nothing.
    expect(at("something_new")).toEqual([]);
    // The utilization figure is never passed on.
    expect(JSON.stringify(at("allowed"))).not.toContain("0.97");
  });

  test("rate limits: an allowed window does not clear another window's warning", () => {
    let now = Date.parse("2026-11-23T10:00:00.000Z");
    const mapper = new ClaudeEventMapper({ now: () => now });
    const week = Date.parse("2026-11-27T10:00:00.000Z") / 1000;
    const fiveHours = Date.parse("2026-11-23T13:00:00.000Z") / 1000;
    const event = (rateLimitType: string, status: string, resetsAt: number) =>
      mapper.map({
        type: "rate_limit_event",
        rate_limit_info: { status, rateLimitType, resetsAt },
      });
    event("seven_day", "allowed_warning", week);
    expect(event("five_hour", "allowed", fiveHours)[0]).toEqual({
      type: "limits",
      limits: { state: "close", resetsAt: "2026-11-27T10:00:00.000Z", windows: [] },
    });
    // The worse window wins.
    expect(event("five_hour", "rejected", fiveHours)[0]).toMatchObject({
      limits: { state: "reached", resetsAt: "2026-11-23T13:00:00.000Z" },
    });
    // Once a window has reset, its state no longer counts.
    now = Date.parse("2026-11-23T14:00:00.000Z");
    expect(
      event("five_hour", "allowed", Date.parse("2026-11-23T19:00:00.000Z") / 1000)[0],
    ).toMatchObject({
      limits: { state: "close", resetsAt: "2026-11-27T10:00:00.000Z" },
    });
    now = Date.parse("2026-11-28T00:00:00.000Z");
    expect(
      event("five_hour", "allowed", Date.parse("2026-11-28T03:00:00.000Z") / 1000)[0],
    ).toMatchObject({
      limits: { state: "ok", resetsAt: null },
    });
  });

  test("cost per turn is the change in the session's running total", () => {
    const mapper = new ClaudeEventMapper();
    const result = (total: number) =>
      mapper.map({ type: "result", subtype: "success", is_error: false, total_cost_usd: total });
    expect(result(0.5)[0]).toEqual({ type: "usage", costUsd: 0.5 });
    expect(result(0.75)[0]).toEqual({ type: "usage", costUsd: 0.25 });
  });

  test("messages from inside a subagent are skipped", () => {
    const mapper = new ClaudeEventMapper();
    expect(
      mapper.map({
        type: "assistant",
        parent_tool_use_id: "toolu_parent",
        message: { id: "m", content: [{ type: "text", text: "inner" }] },
      }),
    ).toEqual([]);
  });
});

describe("questions", () => {
  test("answers go back keyed by question text, several picks joined", () => {
    const input = {
      questions: [
        { question: "Colour?", header: "C", multiSelect: false, options: [{ label: "Red" }] },
        {
          question: "Sizes?",
          header: "S",
          multiSelect: true,
          options: [{ label: "S" }, { label: "M" }],
        },
      ],
    };
    expect(questionRequest("r", input)?.questions).toEqual([
      { id: "q1", text: "Colour?", options: ["Red"], multi: false },
      { id: "q2", text: "Sizes?", options: ["S", "M"], multi: true },
    ]);
    expect(answeredInput(input, { q1: ["Red"], q2: ["S", "M"] })).toEqual({
      ...input,
      answers: { "Colour?": "Red", "Sizes?": "S, M" },
    });
    expect(questionRequest("r", { questions: [] })).toBeNull();
  });
});
