import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// The tables of master plan 6.7. Times are integer milliseconds. Nested values that core
// reads and writes whole (an avatar, a schedule, an item's fields) are JSON text.
// After a change here, run `bun run db:generate` in packages/store to write the migration.

const bool = (name: string) => integer(name, { mode: "boolean" });
const ms = (name: string) => integer(name);

export const meta = sqliteTable("meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/** One row, id 1. The whole `Settings` object as JSON. */
export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  data: text("data").notNull(),
  updatedAt: ms("updated_at").notNull(),
});

export const connections = sqliteTable("connections", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  preset: text("preset"),
  label: text("label").notNull(),
  enabled: bool("enabled").notNull(),
  displayName: text("display_name"),
  binaryPathOverride: text("binary_path_override"),
  binaryPath: text("binary_path"),
  version: text("version"),
  state: text("state").notNull(),
  signInMethod: text("sign_in_method"),
  planLabel: text("plan_label"),
  billing: text("billing").notNull(),
  capabilities: text("capabilities").notNull(),
  lastCheckedAt: ms("last_checked_at"),
  error: text("error"),
  /** Favourite and hidden flags per model id, as JSON. */
  modelPrefs: text("model_prefs").notNull().default("{}"),
});

export const bots = sqliteTable(
  "bots",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    avatarShape: text("avatar_shape").notNull(),
    avatarColor: text("avatar_color").notNull(),
    job: text("job"),
    instructions: text("instructions"),
    isPrimary: bool("is_primary").notNull(),
    hidden: bool("hidden").notNull(),
    pinned: bool("pinned").notNull(),
    canAskTeam: bool("can_ask_team").notNull(),
    templateId: text("template_id"),
    snoozedUntil: ms("snoozed_until"),
    paused: bool("paused").notNull(),
    allowedAppIds: text("allowed_app_ids"),
    helpersAllowed: bool("helpers_allowed").notNull(),
    helperConnectionIds: text("helper_connection_ids"),
    connectionId: text("connection_id").notNull(),
    model: text("model"),
    effort: text("effort"),
    permissionMode: text("permission_mode").notNull(),
    workspacePath: text("workspace_path").notNull(),
    loadProjectInstructions: bool("load_project_instructions").notNull(),
    /** The model picker's saved answer for another provider's model (T33). */
    otherModelChoice: text("other_model_choice"),
    /** The skills the bot may load, as a JSON list of ids (T43). null: none. */
    skills: text("skills"),
    /** How long replies run: short, normal, or detailed (T52). null: normal. */
    replyStyle: text("reply_style"),
    statusState: text("status_state").notNull(),
    statusActivity: text("status_activity"),
    statusPreview: text("status_preview").notNull(),
    statusUnread: integer("status_unread").notNull(),
    statusNeedsYou: bool("status_needs_you").notNull(),
    createdAt: ms("created_at").notNull(),
    updatedAt: ms("updated_at").notNull(),
    lastActivityAt: ms("last_activity_at"),
  },
  (t) => [index("bots_connection").on(t.connectionId)],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    botId: text("bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    connectionId: text("connection_id").notNull(),
    workspacePath: text("workspace_path").notNull(),
    engineSessionId: text("engine_session_id"),
    scope: text("scope").notNull(),
    parentRunId: text("parent_run_id"),
    startedAt: ms("started_at").notNull(),
    endedAt: ms("ended_at"),
    endReason: text("end_reason"),
  },
  (t) => [index("sessions_bot").on(t.botId, t.scope, t.startedAt)],
);

export const runs = sqliteTable(
  "runs",
  {
    id: text("id").primaryKey(),
    botId: text("bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    sessionId: text("session_id"),
    trigger: text("trigger").notNull(),
    triggerRef: text("trigger_ref"),
    status: text("status").notNull(),
    model: text("model"),
    effort: text("effort"),
    permissionMode: text("permission_mode").notNull(),
    error: text("error"),
    usage: text("usage"),
    queuedAt: ms("queued_at").notNull(),
    startedAt: ms("started_at"),
    endedAt: ms("ended_at"),
    parentRunId: text("parent_run_id"),
    helper: text("helper"),
    request: text("request").notNull(),
    connectionId: text("connection_id"),
    priority: integer("priority").notNull(),
    attempt: integer("attempt").notNull(),
    clientId: text("client_id"),
    /** The group chat the run works in (M2, T41). */
    groupId: text("group_id"),
  },
  (t) => [
    uniqueIndex("runs_client").on(t.botId, t.clientId),
    index("runs_group").on(t.groupId),
    index("runs_bot_status").on(t.botId, t.status),
    index("runs_status").on(t.status),
    index("runs_queued_at").on(t.queuedAt),
    index("runs_parent").on(t.parentRunId),
  ],
);

/**
 * One row per chat item. `data` holds the fields of the item's kind as JSON. `bot_id` has no
 * foreign key since M2, T41: an item of a group chat outlives its bot, so the group keeps the
 * whole conversation. Deleting a bot deletes the items of its own chat (repos/bots.ts).
 */
export const items = sqliteTable(
  "items",
  {
    id: text("id").primaryKey(),
    botId: text("bot_id").notNull(),
    runId: text("run_id"),
    sessionId: text("session_id"),
    kind: text("kind").notNull(),
    data: text("data").notNull(),
    streaming: bool("streaming").notNull(),
    fromHelper: bool("from_helper").notNull(),
    createdAt: ms("created_at").notNull(),
    updatedAt: ms("updated_at").notNull(),
    /** The group chat the item belongs to (M2, T41). null: the bot's own chat. */
    groupId: text("group_id"),
  },
  (t) => [
    index("items_bot_order").on(t.botId, t.createdAt, t.id),
    index("items_group_order").on(t.groupId, t.createdAt, t.id),
    index("items_run").on(t.runId),
    index("items_streaming").on(t.streaming),
  ],
);

export const approvals = sqliteTable(
  "approvals",
  {
    id: text("id").primaryKey(),
    botId: text("bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    runId: text("run_id").notNull(),
    itemId: text("item_id").notNull(),
    toolKind: text("tool_kind").notNull(),
    title: text("title").notNull(),
    detail: text("detail").notNull(),
    warning: text("warning"),
    status: text("status").notNull(),
    canAlwaysAllow: bool("can_always_allow").notNull(),
    expiresAt: ms("expires_at"),
    decidedAt: ms("decided_at"),
    helperLabel: text("helper_label"),
    requestId: text("request_id").notNull(),
    callId: text("call_id"),
    decision: text("decision"),
    createdAt: ms("created_at").notNull(),
    /** M2, T41. */
    groupId: text("group_id"),
    /** M2, T46. Who asked: engine, kivobot, or save. */
    origin: text("origin").notNull().default("engine"),
  },
  (t) => [index("approvals_status").on(t.status), index("approvals_run").on(t.runId)],
);

export const questions = sqliteTable(
  "questions",
  {
    id: text("id").primaryKey(),
    botId: text("bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    runId: text("run_id").notNull(),
    itemId: text("item_id").notNull(),
    questions: text("questions").notNull(),
    status: text("status").notNull(),
    answers: text("answers"),
    helperLabel: text("helper_label"),
    answeredBy: text("answered_by"),
    requestId: text("request_id").notNull(),
    createdAt: ms("created_at").notNull(),
    answeredAt: ms("answered_at"),
    /** M2, T41. */
    groupId: text("group_id"),
  },
  (t) => [index("questions_status").on(t.status), index("questions_run").on(t.runId)],
);

export const permissionRules = sqliteTable(
  "permission_rules",
  {
    id: text("id").primaryKey(),
    botId: text("bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    effect: text("effect").notNull(),
    toolKind: text("tool_kind").notNull(),
    prefix: text("prefix"),
    scope: text("scope").notNull(),
    sessionId: text("session_id"),
    createdAt: ms("created_at").notNull(),
  },
  (t) => [index("permission_rules_bot").on(t.botId)],
);

export const routines = sqliteTable(
  "routines",
  {
    id: text("id").primaryKey(),
    botId: text("bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    instruction: text("instruction").notNull(),
    schedule: text("schedule").notNull(),
    scheduleText: text("schedule_text").notNull(),
    enabled: bool("enabled").notNull(),
    missedPolicy: text("missed_policy").notNull(),
    nextRunAt: ms("next_run_at"),
    lastRunAt: ms("last_run_at"),
    lastRunStatus: text("last_run_status"),
    createdAt: ms("created_at").notNull(),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [index("routines_bot").on(t.botId), index("routines_next").on(t.nextRunAt)],
);

export const routineRuns = sqliteTable(
  "routine_runs",
  {
    id: text("id").primaryKey(),
    routineId: text("routine_id")
      .notNull()
      .references(() => routines.id, { onDelete: "cascade" }),
    runId: text("run_id"),
    status: text("status").notNull(),
    firedAt: ms("fired_at").notNull(),
    endedAt: ms("ended_at"),
    note: text("note"),
  },
  (t) => [index("routine_runs_routine").on(t.routineId, t.firedAt)],
);

export const teamMessages = sqliteTable(
  "team_messages",
  {
    id: text("id").primaryKey(),
    fromBotId: text("from_bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    toBotId: text("to_bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    reply: text("reply"),
    status: text("status").notNull(),
    repliedLate: bool("replied_late").notNull(),
    askedAt: ms("asked_at").notNull(),
    answeredAt: ms("answered_at"),
    fromRunId: text("from_run_id"),
    toRunId: text("to_run_id"),
    depth: integer("depth").notNull(),
  },
  (t) => [
    index("team_messages_from").on(t.fromBotId, t.askedAt),
    index("team_messages_to").on(t.toBotId, t.askedAt),
  ],
);

/** The ordered log behind `seq`. Trimmed to the newest 50,000 rows. */
export const events = sqliteTable("events", {
  seq: integer("seq").primaryKey({ autoIncrement: true }),
  type: text("type").notNull(),
  payload: text("payload").notNull(),
  at: ms("at").notNull(),
});

export const engineProcesses = sqliteTable("engine_processes", {
  id: text("id").primaryKey(),
  pid: integer("pid").notNull(),
  startKey: text("start_key"),
  botId: text("bot_id"),
  connectionId: text("connection_id"),
  sessionId: text("session_id"),
  startedAt: ms("started_at").notNull(),
});

/** Approvals, rule changes, mode changes, bot creation and deletion, sign-in attempts. Never content. */
export const auditLog = sqliteTable(
  "audit_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    at: ms("at").notNull(),
    action: text("action").notNull(),
    botId: text("bot_id"),
    detail: text("detail").notNull(),
  },
  (t) => [index("audit_log_at").on(t.at)],
);

/** Connected apps. Tokens never go here. */
export const appConnections = sqliteTable("app_connections", {
  appId: text("app_id").primaryKey(),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  url: text("url"),
  command: text("command"),
  state: text("state").notNull(),
  host: text("host"),
  error: text("error"),
  connectedAt: ms("connected_at"),
  meta: text("meta").notNull().default("{}"),
  createdAt: ms("created_at").notNull(),
  updatedAt: ms("updated_at").notNull(),
});

export const appToolLevels = sqliteTable(
  "app_tool_levels",
  {
    appId: text("app_id")
      .notNull()
      .references(() => appConnections.appId, { onDelete: "cascade" }),
    tool: text("tool").notNull(),
    level: text("level").notNull(),
    effect: text("effect").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.appId, t.tool] })],
);

export const shareGrants = sqliteTable(
  "share_grants",
  {
    id: text("id").primaryKey(),
    readerBotId: text("reader_bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    sourceBotId: text("source_bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    expiresAt: ms("expires_at").notNull(),
    createdAt: ms("created_at").notNull(),
    endedAt: ms("ended_at"),
  },
  (t) => [
    index("share_grants_reader").on(t.readerBotId),
    index("share_grants_source").on(t.sourceBotId),
  ],
);

/**
 * Group chats (M2, T41). `member_ids` is a JSON array of bot ids in the user's order. A
 * deleted bot leaves the list in core, so there is no foreign key here.
 */
export const groups = sqliteTable("groups", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  memberIds: text("member_ids").notNull(),
  leadId: text("lead_id"),
  snoozedUntil: ms("snoozed_until"),
  paused: bool("paused").notNull(),
  statusPreview: text("status_preview").notNull(),
  statusUnread: integer("status_unread").notNull(),
  /**
   * Every bot that has been a member, with its name and avatar as last seen, as JSON. A
   * deleted bot's messages in the group still show who wrote them.
   */
  knownMembers: text("known_members").notNull().default("{}"),
  createdAt: ms("created_at").notNull(),
  updatedAt: ms("updated_at").notNull(),
  lastActivityAt: ms("last_activity_at"),
});

/** Saved workflows (T43). The steps are JSON. */
export const workflows = sqliteTable("workflows", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  steps: text("steps").notNull(),
  routineId: text("routine_id"),
  createdAt: ms("created_at").notNull(),
  updatedAt: ms("updated_at").notNull(),
  lastRunAt: ms("last_run_at"),
});

/** One run of a workflow (T43). The steps' state is JSON. */
export const workflowRuns = sqliteTable(
  "workflow_runs",
  {
    id: text("id").primaryKey(),
    workflowId: text("workflow_id")
      .notNull()
      .references(() => workflows.id, { onDelete: "cascade" }),
    workflowName: text("workflow_name").notNull(),
    trigger: text("trigger").notNull(),
    status: text("status").notNull(),
    current: integer("current").notNull(),
    steps: text("steps").notNull(),
    startedAt: ms("started_at").notNull(),
    endedAt: ms("ended_at"),
    error: text("error"),
  },
  (t) => [
    index("workflow_runs_workflow").on(t.workflowId, t.startedAt),
    index("workflow_runs_status").on(t.status),
  ],
);

/** Every table, for the migration test and for drizzle-kit. */
export const tables = {
  meta,
  settings,
  connections,
  bots,
  sessions,
  runs,
  items,
  approvals,
  questions,
  permissionRules,
  routines,
  routineRuns,
  teamMessages,
  events,
  engineProcesses,
  auditLog,
  appConnections,
  appToolLevels,
  shareGrants,
  groups,
  workflows,
  workflowRuns,
};
