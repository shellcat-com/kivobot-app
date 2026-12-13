import type {
  AppEvent,
  Approval,
  Bot,
  Connection,
  Item,
  Question,
  RoutineRun,
  Run,
  RunStatus,
  Settings,
  Workflow,
  WorkflowRun,
  WorkflowRunStatus,
} from "@kivobot/contracts";
import type {
  AppConnectionRecord,
  ApprovalRecord,
  AppToolLevelRecord,
  AuditEntry,
  EngineProcessRecord,
  GroupRecord,
  ModelPrefs,
  PermissionRuleRecord,
  QuestionRecord,
  RoutineRecord,
  RunRecord,
  SessionRecord,
  ShareGrantRecord,
  StoredEvent,
  TeamMessageRecord,
} from "./records";

// The store as core sees it: one repository per table in master plan 6.7.
// Every call is synchronous. `packages/store` implements this on SQLite, and
// `packages/core/src/testing` has an in-memory copy for tests.

export interface MetaRepo {
  get(key: string): string | null;
  set(key: string, value: string): void;
  delete(key: string): void;
}

export interface SettingsRepo {
  /** null before the first start has written the defaults. */
  get(): Settings | null;
  put(settings: Settings): void;
}

export interface ConnectionsRepo {
  list(): Connection[];
  get(id: string): Connection | null;
  upsert(connection: Connection): void;
  remove(id: string): void;
  getModelPrefs(id: string): ModelPrefs;
  setModelPrefs(id: string, prefs: ModelPrefs): void;
}

export interface BotsRepo {
  list(): Bot[];
  get(id: string): Bot | null;
  getBySlug(slug: string): Bot | null;
  insert(bot: Bot): void;
  /** Replaces the whole row. */
  update(bot: Bot): void;
  /** Deletes the bot and, through foreign keys, everything that belongs to it. */
  delete(id: string): void;
}

export interface SessionsRepo {
  get(id: string): SessionRecord | null;
  /** The newest session of that scope for the bot that has not ended. */
  current(botId: string, scope: SessionRecord["scope"]): SessionRecord | null;
  insert(session: SessionRecord): void;
  setEngineSessionId(id: string, engineSessionId: string): void;
  end(id: string, at: string, reason: string): void;
  listOpen(): SessionRecord[];
}

export interface HistoryQuery {
  /** An item id. The page holds the items older than it. */
  before?: string;
  limit: number;
  /** Leave out items a helper's run made, except approval and question cards. */
  mainChatOnly: boolean;
}

export interface ItemsRepo {
  get(id: string): Item | null;
  insert(item: Item): void;
  /** Replaces the whole row. */
  update(item: Item): void;
  /**
   * The bot's own chat, oldest first. Ordered by `createdAt`, then by id. Items of a group
   * chat are left out (M2, T41).
   */
  history(botId: string, query: HistoryQuery): { items: Item[]; hasMore: boolean };
  /** One group chat, oldest first, in the same order (M2, T41). */
  groupHistory(groupId: string, query: HistoryQuery): { items: Item[]; hasMore: boolean };
  /** Deletes every item of a group chat (M2, T41). Returns how many. */
  deleteForGroup(groupId: string): number;
  /** Oldest first. */
  listForRun(runId: string): Item[];
  /** Items still marked as streaming, from any bot. */
  listStreaming(): Item[];
  /** The newest `createdAt` among the bot's items, or null when it has none. */
  latestCreatedAt(botId: string): string | null;
  /**
   * Deletes the items of the bot's own chat made at or before `upTo` (Clear history, T35).
   * Group items stay. Returns how many.
   */
  deleteForBot(botId: string, upTo: string): number;
}

export interface RecentRunsQuery {
  /** Runs queued at or after this time. */
  since?: string;
  limit: number;
}

export interface RunsRepo {
  get(id: string): RunRecord | null;
  insert(run: RunRecord): void;
  /** Replaces the whole row. */
  update(run: RunRecord): void;
  /** Every run in one of these states, oldest first. */
  listByStatus(statuses: readonly RunStatus[]): RunRecord[];
  /** The bot's queued runs in the order they start: priority first, then oldest first. */
  listQueued(botId: string): RunRecord[];
  /** Newest first. */
  listRecent(query: RecentRunsQuery): RunRecord[];
  /** A helper's runs: every run whose `parentRunId` is this run. */
  listChildren(parentRunId: string): RunRecord[];
  /** The run a `chat.send` with this client id made, if any. */
  findByClientId(botId: string, clientId: string): RunRecord | null;
}

export interface ApprovalsRepo {
  get(id: string): ApprovalRecord | null;
  insert(approval: ApprovalRecord): void;
  update(approval: ApprovalRecord): void;
  listByStatus(statuses: readonly Approval["status"][]): ApprovalRecord[];
  listForRun(runId: string): ApprovalRecord[];
}

export interface QuestionsRepo {
  get(id: string): QuestionRecord | null;
  insert(question: QuestionRecord): void;
  update(question: QuestionRecord): void;
  listByStatus(statuses: readonly Question["status"][]): QuestionRecord[];
  listForRun(runId: string): QuestionRecord[];
}

export interface PermissionRulesRepo {
  list(botId: string): PermissionRuleRecord[];
  get(id: string): PermissionRuleRecord | null;
  insert(rule: PermissionRuleRecord): void;
  delete(id: string): void;
}

export interface RoutinesRepo {
  list(botId: string): RoutineRecord[];
  listAll(): RoutineRecord[];
  get(id: string): RoutineRecord | null;
  insert(routine: RoutineRecord): void;
  update(routine: RoutineRecord): void;
  delete(id: string): void;
}

export interface RoutineRunsRepo {
  /** Newest first. */
  list(routineId: string, limit: number): RoutineRun[];
  get(id: string): RoutineRun | null;
  insert(run: RoutineRun): void;
  update(run: RoutineRun): void;
}

export interface TeamMessagesRepo {
  get(id: string): TeamMessageRecord | null;
  insert(message: TeamMessageRecord): void;
  update(message: TeamMessageRecord): void;
  /** Exchanges the bot asked or answered, newest first. */
  listForBot(botId: string, limit: number): TeamMessageRecord[];
  /** Every exchange in this state, oldest first, with no limit. */
  listByStatus(status: TeamMessageRecord["status"]): TeamMessageRecord[];
  /** How many asks this run sent, with no limit (the five-asks guard, master plan 4.9). */
  countFromRun(runId: string): number;
}

export interface EventsRepo {
  /** Stores one event and returns its `seq`. */
  append(event: AppEvent, at: string): number;
  /** 0 when the log is empty. */
  lastSeq(): number;
  /** The smallest `seq` still stored, or null when the log is empty. */
  firstSeq(): number | null;
  /** Events with `seq` above `afterSeq`, in order, at most `limit`. */
  since(afterSeq: number, limit: number): StoredEvent[];
  /** Keeps the newest `keep` events and deletes the rest. Returns how many were deleted. */
  trim(keep: number): number;
}

export interface EngineProcessesRepo {
  list(): EngineProcessRecord[];
  insert(process: EngineProcessRecord): void;
  delete(id: string): void;
}

export interface AuditLogRepo {
  append(entry: Omit<AuditEntry, "id">): number;
  /** Newest first. */
  list(limit: number): AuditEntry[];
}

export interface AppConnectionsRepo {
  list(): AppConnectionRecord[];
  get(appId: string): AppConnectionRecord | null;
  upsert(app: AppConnectionRecord): void;
  delete(appId: string): void;
}

export interface AppToolLevelsRepo {
  list(appId: string): AppToolLevelRecord[];
  upsert(level: AppToolLevelRecord): void;
  delete(appId: string, tool: string): void;
}

export interface ShareGrantsRepo {
  get(id: string): ShareGrantRecord | null;
  /** Grants where the bot reads or is read, newest first. */
  listForBot(botId: string): ShareGrantRecord[];
  insert(grant: ShareGrantRecord): void;
  update(grant: ShareGrantRecord): void;
}

/** Group chats (M2, T41). */
export interface GroupsRepo {
  /** Oldest first. */
  list(): GroupRecord[];
  get(id: string): GroupRecord | null;
  insert(group: GroupRecord): void;
  /** Replaces the whole row. */
  update(group: GroupRecord): void;
  /** Deletes the group. Its runs, approvals, and questions lose their `groupId`. */
  delete(id: string): void;
}

/** Saved workflows (M2, T43). */
export interface WorkflowsRepo {
  /** By name, then id. */
  list(): Workflow[];
  get(id: string): Workflow | null;
  insert(workflow: Workflow): void;
  /** Replaces the whole row. */
  update(workflow: Workflow): void;
  /** Deletes the workflow and, through foreign keys, its runs. */
  delete(id: string): void;
}

/** Workflow runs (M2, T43). */
export interface WorkflowRunsRepo {
  get(id: string): WorkflowRun | null;
  insert(run: WorkflowRun): void;
  /** Replaces the whole row. */
  update(run: WorkflowRun): void;
  /** Newest first: of one workflow, or of all. */
  list(query: { workflowId?: string; limit: number }): WorkflowRun[];
  /** Every run in one of these states, oldest first. */
  listByStatus(statuses: readonly WorkflowRunStatus[]): WorkflowRun[];
  /** Keeps the workflow's newest `keep` runs that have ended, and its open ones. Returns how many went. */
  trim(workflowId: string, keep: number): number;
}

export interface CoreStore {
  meta: MetaRepo;
  settings: SettingsRepo;
  connections: ConnectionsRepo;
  bots: BotsRepo;
  sessions: SessionsRepo;
  items: ItemsRepo;
  runs: RunsRepo;
  approvals: ApprovalsRepo;
  questions: QuestionsRepo;
  permissionRules: PermissionRulesRepo;
  routines: RoutinesRepo;
  routineRuns: RoutineRunsRepo;
  teamMessages: TeamMessagesRepo;
  events: EventsRepo;
  engineProcesses: EngineProcessesRepo;
  auditLog: AuditLogRepo;
  appConnections: AppConnectionsRepo;
  appToolLevels: AppToolLevelsRepo;
  shareGrants: ShareGrantsRepo;
  /** M2, T41. */
  groups: GroupsRepo;
  workflows: WorkflowsRepo;
  workflowRuns: WorkflowRunsRepo;
  /** Runs `fn` in one transaction. A throw rolls everything back. Calls may nest. */
  tx<T>(fn: () => T): T;
}

/** Strips the store-only fields from a run record. */
export function toRun(record: RunRecord): Run {
  const { request: _r, connectionId: _c, priority: _p, attempt: _a, clientId: _k, ...run } = record;
  return run;
}

/** Strips the store-only fields from an approval record. */
export function toApproval(record: ApprovalRecord): Approval {
  const { requestId: _r, callId: _c, decision: _d, createdAt: _t, ...approval } = record;
  return approval;
}

/** Strips the store-only fields from a question record. */
export function toQuestion(record: QuestionRecord): Question {
  const { requestId: _r, createdAt: _c, answeredAt: _a, ...question } = record;
  return question;
}
