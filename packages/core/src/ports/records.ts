import type {
  AppEvent,
  AppKind,
  Approval,
  ApprovalDecision,
  AppState,
  AppToolEffect,
  AppToolLevel,
  Avatar,
  PermissionRule,
  Question,
  Routine,
  Run,
  ShareGrant,
  TeamExchange,
} from "@kivobot/contracts";

// What the store keeps beyond the contract entities. Each record is the entity plus the
// fields only the daemon needs. Times are ISO strings here. The store converts them to
// integer milliseconds.

/** A run, plus the request it carries and how it sits in its bot's queue. */
export interface RunRecord extends Run {
  /** The text the run sends to the engine: the user's message, or the routine's instruction. */
  request: string;
  /** The connection the run used, once it started. */
  connectionId: string | null;
  /** Higher starts first. `chat.send` with `sendNow` uses 1. */
  priority: number;
  /** 0 for the first try. A safe retry after a crash adds 1 (master plan 4.5). */
  attempt: number;
  /** The id the web app gave the message (`chat.send`), so a resend makes no second run. */
  clientId: string | null;
}

/** One engine session under a bot's chat (ADR 0009). Tied to one connection and one workspace. */
export interface SessionRecord {
  id: string;
  botId: string;
  connectionId: string;
  workspacePath: string;
  /** The engine's own session id, used to resume. null until the engine reports it. */
  engineSessionId: string | null;
  scope: "bot" | "helper";
  /** Set on a helper's session: the run that started the helper. */
  parentRunId: string | null;
  startedAt: string;
  endedAt: string | null;
  /** Why it ended, in a word such as "reset" or "engine_changed". */
  endReason: string | null;
}

export interface ApprovalRecord extends Approval {
  /** The engine's id for the request, passed back in `respondApproval`. */
  requestId: string;
  /** The tool call the request belongs to, when the engine says. */
  callId: string | null;
  decision: ApprovalDecision | null;
  createdAt: string;
}

export interface QuestionRecord extends Question {
  /** The engine's id for the request, passed back in `answerQuestion`. */
  requestId: string;
  createdAt: string;
  answeredAt: string | null;
}

export interface PermissionRuleRecord extends PermissionRule {
  /** `chat` lasts until the conversation is reset. `bot` lasts until the user deletes it. */
  scope: "bot" | "chat";
  /** For a `chat` rule: the session it belongs to. */
  sessionId: string | null;
}

export interface RoutineRecord extends Routine {
  createdAt: string;
  updatedAt: string;
}

export interface TeamMessageRecord extends TeamExchange {
  /** The asker's run. */
  fromRunId: string | null;
  /** The `peer` run queued on the target bot. */
  toRunId: string | null;
  /** How deep the chain is. The first ask is 1 (master plan 4.9). */
  depth: number;
}

export interface EngineProcessRecord {
  id: string;
  pid: number;
  /** The start time as the OS reports it, to check that a pid still names the same process. */
  startKey: string | null;
  botId: string | null;
  connectionId: string | null;
  sessionId: string | null;
  startedAt: string;
}

export interface AuditEntry {
  id: number;
  at: string;
  /** What happened, such as "approval.decided" or "bot.created". Never the content. */
  action: string;
  botId: string | null;
  /** Ids and names only. Never message text, tool input, or a token. */
  detail: Record<string, unknown>;
}

/** An app the user connected. Tokens never go here: they live in the Keychain (master plan 7.7). */
export interface AppConnectionRecord {
  appId: string;
  kind: AppKind;
  name: string;
  url: string | null;
  command: string | null;
  state: AppState;
  host: string | null;
  error: string | null;
  connectedAt: string | null;
  /** Anything else the gateway needs to keep that is not a secret. */
  meta: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface AppToolLevelRecord {
  appId: string;
  tool: string;
  level: AppToolLevel;
  effect: AppToolEffect;
  title: string;
  description: string;
  updatedAt: string;
}

export interface ShareGrantRecord extends ShareGrant {
  createdAt: string;
  /** Set when the user ended the grant early. */
  endedAt: string | null;
}

/** One row of the ordered event log behind `seq`. */
export interface StoredEvent {
  seq: number;
  event: AppEvent;
  at: string;
}

/** Saved model preferences for one connection: favourite and hidden, per model id. */
export type ModelPrefs = Record<string, { favorite: boolean; hidden: boolean }>;

/**
 * A group chat as the store keeps it (M2, T41). `needsYou` and `activeBotIds` of its status
 * are worked out from open cards and runs, so they are not stored.
 */
export interface GroupRecord {
  id: string;
  name: string;
  memberIds: string[];
  leadId: string | null;
  snoozedUntil: string | null;
  paused: boolean;
  preview: string;
  unread: number;
  /**
   * Every bot that has been a member, by id, with its name and avatar as last seen. A
   * deleted or departed bot's messages still say who wrote them.
   */
  knownMembers: Record<string, KnownMember>;
  createdAt: string;
  updatedAt: string;
  lastActivityAt: string | null;
}

export interface KnownMember {
  name: string;
  avatar: Avatar;
}
