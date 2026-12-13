// The engine adapter interface of master plan 6.4.
// The core and the UI talk to every engine through these types and never branch on an engine's name.
// This file belongs to the lead. An adapter task that needs a change asks for it.

import type {
  Connection,
  EngineCapabilities,
  EngineKind,
  ModelInfo,
  PermissionMode,
  PlanStep,
  ProviderLimits,
  Question,
  RunError,
  ToolKind,
} from "@kivobot/contracts";

export type { EngineCapabilities } from "@kivobot/contracts";

/** What the connections service hands an adapter when it asks "is this engine here, and ready?". */
export interface ProbeTarget {
  /**
   * The preset to look for, for an adapter that has presets. The ACP adapter is probed once
   * for each of "opencode", "cursor", and "grok". null for an adapter without presets.
   */
  preset: string | null;
  /** The user's real PATH, resolved once by the connections service. */
  path: string;
  /** A binary the user chose in Providers. When set, check this file and do not search PATH. */
  binaryPathOverride: string | null;
  /** The environment for any child process the probe starts. API-key variables are already removed. */
  env: Record<string, string>;
  /** Give up and report `error` after this many milliseconds. */
  timeoutMs: number;
  /** M2, T40: arguments the user added in Providers. ACP agents only. */
  launchArgs?: string[];
  /** M2, T40: the folder a custom agent's process starts in. */
  launchCwd?: string | null;
}

/**
 * What a probe found, short of the "untested version" call: the connections service makes that one
 * from its list of tested versions.
 */
export type ProbeState = "connected" | "needs_sign_in" | "not_installed" | "error";

/**
 * Everything a `Connection` stores about an engine, and nothing that names a person.
 * An adapter keeps only these fields from whatever the engine reports. It never returns
 * an email address, an account or organisation id, a user name, or a token.
 * A probe makes no model request.
 */
export interface ProbeResult {
  /** The name shown in Providers, such as "Claude Code". */
  label: string;
  binaryPath: string | null;
  version: string | null;
  state: ProbeState;
  /** How the user signed in, in plain words such as "plan" or "API key". null when unknown. */
  signInMethod: string | null;
  /** The plan name when the engine reports one, such as "Max". null otherwise. */
  planLabel: string | null;
  billing: Connection["billing"];
  capabilities: EngineCapabilities;
  /** One line for the user when `state` is `error`. null otherwise. */
  error: string | null;
}

/** Why an engine session ended. The supervisor reads it to tell a crash from a planned stop. */
export type ExitReason =
  /** `dispose()` was called. Nothing went wrong. */
  | { kind: "disposed" }
  /** The engine process ended by itself, or was killed from outside. */
  | { kind: "exited"; code: number | null; signal: string | null }
  /** The session could not start, or its connection to the engine broke. */
  | { kind: "error"; message: string };

export interface EngineAdapter {
  kind: EngineKind;
  /** Binary, version, sign-in state, capabilities. No model request. */
  probe(target: ProbeTarget): Promise<ProbeResult>;
  listModels(connection: Connection): Promise<ModelInfo[]>;
  /** The engine's own sign-in command, for the sign-in terminal. null when the engine has none. */
  signInCommand(connection: Connection): { argv: string[]; env?: Record<string, string> } | null;
  openSession(ctx: SessionContext): Promise<EngineSession>;
}

export interface SessionContext {
  botId: string;
  /** The folder the engine starts in: the bot's workspace. */
  cwd: string;
  /** The engine's own session id to resume, or null for a new session. */
  resumeId: string | null;
  /**
   * The engine binary to start: the connection's resolved `binaryPath`, which honours a path the
   * user set in Providers. Null means find it on the resolved PATH.
   */
  binaryPath: string | null;
  model: string | null;
  effort: string | null;
  mode: PermissionMode;
  /** The standing instructions for this session (master plan 4.12, or 4.20 for a helper). */
  instructions: string;
  loadProjectInstructions: boolean;
  /**
   * How the engine reaches KivoBot's tools. `url` and `token` are for an engine that takes an
   * HTTP MCP server. `bridgeCommand` starts the stdio bridge for one that does not.
   * The token is a secret. Never log it.
   */
  mcp: { url: string; token: string; bridgeCommand: string[] };
  /** The environment for the engine process. API-key variables are already removed. */
  env: Record<string, string>;
  /**
   * M2, T40: arguments the user added in Providers, after the adapter's own. Only the ACP
   * adapter reads them. The daemon's engine registry fills them in.
   */
  launchArgs?: string[];
  /** M2, T40: the folder a custom agent's process starts in. null or left out: `cwd`. */
  launchCwd?: string | null;
  onExit(reason: ExitReason): void;
}

/**
 * A file or image the user attached to a message (T37). The daemon has stored it; `path` is
 * the stored copy's full path inside KivoBot's data folder. An adapter reads it and never
 * changes or moves it.
 */
export interface TurnAttachment {
  id: string;
  /** The file's own name. Shown to the engine, never trusted as a path. */
  name: string;
  kind: "image" | "file";
  mime: string;
  bytes: number;
  path: string;
}

/** What one turn sends: the hidden context block, the user's text, and any attachments. */
export interface TurnInput {
  context: string;
  /** May be empty when the message carries attachments. */
  text: string;
  attachments?: TurnAttachment[];
}

export interface EngineSession {
  /** The engine's own id for this session, once it is known. Stored so the session can be resumed. */
  engineSessionId(): string | null;
  /**
   * Runs one turn. `context` is the hidden block that goes before the user's text
   * (the time, the trigger, memory changes). The stream ends with exactly one `turn_end`.
   */
  runTurn(input: TurnInput): AsyncIterable<EngineEvent>;
  respondApproval(
    requestId: string,
    decision: "allow" | "allow_always" | "deny",
    message?: string,
  ): Promise<void>;
  answerQuestion(requestId: string, answers: Record<string, string[]>): Promise<void>;
  /** Asks the engine to stop the current turn. The session stays usable. */
  interrupt(): Promise<void>;
  /** Ends the session and its process group. `onExit` is called with `disposed`. */
  dispose(): Promise<void>;
}

export type EngineEvent =
  | {
      type: "session";
      engineSessionId: string;
      /**
       * The model the engine says it runs, such as `claude-opus-5-5`. Sent when the engine
       * names it, so a run on an alias such as `default` shows the real model.
       */
      model?: string;
    }
  | { type: "text_delta"; text: string }
  | { type: "text_done"; text: string }
  | { type: "reasoning_delta"; text: string }
  | { type: "reasoning_done"; text: string }
  | { type: "tool_start"; callId: string; toolKind: ToolKind; title: string; input: unknown }
  | { type: "tool_output"; callId: string; append: string }
  | {
      type: "tool_end";
      callId: string;
      status: "completed" | "failed" | "denied";
      output?: string;
      diff?: string;
    }
  | { type: "plan"; steps: PlanStep[] }
  | {
      type: "approval_request";
      requestId: string;
      callId: string | null;
      toolKind: ToolKind;
      title: string;
      /** The exact command or path. */
      detail: string;
      warning?: string;
      canAlwaysAllow: boolean;
    }
  | { type: "question_request"; requestId: string; questions: Question["questions"] }
  | { type: "usage"; inputTokens?: number; outputTokens?: number; costUsd?: number }
  | { type: "rate_limit"; message: string; resetsAt?: string }
  /**
   * The provider's usage limits as the engine reports them during a turn (M2, T32). The daemon
   * keeps the last one per connection. Never read from login files.
   */
  | { type: "limits"; limits: Omit<ProviderLimits, "updatedAt"> }
  /**
   * The engine cannot take images, so it got their paths only (T37). Core shows `text` in the
   * chat as an `images_not_seen` note.
   */
  | { type: "images_not_seen"; text: string }
  | { type: "turn_end"; status: "completed" | "interrupted" | "failed"; error?: RunError };

export type EngineEventType = EngineEvent["type"];
