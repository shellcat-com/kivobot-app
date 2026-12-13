// Maps the Agent SDK's messages to EngineEvent. This is the one mapping file of this adapter
// (master plan 4.4, rule 6). The replay tests in map.test.ts run every Claude transcript through it.
//
// The mapper keeps state for one session: the text and thinking blocks of the message being
// streamed, the tool calls that are open, and the running cost. The session calls `map` for
// every SDK message and `markDenied` when the user denies a tool call.

import type { LimitState, PlanStep, ToolKind } from "@kivobot/contracts";
import type { EngineEvent } from "@kivobot/engine-kit";

/** The name KivoBot's MCP server has inside Claude Code. */
export const KIVOBOT_SERVER = "kivobot";

/** Claude's own question tool. It becomes a question card, not a tool call. */
export const QUESTION_TOOL = "AskUserQuestion";

/**
 * Tools that load other tools or ask the user. They are plumbing, not work, so they get no
 * tool row in the chat.
 */
const HIDDEN_TOOLS = new Set([QUESTION_TOOL, "ToolSearch"]);

export interface ClaudeMapperOptions {
  /** The bot's folder. Paths inside it are shown relative to it in titles. */
  cwd?: string;
  /** The time now, in milliseconds. Tests pass a fixed one. */
  now?: () => number;
}

type Json = Record<string, unknown>;

type OpenBlock = { kind: "text" | "thinking"; text: string };

export class ClaudeEventMapper {
  private readonly cwd: string | undefined;
  private sessionId: string | null = null;
  /** The model the last `system/init` named. */
  private model: string | null = null;
  /** Content blocks of the message being streamed, by index. */
  private blocks = new Map<number, OpenBlock>();
  /** Message ids whose text arrived as stream deltas, so the full message adds nothing. */
  private streamed = new Set<string>();
  /** Tool calls started and not ended yet: call id to tool name. */
  private openTools = new Map<string, string>();
  /** Tool calls that get no row (see HIDDEN_TOOLS). */
  private hiddenTools = new Set<string>();
  private denied = new Set<string>();
  /** The SDK reports cost summed over the whole session. This is the sum at the last turn end. */
  private costSoFar = 0;
  private interruptRequested = false;
  private lastError: string | null = null;
  /** The last state of each limit window Claude reports (`rateLimitType`), by window. */
  private limitStates = new Map<string, { state: LimitState; resetsAt: string | null }>();
  private readonly now: () => number;

  constructor(options: ClaudeMapperOptions = {}) {
    this.cwd = options.cwd;
    this.now = options.now ?? Date.now;
  }

  /** The session id from the last init message, or null before the first one. */
  engineSessionId(): string | null {
    return this.sessionId;
  }

  /** The user denied this tool call. Its end is reported as `denied`. */
  markDenied(callId: string): void {
    this.denied.add(callId);
  }

  /** KivoBot asked Claude to stop the turn. The turn's error result then means "interrupted". */
  markInterruptRequested(): void {
    this.interruptRequested = true;
  }

  /**
   * A rate-limit event always reports the limit state for the usage summary, and becomes a
   * notice too when the limit is near or reached. Claude reports each window on its own
   * (`rateLimitType`), so the state shown is the worst window not yet reset: an "allowed" for
   * one window does not clear another's warning. Only the state and the reset time are kept:
   * no usage figures or plan details.
   */
  private mapRateLimit(info: unknown): EngineEvent[] {
    if (
      !isObject(info) ||
      typeof info.status !== "string" ||
      !Object.hasOwn(LIMIT_STATES, info.status)
    )
      return [];
    const state = LIMIT_STATES[info.status as keyof typeof LIMIT_STATES];
    const resetsAt = resetTime(info.resetsAt);
    const window = typeof info.rateLimitType === "string" ? info.rateLimitType : "";
    this.limitStates.set(window, { state, resetsAt: resetsAt ?? null });
    const now = this.now();
    let worst: { state: LimitState; resetsAt: string | null } = { state: "ok", resetsAt: null };
    for (const [key, entry] of this.limitStates) {
      if (entry.resetsAt !== null && Date.parse(entry.resetsAt) <= now) {
        this.limitStates.delete(key);
        continue;
      }
      const rank = LIMIT_RANK[entry.state] - LIMIT_RANK[worst.state];
      const later = (entry.resetsAt ?? "") > (worst.resetsAt ?? "");
      if (entry.state !== "ok" && (rank > 0 || (rank === 0 && later))) worst = entry;
    }
    const report: EngineEvent = {
      type: "limits",
      limits: { state: worst.state, resetsAt: worst.resetsAt, windows: [] },
    };
    if (state === "ok") return [report];
    const message =
      state === "reached" ? "Claude's usage limit is reached." : "Claude's usage limit is close.";
    return [report, { type: "rate_limit", message, ...(resetsAt ? { resetsAt } : {}) }];
  }

  /** Maps one SDK message. Returns the events it produces, often none. */
  map(msg: unknown): EngineEvent[] {
    if (!isObject(msg)) return [];
    // Messages from inside a subagent: the subagent's own tool row stands for them.
    if (typeof msg.parent_tool_use_id === "string") return [];
    switch (msg.type) {
      case "system":
        return this.mapSystem(msg);
      case "stream_event":
        return this.mapStreamEvent(msg);
      case "assistant":
        return this.mapAssistant(msg);
      case "user":
        return this.mapUser(msg);
      case "rate_limit_event":
        return this.mapRateLimit(msg.rate_limit_info);
      case "result":
        return this.mapResult(msg);
      default:
        return [];
    }
  }

  /**
   * Ends the turn when the engine stopped without a result message: it crashed, or the
   * session was closed. Open tool calls end as failed.
   */
  endWithoutResult(status: "interrupted" | "failed", error?: { code: string; message: string }) {
    const events: EngineEvent[] = [...this.closeBlocks()];
    for (const callId of this.openTools.keys()) {
      events.push({ type: "tool_end", callId, status: "failed" });
    }
    this.resetTurn();
    events.push(error ? { type: "turn_end", status, error } : { type: "turn_end", status });
    return events;
  }

  private mapSystem(msg: Json): EngineEvent[] {
    if (msg.subtype !== "init" || typeof msg.session_id !== "string") return [];
    // The init message names the real model, also when the bot asked for an alias such as
    // `default` or `opus`.
    const model =
      typeof msg.model === "string" && msg.model.trim() !== "" ? msg.model.trim() : null;
    if (msg.session_id === this.sessionId && model === this.model) return [];
    this.sessionId = msg.session_id;
    this.model = model;
    return [
      model
        ? { type: "session", engineSessionId: msg.session_id, model }
        : { type: "session", engineSessionId: msg.session_id },
    ];
  }

  private mapStreamEvent(msg: Json): EngineEvent[] {
    const event = msg.event;
    if (!isObject(event)) return [];
    const index = typeof event.index === "number" ? event.index : -1;
    switch (event.type) {
      case "message_start": {
        this.blocks.clear();
        const id = isObject(event.message) ? event.message.id : undefined;
        if (typeof id === "string") this.streamed.add(id);
        return [];
      }
      case "content_block_start": {
        const block = event.content_block;
        if (!isObject(block)) return [];
        if (block.type === "text") this.blocks.set(index, { kind: "text", text: "" });
        if (block.type === "thinking") this.blocks.set(index, { kind: "thinking", text: "" });
        return [];
      }
      case "content_block_delta": {
        const delta = event.delta;
        const block = this.blocks.get(index);
        if (!isObject(delta) || !block) return [];
        if (delta.type === "text_delta" && typeof delta.text === "string" && delta.text) {
          block.text += delta.text;
          return [{ type: "text_delta", text: delta.text }];
        }
        if (
          delta.type === "thinking_delta" &&
          typeof delta.thinking === "string" &&
          delta.thinking
        ) {
          block.text += delta.thinking;
          return [{ type: "reasoning_delta", text: delta.thinking }];
        }
        return [];
      }
      case "content_block_stop": {
        const block = this.blocks.get(index);
        if (!block) return [];
        this.blocks.delete(index);
        return doneEvent(block);
      }
      default:
        return [];
    }
  }

  private mapAssistant(msg: Json): EngineEvent[] {
    const message = msg.message;
    if (!isObject(message) || !Array.isArray(message.content)) return [];
    const events: EngineEvent[] = [];
    const wasStreamed = typeof message.id === "string" && this.streamed.has(message.id);
    if (msg.error === "rate_limit") {
      events.push({ type: "rate_limit", message: "Claude's usage limit is reached." });
    }
    if (typeof msg.error === "string") this.lastError = msg.error;
    for (const block of message.content) {
      if (!isObject(block)) continue;
      if (block.type === "text" && typeof block.text === "string" && block.text && !wasStreamed) {
        events.push(
          { type: "text_delta", text: block.text },
          { type: "text_done", text: block.text },
        );
      } else if (
        block.type === "thinking" &&
        typeof block.thinking === "string" &&
        block.thinking &&
        !wasStreamed
      ) {
        events.push(
          { type: "reasoning_delta", text: block.thinking },
          { type: "reasoning_done", text: block.thinking },
        );
      } else if (block.type === "tool_use" && typeof block.id === "string") {
        events.push(...this.startTool(block.id, String(block.name ?? ""), block.input));
      }
    }
    return events;
  }

  private startTool(callId: string, name: string, input: unknown): EngineEvent[] {
    if (this.openTools.has(callId) || this.hiddenTools.has(callId)) return [];
    if (HIDDEN_TOOLS.has(name)) {
      this.hiddenTools.add(callId);
      return [];
    }
    this.openTools.set(callId, name);
    const events: EngineEvent[] = [
      {
        type: "tool_start",
        callId,
        toolKind: toolKind(name),
        title: toolTitle(name, input, this.cwd),
        input,
      },
    ];
    const steps = planSteps(name, input);
    if (steps) events.push({ type: "plan", steps });
    return events;
  }

  private mapUser(msg: Json): EngineEvent[] {
    const message = msg.message;
    if (!isObject(message) || !Array.isArray(message.content)) return [];
    const events: EngineEvent[] = [];
    for (const block of message.content) {
      if (!isObject(block) || block.type !== "tool_result") continue;
      const callId = block.tool_use_id;
      if (typeof callId !== "string") continue;
      if (this.hiddenTools.delete(callId)) continue;
      const name = this.openTools.get(callId);
      if (name === undefined) continue;
      this.openTools.delete(callId);
      const status = this.denied.delete(callId)
        ? "denied"
        : block.is_error === true
          ? "failed"
          : "completed";
      const output = resultText(block.content);
      const diff = status === "completed" ? diffOf(msg.tool_use_result, this.cwd) : undefined;
      events.push({
        type: "tool_end",
        callId,
        status,
        ...(output !== undefined ? { output } : {}),
        ...(diff !== undefined ? { diff } : {}),
      });
    }
    return events;
  }

  private mapResult(msg: Json): EngineEvent[] {
    const events: EngineEvent[] = [...this.closeBlocks()];
    const usage = usageOf(msg.usage);
    const total = typeof msg.total_cost_usd === "number" ? msg.total_cost_usd : undefined;
    let costUsd: number | undefined;
    if (total !== undefined) {
      costUsd = Math.max(0, total - this.costSoFar);
      this.costSoFar = total;
    }
    if (usage || costUsd !== undefined) {
      events.push({ type: "usage", ...usage, ...(costUsd !== undefined ? { costUsd } : {}) });
    }
    for (const callId of this.openTools.keys()) {
      events.push({ type: "tool_end", callId, status: "failed" });
    }
    const interrupted = this.interruptRequested;
    const lastError = this.lastError;
    this.resetTurn();
    if (msg.subtype === "success" && msg.is_error !== true) {
      events.push({ type: "turn_end", status: "completed" });
    } else if (interrupted && msg.subtype === "error_during_execution") {
      // Claude Code reports a turn stopped by interrupt() as error_during_execution.
      events.push({ type: "turn_end", status: "interrupted" });
    } else {
      events.push({ type: "turn_end", status: "failed", error: resultError(msg, lastError) });
    }
    return events;
  }

  private closeBlocks(): EngineEvent[] {
    const events: EngineEvent[] = [];
    for (const block of this.blocks.values()) events.push(...doneEvent(block));
    this.blocks.clear();
    return events;
  }

  private resetTurn(): void {
    this.blocks.clear();
    this.streamed.clear();
    this.openTools.clear();
    this.hiddenTools.clear();
    this.denied.clear();
    this.interruptRequested = false;
    this.lastError = null;
  }
}

// ---- The init message: only KivoBot's MCP server ----

/**
 * Counts what a `system/init` message lists besides KivoBot's own MCP server: other servers,
 * and `mcp__` tools from other servers. A bot must see 0 of each. Only counts leave this
 * function, so a caller cannot log the names of the account's connectors by mistake.
 */
export function foreignMcp(msg: unknown): { servers: number; tools: number } {
  if (!isObject(msg) || msg.type !== "system" || msg.subtype !== "init") {
    return { servers: 0, tools: 0 };
  }
  const servers = Array.isArray(msg.mcp_servers)
    ? msg.mcp_servers.filter((s) => !isObject(s) || s.name !== KIVOBOT_SERVER).length
    : 0;
  const tools = Array.isArray(msg.tools)
    ? msg.tools.filter(
        (t) =>
          typeof t === "string" &&
          t.startsWith("mcp__") &&
          !t.startsWith(`mcp__${KIVOBOT_SERVER}__`),
      ).length
    : 0;
  return { servers, tools };
}

// ---- Cards: what arrives through canUseTool ----

/** What `canUseTool` hands over besides the tool name and input. */
export interface PermissionAsk {
  toolUseID?: string;
  suggestions?: unknown[];
  decisionReason?: string;
  blockedPath?: string;
}

/** The approval card for a tool call that Claude asks about. */
export function approvalRequest(
  requestId: string,
  toolName: string,
  input: unknown,
  ask: PermissionAsk,
  cwd?: string,
): Extract<EngineEvent, { type: "approval_request" }> {
  const warning = ask.blockedPath
    ? `Outside the bot's folder: ${ask.blockedPath}`
    : ask.decisionReason || undefined;
  return {
    type: "approval_request",
    requestId,
    callId: ask.toolUseID ?? null,
    toolKind: toolKind(toolName),
    title: toolTitle(toolName, input, cwd),
    detail: toolDetail(toolName, input),
    ...(warning ? { warning } : {}),
    canAlwaysAllow: Array.isArray(ask.suggestions) && ask.suggestions.length > 0,
  };
}

/** One question of an AskUserQuestion call, as Claude sends it. */
interface ClaudeQuestion {
  question: string;
  options: string[];
  multi: boolean;
}

function claudeQuestions(input: unknown): ClaudeQuestion[] {
  if (!isObject(input) || !Array.isArray(input.questions)) return [];
  const out: ClaudeQuestion[] = [];
  for (const q of input.questions) {
    if (!isObject(q) || typeof q.question !== "string") continue;
    const options = Array.isArray(q.options)
      ? q.options.flatMap((o) => (isObject(o) && typeof o.label === "string" ? [o.label] : []))
      : [];
    out.push({ question: q.question, options, multi: q.multiSelect === true });
  }
  return out;
}

/**
 * The question card for an AskUserQuestion call. Question ids are `q1`, `q2`, and so on, in
 * the order Claude asked them. Returns null when the input holds no question.
 */
export function questionRequest(
  requestId: string,
  input: unknown,
): Extract<EngineEvent, { type: "question_request" }> | null {
  const questions = claudeQuestions(input);
  if (questions.length === 0) return null;
  return {
    type: "question_request",
    requestId,
    questions: questions.map((q, i) => ({
      id: `q${i + 1}`,
      text: q.question,
      options: q.options,
      multi: q.multi,
    })),
  };
}

/**
 * The input to send back to Claude for answered questions: the original input plus `answers`,
 * keyed by question text. Several picks for one question are joined with ", ".
 */
export function answeredInput(input: unknown, answers: Record<string, string[]>): Json {
  const base = isObject(input) ? input : {};
  const out: Record<string, string> = {};
  claudeQuestions(input).forEach((q, i) => {
    const picked = answers[`q${i + 1}`];
    if (picked && picked.length > 0) out[q.question] = picked.join(", ");
  });
  return { ...base, answers: out };
}

// ---- Tools ----

const KIND_BY_TOOL: Record<string, ToolKind> = {
  Bash: "shell",
  BashOutput: "shell",
  KillBash: "shell",
  KillShell: "shell",
  Monitor: "shell",
  Read: "file_read",
  NotebookRead: "file_read",
  Edit: "file_edit",
  MultiEdit: "file_edit",
  NotebookEdit: "file_edit",
  Write: "file_write",
  Glob: "search",
  Grep: "search",
  LS: "search",
  WebFetch: "web_fetch",
  WebSearch: "web_search",
  Task: "subagent",
  Agent: "subagent",
  TodoWrite: "todo",
};

/** The ToolKind for a Claude tool name. Every `mcp__` tool is `mcp`. */
export function toolKind(name: string): ToolKind {
  if (name.startsWith("mcp__")) return "mcp";
  return KIND_BY_TOOL[name] ?? "other";
}

/** A short title for a tool call, in the words the chat shows. */
export function toolTitle(name: string, input: unknown, cwd?: string): string {
  const i = isObject(input) ? input : {};
  const str = (key: string): string | null => (typeof i[key] === "string" ? i[key] : null);
  const path = (key: string): string => shortPath(str(key) ?? "", cwd);
  switch (name) {
    case "Bash": {
      const command = str("command");
      return command ? `Run ${clip(oneLine(command), 80)}` : "Run a command";
    }
    case "Read":
    case "NotebookRead":
      return `Read ${path("file_path") || path("notebook_path")}`.trim();
    case "Edit":
    case "MultiEdit":
      return `Edit ${path("file_path")}`.trim();
    case "NotebookEdit":
      return `Edit ${path("notebook_path")}`.trim();
    case "Write":
      return `Write ${path("file_path")}`.trim();
    case "Glob":
      return `Find files ${clip(str("pattern") ?? "", 60)}`.trim();
    case "Grep":
      return `Search for ${clip(str("pattern") ?? "", 60)}`.trim();
    case "WebFetch":
      return `Fetch ${clip(str("url") ?? "", 80)}`.trim();
    case "WebSearch":
      return `Search the web for ${clip(str("query") ?? "", 60)}`.trim();
    case "Task":
    case "Agent":
      return `Subagent: ${clip(str("description") ?? "task", 60)}`;
    case "TodoWrite":
      return "Update the plan";
    default: {
      if (name.startsWith("mcp__")) {
        const [, server = "", ...rest] = name.split("__");
        const tool = rest.join("__");
        return server === KIVOBOT_SERVER ? `KivoBot: ${tool}` : `${server}: ${tool}`;
      }
      return name || "Tool";
    }
  }
}

/**
 * What an approval card shows as the exact thing to allow: the command, the path, or the URL.
 * Other tools show their input as JSON.
 */
export function toolDetail(name: string, input: unknown): string {
  const i = isObject(input) ? input : {};
  for (const key of ["command", "file_path", "notebook_path", "url", "pattern", "query"]) {
    const value = i[key];
    if (typeof value === "string" && value) return value;
  }
  try {
    return JSON.stringify(input ?? {}, null, 2);
  } catch {
    return name;
  }
}

function planSteps(name: string, input: unknown): PlanStep[] | null {
  if (name !== "TodoWrite" || !isObject(input) || !Array.isArray(input.todos)) return null;
  const steps: PlanStep[] = [];
  for (const todo of input.todos) {
    if (!isObject(todo) || typeof todo.content !== "string") continue;
    const status =
      todo.status === "completed" ? "done" : todo.status === "in_progress" ? "active" : "pending";
    steps.push({ text: todo.content, status });
  }
  return steps;
}

function resultText(content: unknown): string | undefined {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return undefined;
  const parts: string[] = [];
  for (const part of content) {
    if (isObject(part) && part.type === "text" && typeof part.text === "string") {
      parts.push(part.text);
    }
  }
  return parts.length > 0 ? parts.join("\n") : undefined;
}

/** A unified diff from the structured patch that Edit and Write report. */
export function diffOf(toolUseResult: unknown, cwd?: string): string | undefined {
  if (!isObject(toolUseResult)) return undefined;
  const patch = toolUseResult.structuredPatch;
  const file = toolUseResult.filePath;
  if (!Array.isArray(patch) || patch.length === 0 || typeof file !== "string") return undefined;
  const created = toolUseResult.type === "create";
  const name = shortPath(file, cwd).replace(/^\/+/, "");
  const lines = [`--- ${created ? "/dev/null" : `a/${name}`}`, `+++ b/${name}`];
  for (const hunk of patch) {
    if (!isObject(hunk) || !Array.isArray(hunk.lines)) continue;
    lines.push(
      `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
      ...hunk.lines.map(String),
    );
  }
  return `${lines.join("\n")}\n`;
}

// ---- Usage, limits, and the end of a turn ----

function usageOf(usage: unknown): { inputTokens?: number; outputTokens?: number } | null {
  if (!isObject(usage)) return null;
  const n = (key: string): number => (typeof usage[key] === "number" ? usage[key] : 0);
  const input = n("input_tokens") + n("cache_creation_input_tokens") + n("cache_read_input_tokens");
  const out: { inputTokens?: number; outputTokens?: number } = {};
  if (typeof usage.input_tokens === "number") out.inputTokens = input;
  if (typeof usage.output_tokens === "number") out.outputTokens = usage.output_tokens;
  return Object.keys(out).length > 0 ? out : null;
}

const LIMIT_STATES = { allowed: "ok", allowed_warning: "close", rejected: "reached" } as const;
const LIMIT_RANK: Record<LimitState, number> = { ok: 0, close: 1, reached: 2 };

function resetTime(value: unknown): string | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  // Claude Code reports seconds since 1970. Accept milliseconds too.
  const ms = value < 1e12 ? value * 1000 : value;
  return new Date(ms).toISOString();
}

const ERROR_MESSAGES: Record<string, string> = {
  authentication_failed: "Claude Code is not signed in. Open sign-in and try again.",
  rate_limit: "Claude's usage limit is reached.",
  billing_error: "Claude reported a billing problem with this account.",
  overloaded: "Claude is overloaded. Try again in a moment.",
  model_not_found: "The chosen model is not available.",
  max_output_tokens: "The reply was cut off at the output limit.",
};

function resultError(msg: Json, lastError: string | null): { code: string; message: string } {
  const subtype = typeof msg.subtype === "string" ? msg.subtype : "error";
  if (lastError && ERROR_MESSAGES[lastError]) {
    return { code: lastError, message: ERROR_MESSAGES[lastError] };
  }
  switch (subtype) {
    case "error_max_turns":
      return { code: "max_turns", message: "The turn stopped at its step limit." };
    case "error_max_budget_usd":
      return { code: "max_budget", message: "The turn stopped at its spending limit." };
    default: {
      const first = Array.isArray(msg.errors)
        ? msg.errors.find((e) => typeof e === "string")
        : null;
      const text = typeof msg.result === "string" && msg.result ? msg.result : first;
      return {
        code: lastError ?? subtype,
        message:
          typeof text === "string" && text
            ? clip(text, 500)
            : "Claude Code ended the turn with an error.",
      };
    }
  }
}

// ---- Small helpers ----

function doneEvent(block: OpenBlock): EngineEvent[] {
  if (!block.text) return [];
  return block.kind === "text"
    ? [{ type: "text_done", text: block.text }]
    : [{ type: "reasoning_done", text: block.text }];
}

function shortPath(path: string, cwd?: string): string {
  if (!path) return "";
  if (cwd && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1);
  return path;
}

function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").trim();
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
