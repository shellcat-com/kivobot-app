// Everything Codex says, mapped to EngineEvent (master plan 4.4, rule 6).
//
// One CodexMapper follows one thread. It keeps the open items of the current turn, the
// token counts, and the server requests that wait for the user. The session feeds it every
// message; the replay tests feed it a recorded transcript.

import type { PlanStep, ToolKind } from "@kivobot/contracts";
import type { EngineEvent } from "@kivobot/engine-kit";
import type { TranscriptLine } from "@kivobot/engine-kit/replay";
import type { RequestId } from "./generated/RequestId";
import type { ServerRequest } from "./generated/ServerRequest";
import type { AccountRateLimitsUpdatedNotification } from "./generated/v2/AccountRateLimitsUpdatedNotification";
import type { AgentMessageDeltaNotification } from "./generated/v2/AgentMessageDeltaNotification";
import type { CommandExecutionOutputDeltaNotification } from "./generated/v2/CommandExecutionOutputDeltaNotification";
import type { CommandExecutionRequestApprovalParams } from "./generated/v2/CommandExecutionRequestApprovalParams";
import type { CommandExecutionRequestApprovalResponse } from "./generated/v2/CommandExecutionRequestApprovalResponse";
import type { ErrorNotification } from "./generated/v2/ErrorNotification";
import type { FileChangePatchUpdatedNotification } from "./generated/v2/FileChangePatchUpdatedNotification";
import type { FileChangeRequestApprovalParams } from "./generated/v2/FileChangeRequestApprovalParams";
import type { FileChangeRequestApprovalResponse } from "./generated/v2/FileChangeRequestApprovalResponse";
import type { FileUpdateChange } from "./generated/v2/FileUpdateChange";
import type { ItemCompletedNotification } from "./generated/v2/ItemCompletedNotification";
import type { ItemStartedNotification } from "./generated/v2/ItemStartedNotification";
import type { McpServerElicitationRequestParams } from "./generated/v2/McpServerElicitationRequestParams";
import type { McpServerElicitationRequestResponse } from "./generated/v2/McpServerElicitationRequestResponse";
import type { McpToolCallProgressNotification } from "./generated/v2/McpToolCallProgressNotification";
import type { PermissionsRequestApprovalParams } from "./generated/v2/PermissionsRequestApprovalParams";
import type { PermissionsRequestApprovalResponse } from "./generated/v2/PermissionsRequestApprovalResponse";
import type { RateLimitSnapshot } from "./generated/v2/RateLimitSnapshot";
import type { RateLimitWindow } from "./generated/v2/RateLimitWindow";
import type { ReasoningSummaryTextDeltaNotification } from "./generated/v2/ReasoningSummaryTextDeltaNotification";
import type { ThreadItem } from "./generated/v2/ThreadItem";
import type { ThreadTokenUsageUpdatedNotification } from "./generated/v2/ThreadTokenUsageUpdatedNotification";
import type { ToolRequestUserInputParams } from "./generated/v2/ToolRequestUserInputParams";
import type { ToolRequestUserInputResponse } from "./generated/v2/ToolRequestUserInputResponse";
import type { TurnCompletedNotification } from "./generated/v2/TurnCompletedNotification";
import type { TurnError } from "./generated/v2/TurnError";
import type { TurnPlanUpdatedNotification } from "./generated/v2/TurnPlanUpdatedNotification";
import { type ServerReply, unknownMethod } from "./rpc";
import { KIVOBOT_SERVER } from "./thread-config";

export type ApprovalDecision = "allow" | "allow_always" | "deny";

/** A server request that waits for the user. */
export type PendingRequest =
  | { kind: "command"; id: RequestId }
  | { kind: "file_change"; id: RequestId }
  | { kind: "permissions"; id: RequestId; params: PermissionsRequestApprovalParams }
  | { kind: "question"; id: RequestId; questionIds: string[] };

/** What to do with a server request. */
export interface ServerRequestOutcome {
  events: EngineEvent[];
  /** Answer the engine now, without the user. */
  reply?: ServerReply;
  /** Wait for the user. The key is the event's requestId. */
  pending?: { requestId: string; request: PendingRequest };
}

type Turn = TurnCompletedNotification["turn"];
type CommandItem = Extract<ThreadItem, { type: "commandExecution" }>;
type FileChangeItem = Extract<ThreadItem, { type: "fileChange" }>;
type McpItem = Extract<ThreadItem, { type: "mcpToolCall" }>;

/** The requestId KivoBot uses for a Codex server request. */
export function requestIdFor(id: RequestId): string {
  return `codex-${id}`;
}

/** Codex calls a limit close from this share of a window used. */
export const CLOSE_PERCENT = 80;

/** The figures of one snapshot, for the usage summary: each window and the overall state. */
function limitsEvent(limits: RateLimitSnapshot, windows: RateLimitWindow[]): EngineEvent {
  const used = (w: RateLimitWindow) => Math.min(100, Math.max(0, w.usedPercent));
  const iso = (t: number | null) =>
    typeof t === "number" ? new Date(t * 1000).toISOString() : null;
  const top = Math.max(0, ...windows.map(used));
  const state =
    limits.rateLimitReachedType !== null || top >= 100
      ? "reached"
      : top >= CLOSE_PERCENT
        ? "close"
        : "ok";
  // The window that binds: the fullest one, and of those the one that resets last.
  const binding = windows
    .filter((w) => used(w) === top)
    .sort((a, b) => (b.resetsAt ?? 0) - (a.resetsAt ?? 0))[0];
  return {
    type: "limits",
    limits: {
      state,
      resetsAt: state === "ok" || !binding ? null : iso(binding.resetsAt),
      windows: windows.map((w) => ({
        windowMinutes:
          typeof w.windowDurationMins === "number" && w.windowDurationMins > 0
            ? Math.round(w.windowDurationMins)
            : null,
        usedPercent: used(w),
        resetsAt: iso(w.resetsAt),
      })),
    },
  };
}

export class CodexMapper {
  /** Items started in this turn, by item id. */
  private readonly items = new Map<string, ThreadItem>();
  /** Output read so far for each command, by item id. */
  private readonly output = new Map<string, string>();
  /** The last summary part seen for each reasoning item. */
  private readonly summaryPart = new Map<string, number>();
  /**
   * Agent messages Codex marks as commentary, such as "I'll list the files first" (T52b).
   * They show as the run's reasoning, not as part of the reply. Codex sets the phase when
   * the message starts, and it is read again when the message completes: a message that
   * ends as an answer is the reply.
   */
  private readonly commentary = new Set<string>();
  /** Reply text went out in this turn. */
  private replied = false;
  /**
   * The last commentary text of this turn. A turn that completes with no reply sends it as
   * the reply, so an answer Codex marked as commentary is never hidden.
   */
  private lastCommentary = "";
  private usage = { input: 0, output: 0, seen: false };
  private lastError: TurnError | null = null;
  private limitReached = false;

  /** Maps one message from the transcript or the wire. Responses map to nothing. */
  map(msg: unknown): EngineEvent[] {
    if (typeof msg !== "object" || msg === null) return [];
    const m = msg as { id?: RequestId; method?: unknown; params?: unknown };
    if (typeof m.method !== "string") return [];
    if (m.id !== undefined && m.id !== null)
      return this.serverRequest(m.id, m.method, m.params).events;
    return this.notification(m.method, m.params);
  }

  notification(method: string, params: unknown): EngineEvent[] {
    switch (method) {
      case "item/started":
        return this.itemStarted((params as ItemStartedNotification).item);
      case "item/completed":
        return this.itemCompleted((params as ItemCompletedNotification).item);
      case "item/agentMessage/delta": {
        const p = params as AgentMessageDeltaNotification;
        if (!p.delta) return [];
        if (this.commentary.has(p.itemId)) return [{ type: "reasoning_delta", text: p.delta }];
        this.replied = true;
        return [{ type: "text_delta", text: p.delta }];
      }
      case "item/reasoning/summaryTextDelta":
        return this.reasoningDelta(params as ReasoningSummaryTextDeltaNotification);
      case "item/commandExecution/outputDelta": {
        const p = params as CommandExecutionOutputDeltaNotification;
        if (!p.delta) return [];
        this.output.set(p.itemId, (this.output.get(p.itemId) ?? "") + p.delta);
        return [{ type: "tool_output", callId: p.itemId, append: p.delta }];
      }
      case "item/fileChange/patchUpdated": {
        const p = params as FileChangePatchUpdatedNotification;
        const item = this.items.get(p.itemId);
        if (item?.type === "fileChange") item.changes = p.changes;
        return [];
      }
      case "item/mcpToolCall/progress": {
        const p = params as McpToolCallProgressNotification;
        return p.message
          ? [{ type: "tool_output", callId: p.itemId, append: `${p.message}\n` }]
          : [];
      }
      case "turn/plan/updated":
        return [{ type: "plan", steps: planSteps(params as TurnPlanUpdatedNotification) }];
      case "thread/tokenUsage/updated": {
        // `last` is one model request. Their sum is the turn.
        const last = (params as ThreadTokenUsageUpdatedNotification).tokenUsage.last;
        this.usage.input += last.inputTokens;
        this.usage.output += last.outputTokens;
        this.usage.seen = true;
        return [];
      }
      case "account/rateLimits/updated":
        return this.rateLimits(params as AccountRateLimitsUpdatedNotification);
      case "error": {
        const p = params as ErrorNotification;
        if (!p.willRetry) this.lastError = p.error;
        return [];
      }
      case "turn/completed":
        return this.turnCompleted((params as TurnCompletedNotification).turn);
      default:
        // turn/started, thread/status/changed, serverRequest/resolved, mcpServer/startupStatus,
        // turn/diff/updated, raw reasoning text, and anything newer: nothing to show.
        return [];
    }
  }

  serverRequest(id: RequestId, method: string, params: unknown): ServerRequestOutcome {
    const requestId = requestIdFor(id);
    switch (method as ServerRequest["method"]) {
      case "item/commandExecution/requestApproval": {
        const p = params as CommandExecutionRequestApprovalParams;
        return {
          events: [commandApproval(requestId, p)],
          pending: { requestId, request: { kind: "command", id } },
        };
      }
      case "item/fileChange/requestApproval": {
        const p = params as FileChangeRequestApprovalParams;
        const item = this.items.get(p.itemId);
        const changes = item?.type === "fileChange" ? item.changes : [];
        return {
          events: [fileApproval(requestId, p, changes)],
          pending: { requestId, request: { kind: "file_change", id } },
        };
      }
      case "item/permissions/requestApproval": {
        const p = params as PermissionsRequestApprovalParams;
        return {
          events: [permissionsApproval(requestId, p)],
          pending: { requestId, request: { kind: "permissions", id, params: p } },
        };
      }
      case "item/tool/requestUserInput": {
        const p = params as ToolRequestUserInputParams;
        return {
          events: [
            {
              type: "question_request",
              requestId,
              questions: p.questions.map((q) => ({
                id: q.id,
                text:
                  q.header && q.header !== q.question ? `${q.header}: ${q.question}` : q.question,
                options: (q.options ?? []).map((o) => o.label),
                multi: false,
              })),
            },
          ],
          pending: {
            requestId,
            request: { kind: "question", id, questionIds: p.questions.map((q) => q.id) },
          },
        };
      }
      case "mcpServer/elicitation/request":
        return {
          events: [],
          reply: { result: elicitationAnswer(params as McpServerElicitationRequestParams) },
        };
      default:
        // Dynamic tools, token refresh, attestation, and the old v1 approvals: KivoBot uses none.
        return { events: [], reply: unknownMethod(method) };
    }
  }

  /** Ends the turn when the engine went away before `turn/completed`. */
  abandon(
    status: "interrupted" | "failed",
    error?: { code: string; message: string },
  ): EngineEvent[] {
    const events: EngineEvent[] = [];
    for (const item of this.items.values()) {
      const callId = toolCallId(item);
      if (callId) events.push({ type: "tool_end", callId, status: "failed" });
    }
    events.push(...this.usageEvent());
    events.push(error ? { type: "turn_end", status, error } : { type: "turn_end", status });
    this.reset();
    return events;
  }

  private itemStarted(item: ThreadItem): EngineEvent[] {
    this.items.set(item.id, structuredClone(item));
    if (item.type === "agentMessage" && item.phase === "commentary") this.commentary.add(item.id);
    const start = toolStart(item);
    return start ? [start] : [];
  }

  private itemCompleted(item: ThreadItem): EngineEvent[] {
    const started = this.items.get(item.id);
    this.items.delete(item.id);
    const events: EngineEvent[] = [];
    switch (item.type) {
      case "agentMessage": {
        // The phase as the message ends counts. A message that started as commentary and
        // ends as an answer is the reply; one that streamed as the reply stays the reply.
        const startedAsCommentary = this.commentary.delete(item.id);
        const streamedAsReply = started?.type === "agentMessage" && !startedAsCommentary;
        if (item.phase === "commentary" && !streamedAsReply) {
          if (item.text) {
            this.lastCommentary = item.text;
            events.push({ type: "reasoning_done", text: item.text });
          }
        } else {
          if (item.text) this.replied = true;
          events.push({ type: "text_done", text: item.text });
        }
        break;
      }
      case "reasoning": {
        this.summaryPart.delete(item.id);
        const text = item.summary.join("\n\n");
        if (text) events.push({ type: "reasoning_done", text });
        break;
      }
      default: {
        if (!toolCallId(item)) break;
        // A tool that ends without having started, such as a declined command.
        if (!started) {
          const start = toolStart(item);
          if (start) events.push(start);
        }
        events.push(this.toolEnd(item, started));
      }
    }
    return events;
  }

  private toolEnd(item: ThreadItem, started: ThreadItem | undefined): EngineEvent {
    switch (item.type) {
      case "commandExecution": {
        const output = item.aggregatedOutput ?? this.output.get(item.id) ?? undefined;
        this.output.delete(item.id);
        const status =
          item.status === "declined"
            ? "denied"
            : item.status === "failed" || (item.exitCode !== null && item.exitCode !== 0)
              ? "failed"
              : "completed";
        return withOptional({ type: "tool_end", callId: item.id, status }, { output });
      }
      case "fileChange": {
        const changes = item.changes.length > 0 ? item.changes : startedChanges(started);
        const status =
          item.status === "declined" ? "denied" : item.status === "failed" ? "failed" : "completed";
        const diff = unifiedDiff(changes);
        return withOptional(
          { type: "tool_end", callId: item.id, status },
          { diff: diff || undefined },
        );
      }
      case "mcpToolCall":
        return withOptional(
          {
            type: "tool_end",
            callId: item.id,
            status: item.status === "failed" ? "failed" : "completed",
          },
          { output: mcpOutput(item) },
        );
      case "dynamicToolCall":
        return {
          type: "tool_end",
          callId: item.id,
          status: item.status === "failed" || item.success === false ? "failed" : "completed",
        };
      case "collabAgentToolCall":
        return {
          type: "tool_end",
          callId: item.id,
          status: item.status === "failed" ? "failed" : "completed",
        };
      default:
        return { type: "tool_end", callId: item.id, status: "completed" };
    }
  }

  private reasoningDelta(p: ReasoningSummaryTextDeltaNotification): EngineEvent[] {
    if (!p.delta) return [];
    const previous = this.summaryPart.get(p.itemId);
    this.summaryPart.set(p.itemId, p.summaryIndex);
    const gap = previous !== undefined && previous !== p.summaryIndex ? "\n\n" : "";
    return [{ type: "reasoning_delta", text: gap + p.delta }];
  }

  private rateLimits(p: AccountRateLimitsUpdatedNotification): EngineEvent[] {
    const limits = p.rateLimits;
    const windows = [limits.primary, limits.secondary].filter((w) => w !== null);
    const notice = this.reachedNotice(limits, windows);
    // The summary shows Codex's own limit only: no id, or "codex". Updates are sparse; the
    // daemon merges them per connection, window by window.
    const own =
      limits.limitId === null || limits.limitId === undefined || limits.limitId === "codex";
    return own ? [limitsEvent(limits, windows), ...notice] : notice;
  }

  private reachedNotice(limits: RateLimitSnapshot, windows: RateLimitWindow[]): EngineEvent[] {
    const full = windows.filter((w) => w.usedPercent >= 100);
    const reached = limits.rateLimitReachedType !== null || full.length > 0;
    // Say it once, when the limit is first reached.
    if (!reached) {
      this.limitReached = false;
      return [];
    }
    if (this.limitReached) return [];
    this.limitReached = true;
    const resets = (full.length > 0 ? full : windows)
      .map((w) => w.resetsAt)
      .filter((t): t is number => typeof t === "number")
      .sort((a, b) => b - a)[0];
    return [
      withOptional(
        { type: "rate_limit", message: "Codex usage limit reached." },
        { resetsAt: resets === undefined ? undefined : new Date(resets * 1000).toISOString() },
      ),
    ];
  }

  private turnCompleted(turn: Turn): EngineEvent[] {
    const events: EngineEvent[] = [];
    // Tools still open when the turn ended did not finish.
    for (const item of this.items.values()) {
      const callId = toolCallId(item);
      if (callId) events.push({ type: "tool_end", callId, status: "failed" });
    }
    // A turn that completes with commentary only: its last commentary is the answer.
    if (turn.status === "completed" && !this.replied && this.lastCommentary) {
      events.push({ type: "text_done", text: this.lastCommentary });
    }
    events.push(...this.usageEvent());
    if (turn.status === "completed") events.push({ type: "turn_end", status: "completed" });
    else if (turn.status === "interrupted")
      events.push({ type: "turn_end", status: "interrupted" });
    else
      events.push({
        type: "turn_end",
        status: "failed",
        error: turnError(turn.error ?? this.lastError),
      });
    this.reset();
    return events;
  }

  private usageEvent(): EngineEvent[] {
    if (!this.usage.seen) return [];
    return [{ type: "usage", inputTokens: this.usage.input, outputTokens: this.usage.output }];
  }

  private reset(): void {
    this.items.clear();
    this.output.clear();
    this.summaryPart.clear();
    this.commentary.clear();
    this.replied = false;
    this.lastCommentary = "";
    this.usage = { input: 0, output: 0, seen: false };
    this.lastError = null;
  }
}

/** A replay mapper for `replay()` from engine-kit. */
export function replayMapper(): { map(msg: unknown, line: TranscriptLine): EngineEvent[] } {
  const mapper = new CodexMapper();
  return { map: (msg) => mapper.map(msg) };
}

// ---- Answers to the engine ----

/** The reply to a command or file-change approval. */
export function approvalReply(request: PendingRequest, decision: ApprovalDecision): ServerReply {
  switch (request.kind) {
    case "command":
    case "file_change": {
      const answer =
        decision === "allow"
          ? "accept"
          : decision === "allow_always"
            ? "acceptForSession"
            : "decline";
      const result: CommandExecutionRequestApprovalResponse | FileChangeRequestApprovalResponse = {
        decision: answer,
      };
      return { result };
    }
    case "permissions": {
      const asked = request.params.permissions;
      const result: PermissionsRequestApprovalResponse =
        decision === "deny"
          ? { permissions: {}, scope: "turn" }
          : {
              permissions: {
                ...(asked.network ? { network: asked.network } : {}),
                ...(asked.fileSystem ? { fileSystem: asked.fileSystem } : {}),
              },
              scope: decision === "allow_always" ? "session" : "turn",
            };
      return { result };
    }
    case "question":
      throw new Error("approvalReply: this request is a question");
  }
}

/** The reply to `item/tool/requestUserInput`. */
export function questionReply(
  request: PendingRequest,
  answers: Record<string, string[]>,
): ServerReply {
  if (request.kind !== "question") throw new Error("questionReply: this request is not a question");
  const result: ToolRequestUserInputResponse = { answers: {} };
  for (const id of request.questionIds) result.answers[id] = { answers: answers[id] ?? [] };
  return { result };
}

/**
 * KivoBot's own tools never raise a card (4.7). `default_tools_approval_mode = "approve"` on the
 * kivobot server keeps Codex from asking. If it asks anyway, the answer is yes for a KivoBot
 * tool, and no for anything else.
 */
export function elicitationAnswer(
  p: McpServerElicitationRequestParams,
): McpServerElicitationRequestResponse {
  const meta = p._meta as { codex_approval_kind?: unknown } | null;
  const toolCall = p.mode === "form" && meta?.codex_approval_kind === "mcp_tool_call";
  if (p.serverName === KIVOBOT_SERVER && toolCall)
    return { action: "accept", content: {}, _meta: null };
  return { action: "decline", content: null, _meta: null };
}

// ---- Items to events ----

function toolStart(item: ThreadItem): EngineEvent | null {
  switch (item.type) {
    case "commandExecution":
      return {
        type: "tool_start",
        callId: item.id,
        toolKind: "shell",
        title: shownCommand(item),
        input: { command: item.command, cwd: item.cwd },
      };
    case "fileChange":
      return {
        type: "tool_start",
        callId: item.id,
        toolKind: fileKind(item.changes),
        title: item.changes.map((c) => c.path).join(", ") || "File change",
        input: { changes: item.changes.map((c) => ({ path: c.path, kind: c.kind.type })) },
      };
    case "mcpToolCall":
      return {
        type: "tool_start",
        callId: item.id,
        toolKind: "mcp",
        title: `${item.server}.${item.tool}`,
        input: item.arguments,
      };
    case "dynamicToolCall":
      return {
        type: "tool_start",
        callId: item.id,
        toolKind: "other",
        title: item.namespace ? `${item.namespace}.${item.tool}` : item.tool,
        input: item.arguments,
      };
    case "webSearch":
      return {
        type: "tool_start",
        callId: item.id,
        toolKind: "web_search",
        title: item.query,
        input: { query: item.query },
      };
    case "imageView":
      return {
        type: "tool_start",
        callId: item.id,
        toolKind: "file_read",
        title: item.path,
        input: { path: item.path },
      };
    case "collabAgentToolCall":
      return {
        type: "tool_start",
        callId: item.id,
        toolKind: "subagent",
        title: item.tool,
        input: { prompt: item.prompt, model: item.model },
      };
    default:
      return null;
  }
}

/** The id of a tool item, or null for an item that is not a tool. */
function toolCallId(item: ThreadItem): string | null {
  switch (item.type) {
    case "commandExecution":
    case "fileChange":
    case "mcpToolCall":
    case "dynamicToolCall":
    case "webSearch":
    case "imageView":
    case "collabAgentToolCall":
      return item.id;
    default:
      return null;
  }
}

/** The command as the model wrote it, without the `/bin/zsh -lc` wrapper. */
function shownCommand(item: Pick<CommandItem, "command" | "commandActions">): string {
  const [only, ...rest] = item.commandActions ?? [];
  return only && rest.length === 0 ? only.command : item.command;
}

function fileKind(changes: FileUpdateChange[]): ToolKind {
  return changes.length > 0 && changes.every((c) => c.kind.type === "add")
    ? "file_write"
    : "file_edit";
}

function startedChanges(item: ThreadItem | undefined): FileUpdateChange[] {
  return item?.type === "fileChange" ? (item as FileChangeItem).changes : [];
}

/** One unified diff for all the files a change touches. */
export function unifiedDiff(changes: FileUpdateChange[]): string {
  return changes
    .map((c) => {
      if (/^(diff |--- )/.test(c.diff)) return c.diff;
      const from = c.kind.type === "add" ? "/dev/null" : `a/${c.path}`;
      const to =
        c.kind.type === "delete"
          ? "/dev/null"
          : `b/${c.kind.type === "update" && c.kind.move_path ? c.kind.move_path : c.path}`;
      return `--- ${from}\n+++ ${to}\n${c.diff}`;
    })
    .map((d) => (d.endsWith("\n") ? d : `${d}\n`))
    .join("");
}

function mcpOutput(item: McpItem): string | undefined {
  if (item.error) return item.error.message;
  const parts = (item.result?.content ?? []).map((c) => {
    const block = c as { type?: unknown; text?: unknown };
    return block.type === "text" && typeof block.text === "string" ? block.text : JSON.stringify(c);
  });
  return parts.length > 0 ? parts.join("\n") : undefined;
}

function planSteps(p: TurnPlanUpdatedNotification): PlanStep[] {
  return p.plan.map((s) => ({
    text: s.step,
    status: s.status === "completed" ? "done" : s.status === "inProgress" ? "active" : "pending",
  }));
}

// ---- Approvals ----
//
// `warning` is for what makes a request riskier: network access, or writes outside the
// folder. The model's own reason for asking is not a warning, so it is left out.

function commandApproval(requestId: string, p: CommandExecutionRequestApprovalParams): EngineEvent {
  const command = shownCommand({
    command: p.command ?? "",
    commandActions: p.commandActions ?? [],
  });
  const warnings: string[] = [];
  if (p.networkApprovalContext)
    warnings.push(`Needs network access to ${p.networkApprovalContext.host}.`);
  return withOptional(
    {
      type: "approval_request",
      requestId,
      callId: p.itemId,
      toolKind: "shell",
      title: p.kind === "writeStdin" ? "Type into a running command" : "Run a command",
      detail: command,
      canAlwaysAllow: true,
    },
    { warning: warnings.join(" ") || undefined },
  );
}

function fileApproval(
  requestId: string,
  p: FileChangeRequestApprovalParams,
  changes: FileUpdateChange[],
): EngineEvent {
  const warnings: string[] = [];
  if (p.grantRoot) warnings.push(`Asks to write anywhere under ${p.grantRoot}.`);
  return withOptional(
    {
      type: "approval_request",
      requestId,
      callId: p.itemId,
      toolKind: fileKind(changes),
      title: changes.length === 1 ? "Change a file" : "Change files",
      detail: changes.map((c) => c.path).join("\n") || (p.grantRoot ?? ""),
      canAlwaysAllow: true,
    },
    { warning: warnings.join(" ") || undefined },
  );
}

function permissionsApproval(requestId: string, p: PermissionsRequestApprovalParams): EngineEvent {
  const lines: string[] = [];
  if (p.permissions.network?.enabled) lines.push("Network access");
  for (const path of p.permissions.fileSystem?.write ?? []) lines.push(`Write: ${path}`);
  for (const path of p.permissions.fileSystem?.read ?? []) lines.push(`Read: ${path}`);
  return {
    type: "approval_request",
    requestId,
    callId: p.itemId,
    toolKind: "other",
    title: "Allow more access",
    detail: lines.join("\n") || "More access",
    canAlwaysAllow: true,
  };
}

// ---- Errors ----

function turnError(error: TurnError | null): { code: string; message: string } {
  if (!error) return { code: "engine_error", message: "The turn failed." };
  return { code: errorCode(error.codexErrorInfo), message: error.message };
}

function errorCode(info: TurnError["codexErrorInfo"]): string {
  if (info === null) return "engine_error";
  const name = typeof info === "string" ? info : (Object.keys(info)[0] ?? "");
  switch (name) {
    case "usageLimitExceeded":
    case "rateLimitExceeded":
      return "rate_limited";
    case "unauthorized":
      return "needs_sign_in";
    case "contextWindowExceeded":
      return "context_full";
    case "modelNotFound":
      return "model_not_found";
    default:
      return "engine_error";
  }
}

/** Adds the optional fields that have a value, so events hold no `undefined` keys. */
function withOptional<T extends EngineEvent>(
  event: T,
  optional: Partial<Record<string, unknown>>,
): T {
  const out: Record<string, unknown> = { ...event };
  for (const [key, value] of Object.entries(optional)) if (value !== undefined) out[key] = value;
  return out as T;
}
