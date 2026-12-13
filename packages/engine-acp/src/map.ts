// Maps ACP messages to EngineEvent. This is the one mapping file of this adapter (master plan
// 4.4, rule 6). The replay tests in map.test.ts run every OpenCode transcript through it.
//
// The mapper keeps state for one session: whether a prompt is running, the text and thinking
// being streamed, the tool calls that are open, and the session's cost so far.
// `session/update` messages that arrive while no prompt runs, such as the history that
// `session/load` replays, produce nothing.

import { fileURLToPath } from "node:url";
import type { PlanStep, RunError, ToolKind } from "@kivobot/contracts";
import type { EngineEvent } from "@kivobot/engine-kit";

type Json = Record<string, unknown>;

/** The prefix of KivoBot's tools as OpenCode names them: `<server>_<tool>`. */
export const KIVOBOT_TOOL_PREFIX = "kivobot_";

type OpenTool = {
  title: string;
  kind: string | null;
  input: unknown;
  started: boolean;
  /** Text already sent as `tool_output`. */
  output: string;
  paths: string[];
  unresolvedPaths: boolean;
};

export class AcpEventMapper {
  private readonly cwd: string | undefined;
  private turnActive = false;
  private text: { id: string | null; text: string } | null = null;
  private thought: { id: string | null; text: string } | null = null;
  private tools = new Map<string, OpenTool>();
  private denied = new Set<string>();
  private costSoFar: number | null = null;
  private turnCost: number | undefined;
  private interruptRequested = false;
  /** For replay: the id of the `session/prompt` request that is running. */
  private promptRequestId: unknown = undefined;

  constructor(options: { cwd?: string } = {}) {
    this.cwd = options.cwd;
  }

  /** A prompt was sent. Updates from now on belong to this turn. */
  beginTurn(): void {
    this.resetTurn();
    this.turnActive = true;
  }

  isTurnActive(): boolean {
    return this.turnActive;
  }

  markDenied(callId: string): void {
    this.denied.add(callId);
  }

  markInterruptRequested(): void {
    this.interruptRequested = true;
  }

  /** Every path a tool call touches, as far as the agent has said in its updates. */
  toolPaths(callId: string): RequestPaths {
    const tool = this.tools.get(callId);
    return { paths: [...(tool?.paths ?? [])], unresolved: tool?.unresolvedPaths ?? false };
  }

  /** Maps the `update` of one `session/update` notification. */
  mapUpdate(update: unknown): EngineEvent[] {
    if (!this.turnActive || !isObject(update)) return [];
    switch (update.sessionUpdate) {
      case "agent_message_chunk":
        return this.chunk("text", update);
      case "agent_thought_chunk":
        return this.chunk("thought", update);
      case "tool_call":
      case "tool_call_update":
        return this.toolUpdate(update);
      case "plan":
        return this.plan(update.entries);
      case "usage_update":
        this.usageUpdate(update);
        return [];
      default:
        return [];
    }
  }

  /**
   * A `session/request_permission` became a card. Starts the tool row first if the agent
   * has not, so the card can point at it.
   */
  approvalRequest(requestId: string, params: unknown): EngineEvent[] {
    const p = isObject(params) ? params : {};
    const call = isObject(p.toolCall) ? p.toolCall : {};
    const callId = typeof call.toolCallId === "string" ? call.toolCallId : null;
    const events: EngineEvent[] = [];
    if (callId && this.turnActive) {
      this.absorb(callId, call);
      events.push(...this.closeStreams(), ...this.startTool(callId));
    }
    const tool = callId ? this.tools.get(callId) : undefined;
    const kind = tool?.kind ?? (typeof call.kind === "string" ? call.kind : null);
    const title = tool?.title || stringOf(call.title) || "Tool call";
    const options = Array.isArray(p.options) ? p.options : [];
    events.push({
      type: "approval_request",
      requestId,
      callId,
      toolKind: toolKind(kind, title),
      title: clip(oneLine(title), 200),
      detail: permissionDetail(call, tool),
      canAlwaysAllow: options.some((o) => isObject(o) && o.kind === "allow_always"),
    });
    return events;
  }

  /** The `session/prompt` answered. Ends the turn. */
  endTurn(response: unknown): EngineEvent[] {
    if (!this.turnActive) return [];
    const r = isObject(response) ? response : {};
    const events: EngineEvent[] = [...this.closeStreams(), ...this.closeTools("failed")];
    const usage = usageOf(r.usage);
    if (usage || this.turnCost !== undefined) {
      events.push({
        type: "usage",
        ...(usage ?? {}),
        ...(this.turnCost !== undefined ? { costUsd: this.turnCost } : {}),
      });
    }
    const stop = typeof r.stopReason === "string" ? r.stopReason : "end_turn";
    events.push(turnEnd(stop, this.interruptRequested));
    this.resetTurn();
    return events;
  }

  /** The prompt failed with a JSON-RPC error, or the agent went away. */
  failTurn(status: "failed" | "interrupted", error?: RunError): EngineEvent[] {
    if (!this.turnActive) return [];
    const events: EngineEvent[] = [...this.closeStreams(), ...this.closeTools("failed")];
    if (error && isRateLimit(error.message)) {
      events.push({ type: "rate_limit", message: "The model's usage limit is reached." });
    }
    events.push(error ? { type: "turn_end", status, error } : { type: "turn_end", status });
    this.resetTurn();
    return events;
  }

  /**
   * Maps one wire message for replay: `dir` "out" for what KivoBot sent. Only a prompt
   * request, `session/update`, `session/request_permission`, and the prompt's answer count.
   */
  map(msg: unknown, dir: "in" | "out" | "note"): EngineEvent[] {
    if (!isObject(msg) || dir === "note") return [];
    if (dir === "out") {
      if (msg.method === "session/prompt") {
        this.beginTurn();
        this.promptRequestId = msg.id;
      }
      if (msg.method === "session/cancel") this.markInterruptRequested();
      return [];
    }
    if (msg.method === "session/update" && isObject(msg.params)) {
      return this.mapUpdate(msg.params.update);
    }
    if (msg.method === "session/request_permission" && msg.id !== undefined) {
      return this.approvalRequest(String(msg.id), msg.params);
    }
    if (msg.method === undefined && msg.id !== undefined && msg.id === this.promptRequestId) {
      this.promptRequestId = undefined;
      if (isObject(msg.error)) {
        return this.failTurn("failed", {
          code: "engine_error",
          message: stringOf(msg.error.message) || "The agent failed.",
        });
      }
      return this.endTurn(msg.result);
    }
    return [];
  }

  // ---- Inside ----

  private resetTurn(): void {
    this.turnActive = false;
    this.text = null;
    this.thought = null;
    this.tools.clear();
    this.denied.clear();
    this.turnCost = undefined;
    this.interruptRequested = false;
  }

  private chunk(which: "text" | "thought", update: Json): EngineEvent[] {
    const content = update.content;
    if (!isObject(content) || content.type !== "text" || typeof content.text !== "string") {
      return [];
    }
    if (content.text === "") return [];
    const id = typeof update.messageId === "string" ? update.messageId : null;
    const events: EngineEvent[] = [...this.startPendingTools()];
    if (which === "text") {
      events.push(...this.closeThought());
      if (this.text && this.text.id !== id) events.push(...this.closeText());
      this.text ??= { id, text: "" };
      this.text.text += content.text;
      events.push({ type: "text_delta", text: content.text });
    } else {
      events.push(...this.closeText());
      if (this.thought && this.thought.id !== id) events.push(...this.closeThought());
      this.thought ??= { id, text: "" };
      this.thought.text += content.text;
      events.push({ type: "reasoning_delta", text: content.text });
    }
    return events;
  }

  private toolUpdate(update: Json): EngineEvent[] {
    const callId = update.toolCallId;
    if (typeof callId !== "string") return [];
    const known = this.tools.has(callId);
    this.absorb(callId, update);
    const tool = this.tools.get(callId);
    if (!tool) return [];
    const status = typeof update.status === "string" ? update.status : null;
    const events: EngineEvent[] = [...this.closeStreams()];
    // A new call that is only "pending" may not have its real title and input yet. OpenCode
    // sends "bash" with no command first, then the command. Its row starts at the next update.
    const waitForMore = !known && status === "pending" && update.sessionUpdate === "tool_call";
    if (!waitForMore) events.push(...this.startPendingTools(callId), ...this.startTool(callId));
    if (status === "completed" || status === "failed") {
      events.push(...this.startTool(callId), this.endTool(callId, status, update));
      return events;
    }
    const text = contentText(update.content);
    if (tool.started && text && text !== tool.output) {
      const append = text.startsWith(tool.output) ? text.slice(tool.output.length) : text;
      tool.output = text;
      if (append) events.push({ type: "tool_output", callId, append });
    }
    return events;
  }

  /** Folds what an update says about a call into its record. */
  private absorb(callId: string, update: Json): void {
    let tool = this.tools.get(callId);
    if (!tool) {
      tool = {
        title: "",
        kind: null,
        input: {},
        started: false,
        output: "",
        paths: [],
        unresolvedPaths: false,
      };
      this.tools.set(callId, tool);
    }
    if (typeof update.kind === "string") tool.kind = update.kind;
    if (isObject(update.rawInput) && Object.keys(update.rawInput).length > 0) {
      tool.input = update.rawInput;
    }
    const title = stringOf(update.title);
    const command = isObject(tool.input) ? stringOf(tool.input.command) : "";
    if (tool.kind === "execute" && command) tool.title = command;
    else if (title) tool.title = title;
    const found = requestPaths(update.locations, update.rawInput);
    for (const path of found.paths) if (!tool.paths.includes(path)) tool.paths.push(path);
    if (found.unresolved) tool.unresolvedPaths = true;
  }

  private startTool(callId: string): EngineEvent[] {
    const tool = this.tools.get(callId);
    if (!tool || tool.started) return [];
    tool.started = true;
    return [
      {
        type: "tool_start",
        callId,
        toolKind: toolKind(tool.kind, tool.title),
        title: toolTitle(tool, this.cwd),
        input: tool.input,
      },
    ];
  }

  /** Starts the rows of calls still waiting for more detail, except `except`. */
  private startPendingTools(except?: string): EngineEvent[] {
    const events: EngineEvent[] = [];
    for (const [callId, tool] of this.tools) {
      if (callId !== except && !tool.started) events.push(...this.startTool(callId));
    }
    return events;
  }

  private endTool(callId: string, status: "completed" | "failed", update: Json): EngineEvent {
    this.tools.delete(callId);
    const final = this.denied.delete(callId) ? "denied" : status;
    const output = contentText(update.content) || rawOutputText(update.rawOutput);
    const diff = final === "completed" ? diffOf(update.content, this.cwd) : undefined;
    return {
      type: "tool_end",
      callId,
      status: final,
      ...(output ? { output } : {}),
      ...(diff ? { diff } : {}),
    };
  }

  private closeTools(status: "failed"): EngineEvent[] {
    const events: EngineEvent[] = [];
    for (const [callId, tool] of this.tools) {
      if (!tool.started) continue;
      events.push({
        type: "tool_end",
        callId,
        status: this.denied.has(callId) ? "denied" : status,
      });
    }
    this.tools.clear();
    return events;
  }

  private closeText(): EngineEvent[] {
    const open = this.text;
    this.text = null;
    return open?.text ? [{ type: "text_done", text: open.text }] : [];
  }

  private closeThought(): EngineEvent[] {
    const open = this.thought;
    this.thought = null;
    return open?.text ? [{ type: "reasoning_done", text: open.text }] : [];
  }

  private closeStreams(): EngineEvent[] {
    return [...this.closeThought(), ...this.closeText()];
  }

  private plan(entries: unknown): EngineEvent[] {
    if (!Array.isArray(entries)) return [];
    const steps: PlanStep[] = [];
    for (const entry of entries) {
      if (!isObject(entry) || typeof entry.content !== "string") continue;
      const status =
        entry.status === "completed"
          ? "done"
          : entry.status === "in_progress"
            ? "active"
            : "pending";
      steps.push({ text: entry.content, status });
    }
    return [{ type: "plan", steps }];
  }

  /** `usage_update` carries the session's total cost. The turn's cost is the difference. */
  private usageUpdate(update: Json): void {
    const cost = update.cost;
    if (!isObject(cost) || typeof cost.amount !== "number" || cost.currency !== "USD") return;
    const before = this.costSoFar ?? 0;
    this.costSoFar = cost.amount;
    this.turnCost = (this.turnCost ?? 0) + Math.max(0, cost.amount - before);
  }
}

// ---- Tools ----

const KIND_BY_ACP: Record<string, ToolKind> = {
  read: "file_read",
  edit: "file_edit",
  delete: "file_edit",
  move: "file_edit",
  search: "search",
  execute: "shell",
  fetch: "web_fetch",
  think: "other",
  switch_mode: "other",
  other: "other",
};

/** Tools that OpenCode reports with kind "other", by their name. */
const KIND_BY_NAME: Record<string, ToolKind> = {
  todowrite: "todo",
  todoread: "todo",
  task: "subagent",
  websearch: "web_search",
  webfetch: "web_fetch",
  write: "file_write",
};

/** The ToolKind for an ACP tool kind. KivoBot's own tools are `mcp`. */
export function toolKind(kind: string | null, title: string): ToolKind {
  if (title.startsWith(KIVOBOT_TOOL_PREFIX)) return "mcp";
  const byName = KIND_BY_NAME[title];
  if (byName && (kind === null || kind === "other" || kind === "fetch" || kind === "edit")) {
    return byName;
  }
  return (kind && KIND_BY_ACP[kind]) || "other";
}

function toolTitle(tool: OpenTool, cwd?: string): string {
  let title = tool.title || "Tool call";
  if (cwd && title.startsWith(`${cwd}/`)) title = title.slice(cwd.length + 1);
  return clip(oneLine(title), 200);
}

/** The exact command or path for a card. */
function permissionDetail(call: Json, tool: OpenTool | undefined): string {
  const input = isObject(call.rawInput) ? call.rawInput : isObject(tool?.input) ? tool.input : {};
  const command = stringOf(input.command);
  if (command) return command;
  for (const key of ["filePath", "path", "file_path", "url", "pattern"]) {
    const value = stringOf(input[key]);
    if (value) return value;
  }
  const { paths } = requestPaths(call.locations, input);
  if (paths.length > 0) return paths.join("\n");
  if (Object.keys(input).length > 0) return clip(JSON.stringify(input), 2000);
  return stringOf(call.title) || tool?.title || "";
}

/** Every path a tool call names, and whether any could not be read as a local path. */
export interface RequestPaths {
  paths: string[];
  /** True when a path-like field held something that is not a plain local path. */
  unresolved: boolean;
}

/** The last word of a key that names a path, such as `path` in `newPath` or `file_path`. */
const PATH_WORDS = new Set([
  "path",
  "paths",
  "filepath",
  "file",
  "files",
  "filename",
  "dir",
  "dirs",
  "directory",
  "directories",
  "folder",
  "cwd",
  "workdir",
  "root",
  "destination",
  "dest",
  "source",
  "src",
  "target",
  "from",
  "to",
  "location",
  "locations",
  "uri",
]);

/** Fields whose text can name files KivoBot cannot see without parsing it, such as a patch. */
const OPAQUE_KEYS = new Set(["patch", "patchtext", "patch_text", "diff", "unifieddiff"]);

export function isPathKey(key: string): boolean {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[_\-\s]+/)
    .filter(Boolean);
  const last = words[words.length - 1] ?? "";
  return PATH_WORDS.has(last) || PATH_WORDS.has(words.join(""));
}

/**
 * Collects every path in a tool call: ACP `locations`, and every path-like field of the raw
 * input at any depth (`path`, `filePath`, `destination`, `source`, `newPath`, `oldPath`, and
 * the like). A path-like field that is not a plain local path, a `~` path, a URL that is not
 * `file:`, or a patch whose text names files, marks the request unresolved.
 */
export function requestPaths(locations: unknown, ...inputs: unknown[]): RequestPaths {
  const out: RequestPaths = { paths: [], unresolved: false };
  const add = (value: unknown): void => {
    const path = localPath(value);
    if (path === null) out.unresolved = true;
    else if (!out.paths.includes(path)) out.paths.push(path);
  };
  if (Array.isArray(locations)) {
    for (const loc of locations) add(isObject(loc) ? loc.path : undefined);
  } else if (locations !== undefined && locations !== null) {
    out.unresolved = true;
  }
  const walk = (value: unknown, depth: number, underPathKey: boolean): void => {
    if (depth > 8) {
      out.unresolved = true;
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1, underPathKey);
      return;
    }
    if (isObject(value)) {
      for (const [key, inner] of Object.entries(value)) {
        if (OPAQUE_KEYS.has(key.toLowerCase())) {
          if (inner !== undefined && inner !== null && inner !== "") out.unresolved = true;
          continue;
        }
        walk(inner, depth + 1, isPathKey(key));
      }
      return;
    }
    if (!underPathKey || value === undefined || value === null) return;
    add(value);
  };
  for (const input of inputs) walk(input, 0, false);
  return out;
}

/** A plain local path from a field value, or null when it is not one. */
function localPath(value: unknown): string | null {
  if (typeof value !== "string" || value === "" || value.includes("\0")) return null;
  if (value.startsWith("~")) return null;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) {
    if (!value.startsWith("file:")) return null;
    try {
      return fileURLToPath(value);
    } catch {
      return null;
    }
  }
  return value;
}

/** The text parts of a tool call's `content`. Diffs and terminals are left out. */
function contentText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (!isObject(item) || item.type !== "content" || !isObject(item.content)) continue;
    if (item.content.type === "text" && typeof item.content.text === "string") {
      parts.push(item.content.text);
    }
  }
  return parts.join("\n");
}

function rawOutputText(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (isObject(raw) && typeof raw.output === "string") return raw.output;
  return "";
}

/** A unified diff from the `diff` items of a tool call's content. */
export function diffOf(content: unknown, cwd?: string): string | undefined {
  if (!Array.isArray(content)) return undefined;
  const parts: string[] = [];
  for (const item of content) {
    if (!isObject(item) || item.type !== "diff" || typeof item.path !== "string") continue;
    if (typeof item.newText !== "string") continue;
    const oldText = typeof item.oldText === "string" ? item.oldText : null;
    parts.push(unifiedDiff(shortPath(item.path, cwd), oldText, item.newText));
  }
  return parts.length > 0 ? parts.join("") : undefined;
}

/** One hunk around the lines that changed, with up to three lines of context. */
export function unifiedDiff(name: string, oldText: string | null, newText: string): string {
  const file = name.replace(/^\/+/, "");
  const a = oldText === null || oldText === "" ? [] : splitLines(oldText);
  const b = newText === "" ? [] : splitLines(newText);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const header = [`--- ${oldText === null ? "/dev/null" : `a/${file}`}`, `+++ b/${file}`];
  if (start === endA && start === endB) return `${header.join("\n")}\n`;
  const from = Math.max(0, start - 3);
  const toA = Math.min(a.length, endA + 3);
  const toB = Math.min(b.length, endB + 3);
  const lines = [
    ...header,
    `@@ -${hunkStart(from, toA - from)},${toA - from} +${hunkStart(from, toB - from)},${toB - from} @@`,
    ...a.slice(from, start).map((l) => ` ${l}`),
    ...a.slice(start, endA).map((l) => `-${l}`),
    ...b.slice(start, endB).map((l) => `+${l}`),
    ...a.slice(endA, toA).map((l) => ` ${l}`),
  ];
  return `${lines.join("\n")}\n`;
}

function hunkStart(from: number, length: number): number {
  return length === 0 ? from : from + 1;
}

function splitLines(text: string): string[] {
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

// ---- The end of a turn ----

function usageOf(usage: unknown): { inputTokens?: number; outputTokens?: number } | null {
  if (!isObject(usage)) return null;
  const n = (key: string): number => (typeof usage[key] === "number" ? usage[key] : 0);
  const out: { inputTokens?: number; outputTokens?: number } = {};
  if (typeof usage.inputTokens === "number") {
    out.inputTokens = n("inputTokens") + n("cachedReadTokens") + n("cachedWriteTokens");
  }
  if (typeof usage.outputTokens === "number") out.outputTokens = usage.outputTokens;
  return Object.keys(out).length > 0 ? out : null;
}

function turnEnd(stopReason: string, interruptRequested: boolean): EngineEvent {
  switch (stopReason) {
    case "end_turn":
      return { type: "turn_end", status: "completed" };
    case "cancelled":
      return { type: "turn_end", status: "interrupted" };
    case "max_tokens":
      return {
        type: "turn_end",
        status: "failed",
        error: {
          code: "max_tokens",
          message: "The reply was cut off at the model's length limit.",
        },
      };
    case "max_turn_requests":
      return {
        type: "turn_end",
        status: "failed",
        error: { code: "max_turn_requests", message: "The agent stopped after too many steps." },
      };
    case "refusal":
      return {
        type: "turn_end",
        status: "failed",
        error: { code: "refusal", message: "The model refused to go on." },
      };
    default:
      return interruptRequested
        ? { type: "turn_end", status: "interrupted" }
        : { type: "turn_end", status: "completed" };
  }
}

function isRateLimit(message: string): boolean {
  return /rate.?limit|too many requests|\b429\b|daily (request )?limit|quota/i.test(message);
}

// ---- Small helpers ----

function shortPath(path: string, cwd?: string): string {
  if (cwd && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1);
  return path;
}

function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").trim();
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function stringOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
