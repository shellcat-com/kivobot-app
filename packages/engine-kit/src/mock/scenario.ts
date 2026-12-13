import type { PermissionMode, Question, ToolKind } from "@kivobot/contracts";
import type { EngineEvent, TurnAttachment } from "../types";
import type { McpToolResult } from "./mcp-client";

/** What a scenario's approval request carries. The session adds the request id. */
export interface MockApprovalRequest {
  callId: string | null;
  toolKind: ToolKind;
  title: string;
  detail: string;
  warning?: string;
  canAlwaysAllow: boolean;
}

export interface MockDecision {
  decision: "allow" | "allow_always" | "deny";
  message?: string;
}

/** What a scenario can do. Every wait ends early with `MockInterrupted` when the turn is stopped. */
export interface ScenarioContext {
  /** The user's message, without the hidden context block. */
  text: string;
  /** The words after the scenario name: `/mock helpers question user` gives `["question", "user"]`. */
  args: string[];
  /** The hidden context block that went before the message. */
  context: string;
  /** The files and images sent with the message (T37). Empty when there are none. */
  attachments: TurnAttachment[];
  session: {
    botId: string;
    cwd: string;
    model: string | null;
    effort: string | null;
    mode: PermissionMode;
    /** The connection's name, such as "Mock A". */
    label: string;
  };
  /** Sends one event. The session sends `session` and `turn_end` itself. */
  emit(event: Exclude<EngineEvent, { type: "session" | "turn_end" }>): void;
  /** Waits. The adapter scales the time, so tests can run without waiting. */
  sleep(ms: number): Promise<void>;
  /** Streams a message in small pieces, then sends `text_done` with the whole text. */
  say(text: string, options?: { chunk?: number; delayMs?: number }): Promise<void>;
  /** Streams reasoning the same way. */
  think(text: string, options?: { chunk?: number; delayMs?: number }): Promise<void>;
  /** Sends `approval_request` and waits for the answer. */
  requestApproval(request: MockApprovalRequest): Promise<MockDecision>;
  /** Sends `question_request` and waits for the answers. */
  ask(questions: Question["questions"]): Promise<Record<string, string[]>>;
  /**
   * KivoBot's own tools, reached through the session's MCP address and token, the way a real
   * engine reaches them (master plan 4.7).
   */
  mcp: {
    callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult>;
    listTools(): Promise<Array<{ name: string; description?: string; inputSchema?: unknown }>>;
  };
  /** Makes the engine process die. The turn ends as failed and the session ends. */
  crash(code?: number): never;
  /** Ends the turn as failed with this error. The session stays usable. */
  fail(code: string, message: string): never;
  /** A fresh id for a tool call. */
  callId(): string;
}

/**
 * One mock scenario. A message that contains `/mock <name>` plays it. Each scenario is
 * one file in `scenarios/`, listed once in `scenarios/index.ts`.
 */
export interface Scenario {
  name: string;
  /** One line, shown when someone asks for a scenario that does not exist. */
  summary: string;
  run(ctx: ScenarioContext): Promise<void>;
}

/** Thrown from a wait when the turn is interrupted. */
export class MockInterrupted extends Error {
  constructor() {
    super("interrupted");
    this.name = "MockInterrupted";
  }
}

/** Thrown by `crash`. */
export class MockCrashed extends Error {
  constructor(readonly code: number) {
    super(`crashed with exit code ${code}`);
    this.name = "MockCrashed";
  }
}

/** Thrown by `fail`. */
export class MockFailed extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "MockFailed";
  }
}
