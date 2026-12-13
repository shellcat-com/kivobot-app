import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { EngineEvent } from "@kivobot/engine-kit";
import { replay } from "@kivobot/engine-kit/replay";
import {
  approvalReply,
  CodexMapper,
  elicitationAnswer,
  questionReply,
  replayMapper,
  unifiedDiff,
} from "./map";

const FIXTURES = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "tests",
  "fixtures",
  "transcripts",
  "codex",
);
const fixture = (name: string) => join(FIXTURES, `${name}.jsonl`);
/** A replay without the limit reports, which the usage test below checks on their own. */
const turnEvents = (name: string) =>
  replay(fixture(name), replayMapper()).filter((e) => e.type !== "limits");

describe("replay of the recorded Codex transcripts", () => {
  test("plain-reply: streamed text, the full text, usage, and the end of the turn", () => {
    expect(turnEvents("plain-reply")).toEqual([
      { type: "text_delta", text: "k" },
      { type: "text_delta", text: "ivo" },
      { type: "text_delta", text: "-" },
      { type: "text_delta", text: "773" },
      { type: "text_delta", text: "1" },
      { type: "text_done", text: "kivo-7731" },
      { type: "usage", inputTokens: 23075, outputTokens: 9 },
      { type: "turn_end", status: "completed" },
    ]);
  });

  test("plain-reply: the 5-hour and weekly limits Codex sent", () => {
    const limits = replay(fixture("plain-reply"), replayMapper()).filter(
      (e) => e.type === "limits",
    );
    expect(limits.at(-1)).toEqual({
      type: "limits",
      limits: {
        state: "ok",
        resetsAt: null,
        windows: [
          { windowMinutes: 300, usedPercent: 8, resetsAt: "2026-11-23T13:02:04.000Z" },
          { windowMinutes: 10080, usedPercent: 14, resetsAt: "2026-11-26T00:15:37.000Z" },
        ],
      },
    });
  });

  test("tool-approval: a command, its approval card, and the command's end", () => {
    const callId = "exec-573a762e-f4b6-4804-a8f6-d27d3a5e1850";
    expect(turnEvents("tool-approval")).toEqual([
      {
        type: "tool_start",
        callId,
        toolKind: "shell",
        title: "date > approval-probe.txt",
        input: {
          command: "/bin/zsh -lc 'date > approval-probe.txt'",
          cwd: "/Users/dev/kivobot/.kivobot-dev/t02/codex-cwd",
        },
      },
      {
        type: "approval_request",
        requestId: "codex-0",
        callId,
        toolKind: "shell",
        title: "Run a command",
        detail: "date > approval-probe.txt",
        canAlwaysAllow: true,
      },
      { type: "tool_end", callId, status: "completed" },
      { type: "text_delta", text: "done" },
      { type: "text_done", text: "done" },
      { type: "usage", inputTokens: 23111 + 23314, outputTokens: 180 + 5 },
      { type: "turn_end", status: "completed" },
    ]);
  });

  test("mcp-hold-interrupt: the KivoBot tool call raises no card, then the turn is interrupted", () => {
    const callId = "exec-df4f9e13-b361-4078-a3b3-4dd7315f8594";
    const events = turnEvents("mcp-hold-interrupt");
    expect(events).toEqual([
      {
        type: "tool_start",
        callId,
        toolKind: "mcp",
        title: "kivobot.hold",
        input: { seconds: 300 },
      },
      { type: "tool_end", callId, status: "completed", output: "held 300 seconds" },
      { type: "usage", inputTokens: 165719, outputTokens: 269 },
      { type: "turn_end", status: "interrupted" },
    ]);
    expect(events.some((e) => e.type === "approval_request")).toBe(false);
  });

  test("every transcript ends with exactly one turn_end", () => {
    for (const name of ["plain-reply", "tool-approval", "mcp-hold-interrupt"]) {
      const ends = replay(fixture(name), replayMapper()).filter((e) => e.type === "turn_end");
      expect(ends).toHaveLength(1);
    }
  });
});

// ---- Messages the transcripts do not hold ----

const T = { threadId: "thr", turnId: "turn" };

function run(
  mapper: CodexMapper,
  messages: Array<{ method: string; id?: number; params: unknown }>,
): EngineEvent[] {
  return messages.flatMap((m) => mapper.map(m));
}

describe("CodexMapper", () => {
  test("a commentary message is reasoning; the final answer is the reply (T52b)", () => {
    const mapper = new CodexMapper();
    const note = { type: "agentMessage", id: "m1", text: "", phase: "commentary" };
    const answer = { type: "agentMessage", id: "m2", text: "", phase: "final_answer" };
    const legacy = { type: "agentMessage", id: "m3", text: "", phase: null };
    const events = run(mapper, [
      { method: "item/started", params: { ...T, item: note, startedAtMs: 0 } },
      { method: "item/agentMessage/delta", params: { ...T, itemId: "m1", delta: "I'll list " } },
      { method: "item/agentMessage/delta", params: { ...T, itemId: "m1", delta: "the files." } },
      {
        method: "item/completed",
        params: { ...T, item: { ...note, text: "I'll list the files." }, completedAtMs: 1 },
      },
      { method: "item/started", params: { ...T, item: answer, startedAtMs: 2 } },
      { method: "item/agentMessage/delta", params: { ...T, itemId: "m2", delta: "Two files." } },
      {
        method: "item/completed",
        params: { ...T, item: { ...answer, text: "Two files." }, completedAtMs: 3 },
      },
      { method: "item/started", params: { ...T, item: legacy, startedAtMs: 4 } },
      { method: "item/agentMessage/delta", params: { ...T, itemId: "m3", delta: "Hi." } },
      {
        method: "item/completed",
        params: { ...T, item: { ...legacy, text: "Hi." }, completedAtMs: 5 },
      },
    ]);
    expect(events).toEqual([
      { type: "reasoning_delta", text: "I'll list " },
      { type: "reasoning_delta", text: "the files." },
      { type: "reasoning_done", text: "I'll list the files." },
      { type: "text_delta", text: "Two files." },
      { type: "text_done", text: "Two files." },
      { type: "text_delta", text: "Hi." },
      { type: "text_done", text: "Hi." },
    ]);
  });

  test("the phase is read again when a message ends: commentary that ends as the answer is the reply", () => {
    const mapper = new CodexMapper();
    const item = { type: "agentMessage", id: "m1", text: "", phase: "commentary" };
    const events = run(mapper, [
      { method: "item/started", params: { ...T, item, startedAtMs: 0 } },
      { method: "item/agentMessage/delta", params: { ...T, itemId: "m1", delta: "The total " } },
      {
        method: "item/completed",
        params: {
          ...T,
          item: { ...item, text: "The total is 42.", phase: "final_answer" },
          completedAtMs: 1,
        },
      },
      { method: "turn/completed", params: { ...T, turn: { id: "turn", status: "completed" } } },
    ]);
    expect(events).toEqual([
      { type: "reasoning_delta", text: "The total " },
      { type: "text_done", text: "The total is 42." },
      { type: "turn_end", status: "completed" },
    ]);

    // A message that streamed as the reply stays the reply, whatever phase it ends with.
    const spoken = { type: "agentMessage", id: "m2", text: "", phase: null };
    expect(
      run(mapper, [
        { method: "item/started", params: { ...T, item: spoken, startedAtMs: 2 } },
        { method: "item/agentMessage/delta", params: { ...T, itemId: "m2", delta: "Done." } },
        {
          method: "item/completed",
          params: {
            ...T,
            item: { ...spoken, text: "Done.", phase: "commentary" },
            completedAtMs: 3,
          },
        },
      ]),
    ).toEqual([
      { type: "text_delta", text: "Done." },
      { type: "text_done", text: "Done." },
    ]);
  });

  test("a turn that completes with commentary only sends the last commentary as the reply", () => {
    const mapper = new CodexMapper();
    const note = (id: string) => ({ type: "agentMessage", id, text: "", phase: "commentary" });
    const completed = {
      method: "turn/completed",
      params: { ...T, turn: { id: "turn", status: "completed" } },
    };
    const commentary = (id: string, text: string) => [
      { method: "item/started", params: { ...T, item: note(id), startedAtMs: 0 } },
      { method: "item/completed", params: { ...T, item: { ...note(id), text }, completedAtMs: 1 } },
    ];
    expect(
      run(mapper, [
        ...commentary("m1", "I'll read the file."),
        ...commentary("m2", "The file has 12 rows."),
        completed,
      ]),
    ).toEqual([
      { type: "reasoning_done", text: "I'll read the file." },
      { type: "reasoning_done", text: "The file has 12 rows." },
      { type: "text_done", text: "The file has 12 rows." },
      { type: "turn_end", status: "completed" },
    ]);

    // With a reply in the turn, commentary stays reasoning. The next turn starts clean.
    const answer = { type: "agentMessage", id: "m4", text: "12 rows.", phase: "final_answer" };
    expect(
      run(mapper, [
        ...commentary("m3", "Checking."),
        { method: "item/started", params: { ...T, item: { ...answer, text: "" }, startedAtMs: 2 } },
        { method: "item/completed", params: { ...T, item: answer, completedAtMs: 3 } },
        completed,
      ]),
    ).toEqual([
      { type: "reasoning_done", text: "Checking." },
      { type: "text_done", text: "12 rows." },
      { type: "turn_end", status: "completed" },
    ]);

    // A turn that was stopped keeps its commentary as reasoning.
    expect(
      run(mapper, [
        ...commentary("m5", "Starting."),
        { method: "turn/completed", params: { ...T, turn: { id: "turn", status: "interrupted" } } },
      ]),
    ).toEqual([
      { type: "reasoning_done", text: "Starting." },
      { type: "turn_end", status: "interrupted" },
    ]);
  });

  test("a file change: start, approval with the paths, end with a unified diff", () => {
    const mapper = new CodexMapper();
    const item = {
      type: "fileChange",
      id: "fc1",
      status: "inProgress",
      changes: [
        {
          path: "notes.md",
          kind: { type: "update", move_path: null },
          diff: "@@ -1 +1 @@\n-a\n+b\n",
        },
      ],
    };
    const done = { ...item, status: "completed" };
    const events = run(mapper, [
      { method: "item/started", params: { ...T, item, startedAtMs: 0 } },
      {
        method: "item/fileChange/requestApproval",
        id: 5,
        params: { ...T, itemId: "fc1", startedAtMs: 0, reason: null },
      },
      { method: "item/completed", params: { ...T, item: done, completedAtMs: 1 } },
    ]);
    expect(events).toEqual([
      {
        type: "tool_start",
        callId: "fc1",
        toolKind: "file_edit",
        title: "notes.md",
        input: { changes: [{ path: "notes.md", kind: "update" }] },
      },
      {
        type: "approval_request",
        requestId: "codex-5",
        callId: "fc1",
        toolKind: "file_edit",
        title: "Change a file",
        detail: "notes.md",
        canAlwaysAllow: true,
      },
      {
        type: "tool_end",
        callId: "fc1",
        status: "completed",
        diff: "--- a/notes.md\n+++ b/notes.md\n@@ -1 +1 @@\n-a\n+b\n",
      },
    ]);
  });

  test("a new file is file_write, and a declined change ends as denied", () => {
    const mapper = new CodexMapper();
    const item = {
      type: "fileChange",
      id: "fc2",
      status: "declined",
      changes: [{ path: "new.txt", kind: { type: "add" }, diff: "hello\n" }],
    };
    const events = run(mapper, [
      { method: "item/completed", params: { ...T, item, completedAtMs: 1 } },
    ]);
    expect(events[0]).toMatchObject({ type: "tool_start", toolKind: "file_write" });
    expect(events[1]).toEqual({
      type: "tool_end",
      callId: "fc2",
      status: "denied",
      diff: "--- /dev/null\n+++ b/new.txt\nhello\n",
    });
  });

  test("command output deltas become tool_output, and a non-zero exit code fails the call", () => {
    const mapper = new CodexMapper();
    const item = {
      type: "commandExecution",
      id: "c1",
      command: "/bin/zsh -lc 'ls nope'",
      cwd: "/w",
      commandActions: [{ type: "listFiles", command: "ls nope", path: "nope" }],
      status: "inProgress",
      aggregatedOutput: null,
      exitCode: null,
    };
    const events = run(mapper, [
      { method: "item/started", params: { ...T, item } },
      {
        method: "item/commandExecution/outputDelta",
        params: { ...T, itemId: "c1", delta: "ls: nope: " },
      },
      {
        method: "item/commandExecution/outputDelta",
        params: { ...T, itemId: "c1", delta: "No such file\n" },
      },
      {
        method: "item/completed",
        params: { ...T, item: { ...item, status: "completed", exitCode: 1 } },
      },
    ]);
    expect(events.slice(1)).toEqual([
      { type: "tool_output", callId: "c1", append: "ls: nope: " },
      { type: "tool_output", callId: "c1", append: "No such file\n" },
      { type: "tool_end", callId: "c1", status: "failed", output: "ls: nope: No such file\n" },
    ]);
  });

  test("reasoning summaries stream as reasoning_delta, with a gap between parts", () => {
    const mapper = new CodexMapper();
    const item = { type: "reasoning", id: "r1", summary: [], content: [] };
    const events = run(mapper, [
      { method: "item/started", params: { ...T, item } },
      {
        method: "item/reasoning/summaryTextDelta",
        params: { ...T, itemId: "r1", delta: "Look", summaryIndex: 0 },
      },
      {
        method: "item/reasoning/summaryTextDelta",
        params: { ...T, itemId: "r1", delta: " first", summaryIndex: 0 },
      },
      {
        method: "item/reasoning/summaryTextDelta",
        params: { ...T, itemId: "r1", delta: "Then", summaryIndex: 1 },
      },
      {
        method: "item/reasoning/textDelta",
        params: { ...T, itemId: "r1", delta: "raw", contentIndex: 0 },
      },
      {
        method: "item/completed",
        params: { ...T, item: { ...item, summary: ["Look first", "Then"] } },
      },
    ]);
    expect(events).toEqual([
      { type: "reasoning_delta", text: "Look" },
      { type: "reasoning_delta", text: " first" },
      { type: "reasoning_delta", text: "\n\nThen" },
      { type: "reasoning_done", text: "Look first\n\nThen" },
    ]);
  });

  test("plan updates map their step states", () => {
    const events = new CodexMapper().map({
      method: "turn/plan/updated",
      params: {
        ...T,
        explanation: null,
        plan: [
          { step: "Read", status: "completed" },
          { step: "Write", status: "inProgress" },
          { step: "Check", status: "pending" },
        ],
      },
    });
    expect(events).toEqual([
      {
        type: "plan",
        steps: [
          { text: "Read", status: "done" },
          { text: "Write", status: "active" },
          { text: "Check", status: "pending" },
        ],
      },
    ]);
  });

  test("an MCP tool that fails ends as failed with the error text", () => {
    const mapper = new CodexMapper();
    const item = {
      type: "mcpToolCall",
      id: "m1",
      server: "kivobot",
      tool: "team_ask",
      status: "inProgress",
      arguments: {},
    };
    const events = run(mapper, [
      { method: "item/started", params: { ...T, item } },
      { method: "item/mcpToolCall/progress", params: { ...T, itemId: "m1", message: "asking" } },
      {
        method: "item/completed",
        params: {
          ...T,
          item: { ...item, status: "failed", error: { message: "timed out" }, result: null },
        },
      },
    ]);
    expect(events.slice(1)).toEqual([
      { type: "tool_output", callId: "m1", append: "asking\n" },
      { type: "tool_end", callId: "m1", status: "failed", output: "timed out" },
    ]);
  });

  test("a rate limit is reported once when reached, with the reset time", () => {
    const mapper = new CodexMapper();
    const limits = (used: number, reached: string | null) => ({
      method: "account/rateLimits/updated",
      params: {
        rateLimits: {
          primary: { usedPercent: used, windowDurationMins: 300, resetsAt: 1_800_000_000 },
          secondary: null,
          rateLimitReachedType: reached,
        },
      },
    });
    const notices = (used: number, reached: string | null) =>
      mapper.map(limits(used, reached)).filter((e) => e.type !== "limits");
    expect(notices(50, null)).toEqual([]);
    expect(notices(100, "rate_limit_reached")).toEqual([
      {
        type: "rate_limit",
        message: "Codex usage limit reached.",
        resetsAt: "2027-01-15T08:00:00.000Z",
      },
    ]);
    expect(notices(100, "rate_limit_reached")).toEqual([]);
  });

  test("each rate-limit update reports its own windows and a state; the daemon merges them", () => {
    const mapper = new CodexMapper();
    const update = (rateLimits: Record<string, unknown>) =>
      mapper.map({
        method: "account/rateLimits/updated",
        params: {
          rateLimits: {
            limitId: null,
            primary: null,
            secondary: null,
            rateLimitReachedType: null,
            ...rateLimits,
          },
        },
      });
    expect(
      update({
        primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 1_800_000_000 },
        secondary: { usedPercent: 18, windowDurationMins: 10080, resetsAt: 1_800_500_000 },
      }),
    ).toEqual([
      {
        type: "limits",
        limits: {
          state: "ok",
          resetsAt: null,
          windows: [
            { windowMinutes: 300, usedPercent: 42, resetsAt: "2027-01-15T08:00:00.000Z" },
            { windowMinutes: 10080, usedPercent: 18, resetsAt: "2027-01-21T02:53:20.000Z" },
          ],
        },
      },
    ]);
    // A sparse update reports only what it holds. 85 % is close.
    expect(
      update({ primary: { usedPercent: 85, windowDurationMins: 300, resetsAt: 1_800_000_000 } }),
    ).toEqual([
      {
        type: "limits",
        limits: {
          state: "close",
          resetsAt: "2027-01-15T08:00:00.000Z",
          windows: [{ windowMinutes: 300, usedPercent: 85, resetsAt: "2027-01-15T08:00:00.000Z" }],
        },
      },
    ]);
    // "codex" is Codex's own limit too.
    expect(update({ limitId: "codex" })[0]).toMatchObject({ type: "limits" });
    // Another model's limit is never reported, even when it comes first.
    const fresh = new CodexMapper();
    const other = {
      method: "account/rateLimits/updated",
      params: {
        rateLimits: {
          limitId: "other_model",
          primary: { usedPercent: 5, windowDurationMins: 300, resetsAt: 1_800_000_000 },
          secondary: null,
          rateLimitReachedType: null,
        },
      },
    };
    expect(fresh.map(other)).toEqual([]);
  });

  test("a failed turn carries an error code from codexErrorInfo", () => {
    const mapper = new CodexMapper();
    const turn = (error: unknown) => ({
      method: "turn/completed",
      params: { threadId: "thr", turn: { id: "turn", items: [], status: "failed", error } },
    });
    expect(
      mapper.map(
        turn({ message: "limit", codexErrorInfo: "usageLimitExceeded", additionalDetails: null }),
      ),
    ).toEqual([
      { type: "turn_end", status: "failed", error: { code: "rate_limited", message: "limit" } },
    ]);
    expect(
      mapper.map(
        turn({
          message: "gone",
          codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 502 } },
          additionalDetails: null,
        }),
      ),
    ).toEqual([
      { type: "turn_end", status: "failed", error: { code: "engine_error", message: "gone" } },
    ]);
  });

  test("a failed turn without its own error uses the last error notification", () => {
    const mapper = new CodexMapper();
    const events = run(mapper, [
      {
        method: "error",
        params: {
          ...T,
          willRetry: false,
          error: { message: "Sign in again", codexErrorInfo: "unauthorized" },
        },
      },
      {
        method: "turn/completed",
        params: { threadId: "thr", turn: { id: "turn", items: [], status: "failed", error: null } },
      },
    ]);
    expect(events).toEqual([
      {
        type: "turn_end",
        status: "failed",
        error: { code: "needs_sign_in", message: "Sign in again" },
      },
    ]);
  });

  test("a tool still open when the turn ends is closed as failed", () => {
    const mapper = new CodexMapper();
    const item = {
      type: "commandExecution",
      id: "c9",
      command: "sleep 9",
      cwd: "/",
      commandActions: [],
      status: "inProgress",
    };
    const events = run(mapper, [
      { method: "item/started", params: { ...T, item } },
      {
        method: "turn/completed",
        params: {
          threadId: "thr",
          turn: { id: "turn", items: [], status: "interrupted", error: null },
        },
      },
    ]);
    expect(events.slice(1)).toEqual([
      { type: "tool_end", callId: "c9", status: "failed" },
      { type: "turn_end", status: "interrupted" },
    ]);
  });

  test("requestUserInput becomes a question card", () => {
    const outcome = new CodexMapper().serverRequest(9, "item/tool/requestUserInput", {
      ...T,
      itemId: "q",
      isBlocking: true,
      autoResolutionMs: null,
      questions: [
        {
          id: "color",
          header: "Color",
          question: "Which color?",
          isOther: false,
          isSecret: false,
          options: [
            { label: "Blue", description: "" },
            { label: "Red", description: "" },
          ],
        },
      ],
    });
    expect(outcome.events).toEqual([
      {
        type: "question_request",
        requestId: "codex-9",
        questions: [
          { id: "color", text: "Color: Which color?", options: ["Blue", "Red"], multi: false },
        ],
      },
    ]);
    expect(outcome.reply).toBeUndefined();
    const pending = outcome.pending?.request;
    if (!pending) throw new Error("no pending request");
    expect(questionReply(pending, { color: ["Blue"] })).toEqual({
      result: { answers: { color: { answers: ["Blue"] } } },
    });
  });

  test("a server request KivoBot does not handle is answered with an error", () => {
    for (const method of [
      "item/tool/call",
      "account/chatgptAuthTokens/refresh",
      "execCommandApproval",
      "made/up",
    ]) {
      const outcome = new CodexMapper().serverRequest(1, method, {});
      expect(outcome.events).toEqual([]);
      expect(outcome.reply && "error" in outcome.reply).toBe(true);
    }
  });
});

describe("answers to Codex", () => {
  test("allow, allow_always, and deny map to accept, acceptForSession, and decline", () => {
    const command = { kind: "command", id: 0 } as const;
    expect(approvalReply(command, "allow")).toEqual({ result: { decision: "accept" } });
    expect(approvalReply(command, "allow_always")).toEqual({
      result: { decision: "acceptForSession" },
    });
    expect(approvalReply(command, "deny")).toEqual({ result: { decision: "decline" } });
    const file = { kind: "file_change", id: 1 } as const;
    expect(approvalReply(file, "allow_always")).toEqual({
      result: { decision: "acceptForSession" },
    });
  });

  test("a permissions request grants what was asked, for the turn or the session", () => {
    const request = {
      kind: "permissions",
      id: 2,
      params: {
        threadId: "t",
        turnId: "u",
        itemId: "i",
        environmentId: null,
        startedAtMs: 0,
        cwd: "/w",
        reason: null,
        permissions: { network: { enabled: true }, fileSystem: null },
      },
    } as const;
    expect(approvalReply(request, "allow")).toEqual({
      result: { permissions: { network: { enabled: true } }, scope: "turn" },
    });
    expect(approvalReply(request, "allow_always")).toEqual({
      result: { permissions: { network: { enabled: true } }, scope: "session" },
    });
    expect(approvalReply(request, "deny")).toEqual({ result: { permissions: {}, scope: "turn" } });
  });

  test("a KivoBot tool call is allowed without a card; any other elicitation is declined", () => {
    const ask = (serverName: string, meta: unknown) => ({
      threadId: "t",
      turnId: "u",
      serverName,
      mode: "form" as const,
      _meta: meta as never,
      message: "Allow?",
      requestedSchema: { type: "object" as const, properties: {} },
    });
    const toolMeta = { codex_approval_kind: "mcp_tool_call", tool_name: "hold" };
    expect(elicitationAnswer(ask("kivobot", toolMeta))).toEqual({
      action: "accept",
      content: {},
      _meta: null,
    });
    expect(elicitationAnswer(ask("github", toolMeta))).toEqual({
      action: "decline",
      content: null,
      _meta: null,
    });
    expect(elicitationAnswer(ask("kivobot", null))).toEqual({
      action: "decline",
      content: null,
      _meta: null,
    });
    const outcome = new CodexMapper().serverRequest(
      0,
      "mcpServer/elicitation/request",
      ask("kivobot", toolMeta),
    );
    expect(outcome.events).toEqual([]);
    expect(outcome.reply).toEqual({ result: { action: "accept", content: {}, _meta: null } });
  });

  test("unifiedDiff keeps a diff that already has headers", () => {
    const diff = "--- a/x\n+++ b/x\n@@ -1 +1 @@\n-1\n+2";
    expect(unifiedDiff([{ path: "x", kind: { type: "update", move_path: null }, diff }])).toBe(
      `${diff}\n`,
    );
  });
});

describe("approval warnings", () => {
  test("network access is a warning; the model's own reason is not", () => {
    const outcome = new CodexMapper().serverRequest(3, "item/commandExecution/requestApproval", {
      ...T,
      kind: "command",
      itemId: "c1",
      startedAtMs: 0,
      environmentId: null,
      command: "/bin/zsh -lc 'curl example.org'",
      commandActions: [{ type: "unknown", command: "curl example.org" }],
      reason: "May I fetch the page?",
      networkApprovalContext: { host: "example.org", protocol: "https" },
    });
    expect(outcome.events).toEqual([
      {
        type: "approval_request",
        requestId: "codex-3",
        callId: "c1",
        toolKind: "shell",
        title: "Run a command",
        detail: "curl example.org",
        warning: "Needs network access to example.org.",
        canAlwaysAllow: true,
      },
    ]);
  });
});
