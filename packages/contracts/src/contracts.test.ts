import { describe, expect, test } from "bun:test";
import type { z } from "zod";
import { examples } from "./examples";
import * as contracts from "./index";
import { RPC_METHODS, type RpcMethod, rpcMethods } from "./rpc";

const { ids, times, items, bot, run, helperRun, customTheme } = examples;
const [stepRun] = examples.workflowRun.steps as [
  (typeof examples.workflowRun.steps)[number],
  ...unknown[],
];
const { id: _id, createdAt: _c, updatedAt: _u, ...draft } = customTheme;

type Case = { valid: unknown[]; invalid: unknown[] };

/** A copy of `value` without one key. */
function without<T extends object>(value: T, key: keyof T): Partial<T> {
  const copy = { ...value };
  delete copy[key];
  return copy;
}

function schemaOf(name: string): z.ZodType {
  return (contracts as unknown as Record<string, z.ZodType>)[name] as z.ZodType;
}

// ---- closed sets of names ----

const enumCases: Array<[schemaName: string, values: readonly string[]]> = [
  ["PermissionModeSchema", contracts.PERMISSION_MODES],
  ["EngineKindSchema", contracts.ENGINE_KINDS],
  ["AcpPresetIdSchema", contracts.ACP_PRESET_IDS],
  ["BotStateSchema", contracts.BOT_STATES],
  ["AvatarShapeSchema", contracts.AVATAR_SHAPES],
  ["AvatarColorSchema", contracts.AVATAR_COLORS],
  ["ConnectionStateSchema", contracts.CONNECTION_STATES],
  ["BillingKindSchema", contracts.BILLING_KINDS],
  ["LimitStateSchema", contracts.LIMIT_STATES],
  ["DataPathKindSchema", contracts.DATA_PATH_KINDS],
  ["SearchKindSchema", contracts.SEARCH_KINDS],
  ["ChatClearPhaseSchema", contracts.CHAT_CLEAR_PHASES],
  ["ModelListKindSchema", contracts.MODEL_LIST_KINDS],
  ["McpTransportSchema", contracts.MCP_TRANSPORTS],
  ["ModelTagSchema", contracts.MODEL_TAGS],
  ["RunTriggerSchema", contracts.RUN_TRIGGERS],
  ["RunStatusSchema", contracts.RUN_STATUSES],
  ["HelperRoleSchema", contracts.HELPER_ROLES],
  ["OtherModelChoiceSchema", contracts.OTHER_MODEL_CHOICES],
  ["ToolKindSchema", contracts.TOOL_KINDS],
  ["ToolCallStatusSchema", contracts.TOOL_CALL_STATUSES],
  ["PlanStepStatusSchema", contracts.PLAN_STEP_STATUSES],
  ["NoteKindSchema", contracts.NOTE_KINDS],
  ["ApprovalStatusSchema", contracts.APPROVAL_STATUSES],
  ["ApprovalOriginSchema", contracts.APPROVAL_ORIGINS],
  ["QuestionStatusSchema", contracts.QUESTION_STATUSES],
  ["AnswererSchema", contracts.ANSWERERS],
  ["RuleEffectSchema", contracts.RULE_EFFECTS],
  ["MissedPolicySchema", contracts.MISSED_POLICIES],
  ["RoutineRunStatusSchema", contracts.ROUTINE_RUN_STATUSES],
  ["ColorSchemeSchema", contracts.COLOR_SCHEMES],
  ["ThemeIdSchema", contracts.THEME_IDS],
  ["ThemeTokenSchema", contracts.THEME_TOKENS],
  ["ThemeSchemeSchema", contracts.THEME_SCHEMES],
  ["ChatWidthSchema", contracts.CHAT_WIDTHS],
  ["TemplateCategorySchema", contracts.TEMPLATE_CATEGORIES],
  ["BoardColumnSchema", contracts.BOARD_COLUMNS],
  ["AppKindSchema", contracts.APP_KINDS],
  ["AppAvailabilitySchema", contracts.APP_AVAILABILITIES],
  ["RegistryTransportSchema", contracts.REGISTRY_TRANSPORTS],
  ["ClientFileStatusSchema", contracts.CLIENT_FILE_STATUSES],
  ["AppStateSchema", contracts.APP_STATES],
  ["AppToolEffectSchema", contracts.APP_TOOL_EFFECTS],
  ["AppToolLevelSchema", contracts.APP_TOOL_LEVELS],
  ["ShareReasonSchema", contracts.SHARE_REASONS],
  ["MemoryScopeSchema", contracts.MEMORY_SCOPES],
  ["NoticeLevelSchema", contracts.NOTICE_LEVELS],
  ["ErrorCodeSchema", contracts.ERROR_CODES],
  ["ApprovalDecisionSchema", contracts.APPROVAL_DECISIONS],
  ["AllowScopeSchema", contracts.ALLOW_SCOPES],
  ["HandoffIncludeSchema", contracts.HANDOFF_INCLUDES],
  ["ExportPartSchema", contracts.EXPORT_PARTS],
  ["TeamExchangeStatusSchema", contracts.TEAM_EXCHANGE_STATUSES],
  ["AttachmentKindSchema", contracts.ATTACHMENT_KINDS],
  ["ImageMimeSchema", contracts.IMAGE_MIMES],
  ["SnapshotOutcomeSchema", contracts.SNAPSHOT_OUTCOMES],
  ["SpendingScopeSchema", contracts.SPENDING_SCOPES],
  ["LimitCardStatusSchema", contracts.LIMIT_CARD_STATUSES],
  ["SkillSourceSchema", contracts.SKILL_SOURCES],
  ["WorkflowStepKindSchema", contracts.WORKFLOW_STEP_KINDS],
  ["WorkflowRunStatusSchema", contracts.WORKFLOW_RUN_STATUSES],
  ["WorkflowStepStatusSchema", contracts.WORKFLOW_STEP_STATUSES],
  ["WorkflowTriggerSchema", contracts.WORKFLOW_TRIGGERS],
  ["WorkflowReviewStatusSchema", contracts.WORKFLOW_REVIEW_STATUSES],
  ["WorkflowReviewResponseSchema", contracts.WORKFLOW_REVIEW_RESPONSES],
  ["LimitResponseSchema", contracts.LIMIT_RESPONSES],
  ["CheckpointKindSchema", contracts.CHECKPOINT_KINDS],
  ["FileChangeKindSchema", contracts.FILE_CHANGE_KINDS],
  ["ChangeKindSchema", contracts.CHANGE_KINDS],
  ["ScreenStateSchema", contracts.SCREEN_STATES],
  ["ScreenControllerSchema", contracts.SCREEN_CONTROLLERS],
  ["PageKindSchema", contracts.PAGE_KINDS],
  ["PageStatusSchema", contracts.PAGE_STATUSES],
  ["MacAccessPathSchema", contracts.MAC_ACCESS_PATHS],
  ["MacAccessFallbackSchema", contracts.MAC_ACCESS_FALLBACKS],
  ["UpdateMethodSchema", contracts.UPDATE_METHODS],
  ["UpdateRowStatusSchema", contracts.UPDATE_ROW_STATUSES],
];

// ---- every other exported schema: valid examples and invalid examples ----

const cases: Record<string, Case> = {
  IdSchema: { valid: [ids.bot, "notion"], invalid: ["", "x".repeat(129), 7] },
  IsoTimeSchema: { valid: [times.t0], invalid: ["2026-11-23", "tomorrow", 1795420919] },

  AvatarSchema: {
    valid: [{ shape: "crane", color: "teal" }],
    invalid: [{ shape: "dragon", color: "teal" }, { shape: "crane" }],
  },
  BotNameSchema: { valid: ["Kivo"], invalid: ["", "   ", "x".repeat(41)] },
  BotStatusSchema: {
    valid: [bot.status],
    invalid: [
      { ...bot.status, unread: -1 },
      { ...bot.status, state: "sleeping" },
    ],
  },
  BotSchema: {
    valid: [
      bot,
      { ...bot, snoozedUntil: times.t2, allowedAppIds: ["notion"] },
      { ...bot, skills: ["small-steps", "plain-edit"] },
      { ...bot, replyStyle: "short" },
    ],
    invalid: [
      { ...bot, replyStyle: "long" },
      { ...bot, avatar: { shape: "crane", color: "neon" } },
      { ...bot, permissionMode: "yolo" },
      without(bot, "helpersAllowed"),
      { ...bot, skills: ["../etc"] },
    ],
  },
  EngineCapabilitiesSchema: {
    valid: [examples.capabilities],
    invalid: [{ ...examples.capabilities, mcp: "sse" }, without(examples.capabilities, "resume")],
  },
  ConnectionSchema: {
    valid: [
      examples.connection,
      {
        ...examples.connection,
        latestVersion: "2.2.0",
        updateCommand: "claude update",
        launchArgs: ["--debug"],
        workingFolder: null,
      },
    ],
    invalid: [
      { ...examples.connection, state: "signed_in" },
      { ...examples.connection, billing: "credit" },
      { ...examples.connection, launchArgs: [""] },
    ],
  },
  LaunchArgSchema: { valid: ["--debug"], invalid: ["", "x".repeat(501)] },
  EnvNameSchema: {
    valid: ["GEMINI_API_KEY", "_x1"],
    invalid: ["1ABC", "MY-VAR", "A B", ""],
  },
  EnvValueSchema: {
    valid: ['sk-abc "quoted" \\ back', "x".repeat(3_500)],
    invalid: ["", "two\nlines", "x".repeat(3_501), "café"],
  },
  CustomAgentSchema: {
    valid: [
      { name: "My agent", command: "/usr/local/bin/my-agent", args: ["acp"], workingFolder: null },
    ],
    invalid: [
      { name: "", command: "/usr/local/bin/my-agent", args: [], workingFolder: null },
      { name: "My agent", command: "/usr/local/bin/my-agent", args: [""], workingFolder: null },
    ],
  },
  ModelInfoSchema: {
    valid: [examples.modelInfo],
    invalid: [
      { ...examples.modelInfo, tags: ["cheap"] },
      { ...examples.modelInfo, id: "" },
    ],
  },
  RunErrorSchema: {
    valid: [{ code: "rate_limited", message: "Try again at 3 PM" }],
    invalid: [{ code: "", message: "x" }, { message: "x" }],
  },
  RunUsageSchema: {
    valid: [{}, { inputTokens: 10, outputTokens: 5, costUsd: 0.01 }],
    invalid: [{ inputTokens: -1 }, { costUsd: "cheap" }],
  },
  LimitWindowSchema: {
    valid: [
      examples.usageSummary.connections[0]?.limits?.windows[0],
      { windowMinutes: null, usedPercent: 0, resetsAt: null },
    ],
    invalid: [
      { windowMinutes: 300, usedPercent: 101, resetsAt: null },
      { windowMinutes: 300, usedPercent: 10 },
    ],
  },
  ProviderLimitsSchema: {
    valid: [
      examples.usageSummary.connections[0]?.limits,
      examples.usageSummary.connections[1]?.limits,
    ],
    invalid: [
      { state: "fine", resetsAt: null, windows: [], updatedAt: examples.times.t0 },
      { state: "ok", resetsAt: null, windows: [] },
    ],
  },
  UsageTotalsSchema: {
    valid: [
      examples.usageSummary.today,
      { runs: 0, inputTokens: 0, outputTokens: 0, costUsd: null, costRuns: 0 },
    ],
    invalid: [
      { runs: 1.5, inputTokens: 0, outputTokens: 0, costUsd: null, costRuns: 0 },
      { runs: 1, inputTokens: 0, outputTokens: 0, costUsd: null },
      { runs: 1 },
    ],
  },
  ConnectionUsageSchema: {
    valid: examples.usageSummary.connections,
    invalid: [{ connectionId: "codex", today: examples.usageSummary.today }],
  },
  UsageSummarySchema: {
    valid: [examples.usageSummary, { ...examples.usageSummary, connections: [] }],
    invalid: [{ ...examples.usageSummary, day: "today" }, without(examples.usageSummary, "today")],
  },
  UsageDaySchema: {
    valid: examples.usageHistory.days,
    invalid: [{ day: "2026-11-23" }, { day: "23/11", totals: examples.usageSummary.today }],
  },
  UsageHistorySchema: {
    valid: [examples.usageHistory, { ...examples.usageHistory, bots: [], connections: [] }],
    invalid: [
      { ...examples.usageHistory, from: "last month" },
      without(examples.usageHistory, "days"),
    ],
  },
  DataPathSchema: {
    valid: examples.dataPaths,
    invalid: [
      { kind: "cache", path: "~/x", bytes: 1 },
      { kind: "logs", path: "", bytes: 1 },
      { kind: "logs", path: "~/x", bytes: -1 },
    ],
  },
  SearchMarkSchema: {
    valid: [
      [0, 4],
      [12, 20],
    ],
    invalid: [[4, 4], [5, 2], [-1, 3], [1]],
  },
  SearchHitSchema: {
    valid: [examples.searchHit, { ...examples.searchHit, runId: null, marks: [] }],
    invalid: [
      { ...examples.searchHit, kind: "message" },
      without(examples.searchHit, "excerpt"),
      { ...examples.searchHit, createdAt: "yesterday" },
    ],
  },
  GroupNameSchema: { valid: ["Launch team"], invalid: ["", "   ", "x".repeat(41)] },
  GroupStatusSchema: {
    valid: [
      examples.group.status,
      { preview: "", unread: 0, needsYou: true, activeBotIds: [ids.bot] },
    ],
    invalid: [
      { ...examples.group.status, unread: -1 },
      without(examples.group.status, "activeBotIds"),
    ],
  },
  GroupSchema: {
    valid: [
      examples.group,
      { ...examples.group, memberIds: [], leadId: null },
      {
        ...examples.group,
        formerMembers: [{ id: "01KB0T0000000000000000GONE", name: "Sage", avatar: bot.avatar }],
      },
    ],
    invalid: [
      { ...examples.group, leadId: "01KB0T00000000000000000OTHR" },
      { ...examples.group, memberIds: [ids.bot, ids.bot] },
      {
        ...examples.group,
        memberIds: Array.from({ length: 9 }, (_, i) => `01KB0T00000000000000000${i}AA`),
      },
      without(examples.group, "paused"),
      { ...examples.group, formerMembers: [{ id: ids.bot, name: "" }] },
    ],
  },
  SearchIndexingSchema: {
    valid: [
      { done: 0, total: 0 },
      { done: 120, total: 50_000 },
    ],
    invalid: [{ done: -1, total: 3 }, { done: 1 }],
  },
  HistoryDaySchema: {
    valid: examples.historyDays,
    invalid: [
      { ...examples.historyDays[0], count: 0 },
      { ...examples.historyDays[0], day: "23/11/2026" },
      without(examples.historyDays[0] as object as { day: string }, "day"),
    ],
  },
  NotificationPrefsSchema: {
    valid: [examples.settings.notifications, { finished: true, needsYou: false, failed: false }],
    invalid: [
      { finished: true, needsYou: true },
      { finished: "yes", needsYou: true, failed: true },
    ],
  },
  ShortcutNameSchema: {
    valid: ["palette", "handOff", "sidebarAlt"],
    invalid: ["", "Palette", "hand-off", "x".repeat(41)],
  },
  ShortcutKeysSchema: {
    valid: ["mod+k", "mod+shift+h", "alt+arrowup", "mod+\\", "f5"],
    invalid: ["", "mod+", "mod+shift+", "mod k", "x".repeat(41)],
  },
  ShortcutOverridesSchema: {
    valid: [{}, { palette: "mod+p", handOff: "mod+alt+h" }],
    invalid: [{ Palette: "mod+p" }, { palette: "mod+" }, { palette: 1 }],
  },
  NewBotDefaultsSchema: {
    valid: [
      examples.settings.newBotDefaults,
      { mode: "auto_edit", connectionId: "codex", model: "gpt-6.2-sol", helpers: false },
    ],
    invalid: [
      { mode: "yolo", connectionId: null, model: null, helpers: true },
      { mode: "ask", connectionId: null, model: "", helpers: true },
      without(examples.settings.newBotDefaults, "helpers"),
    ],
  },
  AttachmentSchema: {
    valid: [examples.attachment, examples.fileAttachment, { ...examples.fileAttachment, bytes: 0 }],
    invalid: [
      { ...examples.attachment, path: "../secret.png" },
      { ...examples.attachment, path: "/Users/dev/secret.png" },
      { ...examples.attachment, path: `attachments/${ids.bot}/../../x.png` },
      { ...examples.attachment, mime: "image/svg+xml" },
      { ...examples.attachment, bytes: 20 * 1024 * 1024 + 1 },
      { ...examples.attachment, kind: "video" },
      without(examples.attachment, "path"),
    ],
  },
  RunHelperSchema: {
    valid: [examples.runHelper],
    invalid: [{ ...examples.runHelper, role: "boss" }, without(examples.runHelper, "delivered")],
  },
  RunSchema: {
    valid: [run, helperRun],
    invalid: [
      { ...run, status: "paused" },
      { ...run, trigger: "cron" },
      without(run, "parentRunId"),
    ],
  },
  PlanStepSchema: {
    valid: [{ text: "Read the code", status: "done" }],
    invalid: [{ text: "Read the code", status: "skipped" }],
  },
  ItemBaseSchema: {
    valid: [
      {
        id: ids.item,
        botId: ids.bot,
        runId: null,
        sessionId: null,
        createdAt: times.t0,
        updatedAt: times.t0,
        fromHelper: false,
      },
    ],
    invalid: [{ id: ids.item, botId: ids.bot, runId: null, sessionId: null }],
  },
  UserMessageItemSchema: {
    valid: [items.user_message],
    invalid: [without(items.user_message, "queued"), items.bot_message],
  },
  BotMessageItemSchema: {
    valid: [items.bot_message],
    invalid: [without(items.bot_message, "streaming"), items.user_message],
  },
  ReasoningItemSchema: {
    valid: [items.reasoning],
    invalid: [without(items.reasoning, "text")],
  },
  ToolCallItemSchema: {
    valid: [items.tool_call, { ...items.tool_call, input: null, diff: "@@ -1 +1 @@" }],
    invalid: [
      { ...items.tool_call, toolKind: "telepathy" },
      { ...items.tool_call, status: "paused" },
    ],
  },
  PlanItemSchema: {
    valid: [items.plan],
    invalid: [{ ...items.plan, steps: [{ text: "x", status: "maybe" }] }],
  },
  ApprovalItemSchema: {
    valid: [items.approval],
    invalid: [without(items.approval, "approvalId")],
  },
  QuestionItemSchema: {
    valid: [items.question],
    invalid: [without(items.question, "questionId")],
  },
  HelperItemSchema: {
    valid: [items.helper, { ...items.helper, aboutItemId: ids.item, resultPreview: "Looks right" }],
    invalid: [without(items.helper, "aboutItemId"), { ...items.helper, role: "boss" }],
  },
  NoteItemSchema: {
    valid: [items.note, { ...items.note, note: "helper_unavailable", ref: "grok" }],
    invalid: [{ ...items.note, note: "weather_report" }],
  },
  LimitReachedItemSchema: {
    valid: [items.limit_reached, { ...items.limit_reached, scope: "all_day", status: "ran_once" }],
    invalid: [
      { ...items.limit_reached, scope: "weekly" },
      { ...items.limit_reached, limitUsd: -1 },
      without(items.limit_reached, "connectionId"),
    ],
  },
  WorkflowReviewItemSchema: {
    valid: [
      items.workflow_review,
      { ...items.workflow_review, status: "sent_back", note: "Use last week's totals." },
      { ...items.workflow_review, instruction: null },
    ],
    invalid: [
      { ...items.workflow_review, status: "maybe" },
      { ...items.workflow_review, stepNumber: 0 },
      without(items.workflow_review, "workflowRunId"),
    ],
  },
  PageItemSchema: {
    valid: [
      items.page,
      { ...items.page, version: 1, status: "shared", pageKind: "html", fileName: "index.html" },
      { ...items.page, status: "missing", groupId: ids.group },
    ],
    invalid: [
      { ...items.page, pageKind: "svg" },
      { ...items.page, path: "/etc/hosts" },
      { ...items.page, path: "notes/../../secret.md" },
      { ...items.page, title: "x".repeat(81) },
      { ...items.page, summary: "" },
      { ...items.page, version: 0 },
      { ...items.page, bytes: 21 * 1024 * 1024 },
      without(items.page, "pageId"),
    ],
  },
  ProgressItemSchema: {
    valid: [
      items.progress,
      { ...items.progress, step: null, total: null },
      { ...items.progress, state: "done", step: 4 },
    ],
    invalid: [
      { ...items.progress, text: "" },
      { ...items.progress, text: "x".repeat(121) },
      { ...items.progress, total: 51 },
      { ...items.progress, total: 0 },
      { ...items.progress, step: 1.5 },
      { ...items.progress, state: "paused" },
    ],
  },
  ReplyStyleSchema: {
    valid: ["short", "normal", "detailed"],
    invalid: ["long", ""],
  },
  PageVersionSchema: {
    valid: [...examples.pageVersions],
    invalid: [
      { version: 0, createdAt: times.t0, bytes: 1, sha256: "a".repeat(64) },
      { version: 1, createdAt: times.t0, bytes: 1, sha256: "XYZ" },
      { version: 1, createdAt: "yesterday", bytes: 1, sha256: "a".repeat(64) },
    ],
  },
  SkillIdSchema: {
    valid: ["small-steps", "a", "plain-edit-2"],
    invalid: ["", "Small", "a--b", "-a", "a/b", "x".repeat(61)],
  },
  SkillSchema: {
    valid: [examples.skill, { ...examples.skill, source: "user", files: [] }],
    invalid: [
      { ...examples.skill, id: "Small Steps" },
      { ...examples.skill, description: "" },
      { ...examples.skill, source: "web" },
    ],
  },
  SkillFileSchema: {
    valid: [{ path: "SKILL.md", base64: "IyBIaQ==" }],
    invalid: [{ path: "", base64: "" }, { path: "SKILL.md" }],
  },
  WorkflowStepSchema: {
    valid: examples.workflow.steps,
    invalid: [
      { id: ids.workflow, kind: "bot", botId: ids.bot, instruction: "  " },
      { id: ids.workflow, kind: "wait" },
      { id: ids.workflow, kind: "review" },
    ],
  },
  WorkflowSchema: {
    valid: [examples.workflow, { ...examples.workflow, routineId: ids.routine, lastRunAt: null }],
    invalid: [
      { ...examples.workflow, steps: [] },
      { ...examples.workflow, name: "" },
      without(examples.workflow, "routineId"),
    ],
  },
  WorkflowStepRunSchema: {
    valid: examples.workflowRun.steps,
    invalid: [{ ...stepRun, status: "napping" }, without(stepRun, "runIds")],
  },
  WorkflowRunSchema: {
    valid: [
      examples.workflowRun,
      { ...examples.workflowRun, status: "completed", endedAt: times.t2, trigger: "routine" },
    ],
    invalid: [
      { ...examples.workflowRun, status: "paused" },
      { ...examples.workflowRun, steps: [] },
      without(examples.workflowRun, "current"),
    ],
  },
  ItemSchema: {
    valid: Object.values(items),
    invalid: [
      { ...items.user_message, kind: "poem" },
      without(items.bot_message, "fromHelper"),
      without(items.note, "kind"),
    ],
  },
  ApprovalSchema: {
    valid: [
      examples.approval,
      { ...examples.approval, helperLabel: "Codex GPT-6.2 Sol" },
      { ...examples.approval, origin: "save" },
    ],
    invalid: [
      { ...examples.approval, status: "maybe" },
      without(examples.approval, "helperLabel"),
      { ...examples.approval, origin: "user" },
    ],
  },
  QuestionPromptSchema: {
    valid: [
      examples.question.questions[0],
      {
        id: "q1",
        text: "Which plan?",
        options: ["Small", "Large"],
        multi: false,
        details: ["One page", null],
        recommended: 0,
      },
      { id: "q1", text: "Which?", options: ["A"], multi: false, recommended: null },
    ],
    invalid: [
      { id: "q1", text: "Which?", options: "src", multi: false },
      { id: "q1", text: "Which?", options: ["A", "B"], multi: false, details: ["one"] },
      { id: "q1", text: "Which?", options: ["A"], multi: false, details: ["x".repeat(201)] },
      { id: "q1", text: "Which?", options: ["A", "B"], multi: false, recommended: 2 },
      { id: "q1", text: "Which?", options: ["A", "B"], multi: false, recommended: -1 },
    ],
  },
  QuestionAnswersSchema: {
    valid: [{ q1: ["src"] }, {}],
    invalid: [{ q1: "src" }, ["src"]],
  },
  QuestionSchema: {
    valid: [
      examples.question,
      { ...examples.question, status: "with_bot", helperLabel: "Codex GPT-6.2 Sol" },
      { ...examples.question, status: "answered", answers: { q1: ["src"] }, answeredBy: "bot" },
    ],
    invalid: [
      { ...examples.question, questions: [] },
      { ...examples.question, answeredBy: "cat" },
      without(examples.question, "answeredBy"),
    ],
  },
  PermissionRuleSchema: {
    valid: [examples.rule, { ...examples.rule, prefix: null }],
    invalid: [{ ...examples.rule, effect: "maybe" }],
  },
  RoutineScheduleSchema: {
    valid: [examples.routine.schedule, { kind: "once", at: times.t2, tz: "America/Chicago" }],
    invalid: [
      { kind: "cron", tz: "America/Chicago" },
      { kind: "weekly", expr: "0 9 * * 1", tz: "UTC" },
    ],
  },
  RoutineSchema: {
    valid: [examples.routine, { ...examples.routine, lastRunStatus: "skipped" }],
    invalid: [
      { ...examples.routine, missedPolicy: "run_all" },
      { ...examples.routine, name: "" },
    ],
  },
  AppearanceSchema: {
    valid: [examples.appearance, { ...examples.appearance, darkThemeId: "custom-01JTHEME" }],
    invalid: [
      { ...examples.appearance, contrast: 2 },
      { ...examples.appearance, lightThemeId: "neon" },
      { ...examples.appearance, darkThemeId: "custom-../x" },
      { ...examples.appearance, interfaceSize: 9 },
    ],
  },
  SettingsSchema: {
    valid: [examples.settings],
    invalid: [
      { ...examples.settings, maxConcurrentRuns: 7 },
      { ...examples.settings, maxHelpersPerBot: 0 },
      without(examples.settings, "maxHelpersPerBot"),
      without(examples.settings, "notifications"),
      { ...examples.settings, shortcuts: { palette: "mod+ k" } },
      without(examples.settings, "spendingLimits"),
      { ...examples.settings, spendingLimits: { dailyUsd: 0, providers: {} } },
      { ...examples.settings, webSearch: { provider: "google" } },
      without(examples.settings, "webSearch"),
      without(examples.settings, "updates"),
      { ...examples.settings, updates: { dailyCheck: "yes" } },
    ],
  },
  UpdateRowSchema: {
    valid: [
      examples.updateRow,
      {
        ...examples.updateRow,
        id: "kivobot",
        label: "KivoBot",
        latestVersion: null,
        method: "none",
        methodLabel: "Unknown",
        command: null,
        status: "unknown",
        message: "Updates for KivoBot come with the Mac app.",
        canUpdate: false,
      },
    ],
    invalid: [
      { ...examples.updateRow, method: "apt" },
      { ...examples.updateRow, status: "installing" },
      without(examples.updateRow, "canUpdate"),
      { ...examples.updateRow, label: "" },
    ],
  },
  ProviderSpendingLimitSchema: {
    valid: [
      { dailyUsd: 5, monthlyUsd: 50 },
      { dailyUsd: null, monthlyUsd: null },
    ],
    invalid: [
      { dailyUsd: -1, monthlyUsd: null },
      { dailyUsd: 5 },
      { dailyUsd: 100_001, monthlyUsd: null },
    ],
  },
  SpendingLimitsSchema: {
    valid: [
      examples.settings.spendingLimits,
      { dailyUsd: 20, providers: { opencode: { dailyUsd: 5, monthlyUsd: null } } },
    ],
    invalid: [
      { dailyUsd: 20 },
      { dailyUsd: "20", providers: {} },
      { dailyUsd: null, providers: { opencode: { dailyUsd: 0, monthlyUsd: null } } },
    ],
  },
  CheckpointSchema: {
    valid: [
      examples.checkpoint,
      { ...examples.checkpoint, runId: null, kind: "before_undo", changedFiles: null },
      {
        ...examples.checkpoint,
        changedFiles: null,
        skipped: "The folder holds more than 50,000 files.",
      },
    ],
    invalid: [
      { ...examples.checkpoint, kind: "nightly" },
      { ...examples.checkpoint, changedFiles: -1 },
      without(examples.checkpoint, "skipped"),
    ],
  },
  FileChangeSchema: {
    valid: examples.fileChanges,
    invalid: [
      { path: "", change: "revert", stale: false, refused: null },
      { path: "a.txt", change: "rename", stale: false, refused: null },
      { path: "a.txt", change: "revert" },
    ],
  },
  ChangeSchema: {
    valid: [
      examples.change,
      {
        ...examples.change,
        kind: "memory",
        botId: null,
        canUndo: false,
        blocked: "Changed again since.",
      },
    ],
    invalid: [
      { ...examples.change, kind: "theme" },
      { ...examples.change, title: "" },
      without(examples.change, "noticeUntil"),
    ],
  },
  ScreenStatusSchema: {
    valid: [
      examples.screenStatus,
      {
        ...examples.screenStatus,
        available: false,
        enabled: false,
        state: "closed",
        url: null,
        title: null,
        sites: [],
        openCount: 0,
      },
    ],
    invalid: [
      { ...examples.screenStatus, state: "hidden" },
      { ...examples.screenStatus, maxOpen: 0 },
      without(examples.screenStatus, "sites"),
    ],
  },
  ScreenInputSchema: {
    valid: [
      { kind: "mouse", action: "down", x: 0.5, y: 0.25, button: "left" },
      { kind: "mouse", action: "move", x: 0, y: 1 },
      { kind: "wheel", x: 0.5, y: 0.5, dx: 0, dy: 120 },
      { kind: "key", key: "Enter" },
      { kind: "text", text: "hello" },
    ],
    invalid: [
      { kind: "mouse", action: "down", x: 1.5, y: 0 },
      { kind: "text", text: "" },
      { kind: "text", text: "x".repeat(2001) },
      { kind: "touch", x: 0, y: 0 },
    ],
  },
  TemplateRoutineSchema: {
    valid: [examples.template.routines[0]],
    invalid: [{ name: "Check", instruction: "Run the tests." }],
  },
  BotTemplateSchema: {
    valid: [examples.template, { ...examples.template, replyStyle: "detailed", strongModel: true }],
    invalid: [
      { ...examples.template, category: "games" },
      { ...examples.template, replyStyle: "long" },
      { ...examples.template, strongModel: "yes" },
    ],
  },
  RunSummarySchema: {
    valid: [examples.runSummary],
    invalid: [{ ...examples.runSummary, column: "later" }],
  },
  AppInfoSchema: {
    valid: [
      examples.app,
      examples.macApp,
      { ...examples.app, clientId: "kivobot-123", needsClient: true },
    ],
    invalid: [
      { ...examples.app, state: "online" },
      { ...examples.app, kind: "cloud" },
      { ...examples.macApp, access: { path: "shortcuts", fallback: null, denied: false } },
      { ...examples.macApp, access: null },
      without(examples.app, "needsClient"),
    ],
  },
  MacAccessSchema: {
    valid: [
      examples.macAccess,
      { path: "applescript", fallback: "no_xcode", denied: false },
      { path: "eventkit", fallback: null, denied: true },
    ],
    invalid: [
      { path: "eventkit", fallback: null },
      { path: "applescript", fallback: "no_swift", denied: false },
    ],
  },
  RegistryRemoteSchema: {
    valid: [examples.registryServer.remote],
    invalid: [
      { ...examples.registryServer.remote, transport: "stdio" },
      { ...examples.registryServer.remote, url: "not a url" },
    ],
  },
  RegistryPackageSchema: {
    valid: [
      examples.registryServer.packages[0],
      { ...examples.registryServer.packages[0], command: null },
    ],
    invalid: [{ ...examples.registryServer.packages[0], identifier: "" }],
  },
  RegistryServerSchema: {
    valid: [
      examples.registryServer,
      { ...examples.registryServer, remote: null, websiteUrl: null, logoId: null },
    ],
    invalid: [
      { ...examples.registryServer, name: "x" },
      { ...examples.registryServer, description: "x".repeat(301) },
    ],
  },
  AppToolInfoSchema: {
    valid: [examples.appTool],
    invalid: [{ ...examples.appTool, level: "sometimes" }],
  },
  ShareGrantSchema: {
    valid: [examples.shareGrant],
    invalid: [{ ...examples.shareGrant, reason: "gift" }],
  },
  TeamExchangeSchema: {
    valid: [examples.teamExchange],
    invalid: [{ ...examples.teamExchange, status: "lost" }],
  },
  RoutineRunSchema: {
    valid: [examples.routineRun],
    invalid: [{ ...examples.routineRun, status: "napping" }],
  },
  DoctorReportSchema: {
    valid: [examples.doctor],
    invalid: [without(examples.doctor, "queue"), { ...examples.doctor, processes: [{ pid: 0 }] }],
  },

  AppEventSchema: {
    valid: Object.values(examples.appEvents),
    invalid: [{ type: "bot.exploded", botId: ids.bot }, { type: "bot.deleted" }],
  },
  LiveEventSchema: {
    valid: Object.values(examples.liveEvents),
    invalid: [
      { type: "item.delta", itemId: ids.item },
      { type: "terminal.exit", code: 0 },
    ],
  },

  RpcErrorSchema: {
    valid: [{ code: "not_found", message: "No such bot" }],
    invalid: [{ code: "teapot", message: "No" }],
  },
  RequestFrameSchema: {
    valid: [examples.clientFrame],
    invalid: [
      { t: "req", id: -1, m: "app.snapshot", p: {} },
      { t: "req", id: 1, p: {} },
    ],
  },
  ClientFrameSchema: {
    valid: [examples.clientFrame],
    invalid: [{ t: "hello", protocol: 1, lastSeq: 0 }],
  },
  HelloFrameSchema: {
    valid: [examples.serverFrames.hello],
    invalid: [{ t: "hello", protocol: 2, lastSeq: 0 }],
  },
  ResponseOkFrameSchema: {
    valid: [examples.serverFrames.resOk],
    invalid: [examples.serverFrames.resError],
  },
  ResponseErrorFrameSchema: {
    valid: [examples.serverFrames.resError],
    invalid: [examples.serverFrames.resOk],
  },
  EventFrameSchema: {
    valid: [examples.serverFrames.evt],
    invalid: [{ t: "evt", seq: 0, e: examples.appEvents.notice }],
  },
  LiveFrameSchema: {
    valid: [examples.serverFrames.live],
    invalid: [{ t: "live", e: examples.appEvents.notice }],
  },
  ServerFrameSchema: {
    valid: Object.values(examples.serverFrames),
    invalid: [examples.clientFrame, { t: "res", id: 1, ok: false }],
  },

  OkSchema: { valid: [{ ok: true }], invalid: [{ ok: false }, {}] },
  NewBotSchema: {
    valid: [{ name: "Scout", avatar: { shape: "kite", color: "sky" }, connectionId: "claude" }],
    invalid: [{ name: "Scout", connectionId: "claude" }],
  },
  SettingsPatchSchema: {
    valid: [{}, { paused: true }, { appearance: { contrast: 1.2 } }],
    invalid: [{ maxConcurrentRuns: 9 }, { appearance: { lightThemeId: "neon" } }],
  },
  CustomThemeIdSchema: {
    valid: ["01JTHEME", "a_b-c"],
    invalid: ["", "../x", "a.b", "x".repeat(65)],
  },
  ThemeRefSchema: {
    valid: ["kivo", "custom-01JTHEME"],
    invalid: ["neon", "custom-", "custom-a/b"],
  },
  HexColorSchema: { valid: ["#0a0B0c"], invalid: ["#abc", "red", "#12345g"] },
  ThemeColorsSchema: {
    valid: [customTheme.colors],
    invalid: [without(customTheme.colors, "accent"), { ...customTheme.colors, text: "#fff" }],
  },
  CustomThemeSourceSchema: {
    valid: [
      { kind: "created" },
      { kind: "imported" },
      { kind: "openvsx", extensionId: "a.b", version: "1.0.0" },
    ],
    invalid: [{ kind: "openvsx" }, { kind: "stolen" }],
  },
  CustomThemeSchema: {
    valid: [customTheme, { ...customTheme, scheme: "light", source: { kind: "imported" } }],
    invalid: [
      { ...customTheme, name: "" },
      { ...customTheme, name: "x".repeat(61) },
      { ...customTheme, css: "x".repeat(20_481) },
      { ...customTheme, scheme: "system" },
    ],
  },
  CustomThemeDraftSchema: {
    valid: [draft],
    invalid: [{ ...draft, colors: {} }, without(draft, "source")],
  },
  CommunityThemeSchema: {
    valid: [examples.communityTheme, { ...examples.communityTheme, colors: [] }],
    invalid: [
      { ...examples.communityTheme, downloads: -1 },
      {
        ...examples.communityTheme,
        colors: ["#000000", "#000000", "#000000", "#000000", "#000000"],
      },
    ],
  },
};

describe("closed sets of names", () => {
  for (const [name, values] of enumCases) {
    test(name, () => {
      const schema = schemaOf(name);
      expect(schema).toBeDefined();
      for (const value of values) {
        expect(schema.safeParse(value).success).toBe(true);
      }
      expect(schema.safeParse("not-a-value").success).toBe(false);
      expect(schema.safeParse(undefined).success).toBe(false);
      expect(new Set(values).size).toBe(values.length);
    });
  }

  test("the sets the master plan counts", () => {
    expect(contracts.AVATAR_SHAPES).toHaveLength(12);
    expect(contracts.AVATAR_COLORS).toHaveLength(10);
    expect(contracts.THEME_IDS).toHaveLength(6);
    expect(contracts.ERROR_CODES).toHaveLength(8);
    // 19 in master plan 6.1, plus `helper_read_only` (T33, section 17),
    // `images_not_seen` (M2 T37), `files_changed` (M2 T39), `workflow_step` (M2 T43), and
    // `group_card` (M2 T41).
    expect(contracts.NOTE_KINDS).toHaveLength(24);
    expect(contracts.TOOL_KINDS).toHaveLength(12);
    expect(contracts.RUN_STATUSES).toHaveLength(10);
    // 9 in the master plan, plus `limit_reached` (M2, T39), `workflow_review` (M2, T43), and
    // `page` (M2, T50), and `progress` (M2, T52).
    expect(contracts.ITEM_KINDS).toHaveLength(13);
    // 18 in the master plan, plus `chat.cleared` (M2, T35), `group.updated` and
    // `group.deleted` (M2, T41).
    expect(contracts.APP_EVENT_TYPES).toHaveLength(21);
    // 6 in the master plan, plus `change.recorded` (M2, T39), `skills.changed`,
    // `workflow.updated`, and `workflow.run` (M2, T43), and `screen.updated` and
    // `screen.frame` (M2, T42), and `updates.output` and `updates.changed` (M2, T51).
    expect(contracts.LIVE_EVENT_TYPES).toHaveLength(14);
  });
});

describe("schemas", () => {
  for (const [name, { valid, invalid }] of Object.entries(cases)) {
    test(name, () => {
      const schema = schemaOf(name);
      expect(schema).toBeDefined();
      expect(valid.length).toBeGreaterThan(0);
      expect(invalid.length).toBeGreaterThan(0);
      for (const value of valid) {
        const result = schema.safeParse(value);
        if (!result.success) {
          throw new Error(`${name} rejected a valid example: ${result.error.message}`);
        }
      }
      for (const value of invalid) {
        expect(schema.safeParse(value).success).toBe(false);
      }
    });
  }

  test("every exported schema has a test case", () => {
    const exported = Object.keys(contracts)
      .filter((key) => key.endsWith("Schema"))
      .sort();
    const covered = [...enumCases.map(([name]) => name), ...Object.keys(cases)].sort();
    expect(covered).toEqual(exported);
  });

  test("every item kind, app event type, and live event type has an example", () => {
    expect(Object.keys(items).sort()).toEqual([...contracts.ITEM_KINDS].sort());
    expect(Object.keys(examples.appEvents).sort()).toEqual([...contracts.APP_EVENT_TYPES].sort());
    expect(Object.keys(examples.liveEvents).sort()).toEqual([...contracts.LIVE_EVENT_TYPES].sort());
  });
});

// ---- RPC ----

const ok = { ok: true };
const newBot = { name: "Scout", avatar: { shape: "kite", color: "sky" }, connectionId: "claude" };
const answered = {
  ...examples.question,
  status: "answered",
  answers: { q1: ["src"] },
  answeredBy: "user",
};

/** For every method: valid params, a valid result, and params that must be rejected. */
const rpcExamples: { [M in RpcMethod]: { params: unknown; result: unknown; bad: unknown } } = {
  "app.snapshot": {
    params: {},
    result: {
      settings: examples.settings,
      bots: [bot],
      connections: [examples.connection],
      approvals: [examples.approval],
      questions: [examples.question],
      groups: [examples.group],
      lastSeq: 42,
    },
    bad: null,
  },
  "app.subscribe": {
    params: { sinceSeq: 40 },
    result: { replayed: 2, lastSeq: 42 },
    bad: { sinceSeq: -1 },
  },
  "app.setSettings": {
    params: { maxConcurrentRuns: 3, appearance: { contrast: 1.2 } },
    result: examples.settings,
    bad: { maxConcurrentRuns: 9 },
  },
  "app.doctor": { params: {}, result: examples.doctor, bad: "doctor" },
  "app.stopAll": { params: {}, result: { stopped: 2 }, bad: 7 },

  "bots.create": {
    params: { ...newBot, isPrimary: false },
    result: bot,
    bad: { ...newBot, name: "" },
  },
  "bots.update": {
    params: {
      id: ids.bot,
      pinned: true,
      job: null,
      helperConnectionIds: ["codex"],
      replyStyle: "detailed",
      otherModelChoice: "once",
    },
    result: { ...bot, otherModelChoice: "once" },
    bad: { id: ids.bot, otherModelChoice: "always" },
  },
  "bots.setConnection": {
    params: { id: ids.bot, connectionId: "codex", model: "gpt-5", carrySummary: true },
    result: bot,
    bad: { id: ids.bot, connectionId: "codex", carrySummary: "yes" },
  },
  "bots.resetConversation": { params: { id: ids.bot }, result: ok, bad: {} },
  "bots.delete": { params: { id: ids.bot }, result: ok, bad: {} },
  "bots.createFromTemplate": {
    params: { templateId: "developer", connectionId: "claude", name: "Dev" },
    result: bot,
    bad: { templateId: "developer" },
  },
  "bots.snooze": {
    params: { id: ids.bot, until: times.t2 },
    result: { ...bot, snoozedUntil: times.t2 },
    bad: { id: ids.bot, until: "tomorrow" },
  },
  "bots.wake": { params: { id: ids.bot }, result: bot, bad: {} },
  "bots.setPaused": {
    params: { id: ids.bot, paused: true },
    result: { ...bot, paused: true },
    bad: { id: ids.bot, paused: "yes" },
  },

  "templates.list": { params: {}, result: { templates: [examples.template] }, bad: null },

  "chat.history": {
    params: { botId: ids.bot, limit: 50, before: ids.item },
    result: { items: Object.values(items), hasMore: false },
    bad: { botId: ids.bot, limit: 0 },
  },
  "chat.send": {
    params: {
      botId: ids.bot,
      text: "Hi",
      clientId: "c-1",
      mentions: [ids.otherBot],
      once: { connectionId: "codex", model: "gpt-5" },
    },
    result: { item: items.user_message, run },
    bad: { botId: ids.bot, text: "Hi", clientId: "c-1", once: { model: "gpt-5" } },
  },
  "chat.stop": { params: { botId: ids.bot }, result: ok, bad: {} },
  "chat.markRead": {
    params: { botId: ids.bot, read: false },
    result: ok,
    bad: { botId: ids.bot, read: "no" },
  },
  "chat.handOff": {
    params: {
      fromBotId: ids.bot,
      toBotId: ids.otherBot,
      note: "Check this",
      include: "last_answer",
    },
    result: { ...run, trigger: "handoff", status: "queued" },
    bad: { fromBotId: ids.bot, include: "last_answer" },
  },
  "chat.export": {
    params: { botId: ids.bot, part: "all" },
    result: { markdown: "# Kivo\n" },
    bad: { botId: ids.bot, part: "some" },
  },

  "approvals.respond": {
    params: { id: ids.approval, decision: "allow_always", scope: "chat" },
    result: { ...examples.approval, status: "allowed", decidedAt: times.t2 },
    bad: { id: ids.approval, decision: "maybe" },
  },
  "questions.answer": {
    params: { id: ids.question, answers: { q1: ["src"] } },
    result: answered,
    bad: { id: ids.question, answers: { q1: "src" } },
  },
  "rules.list": { params: { botId: ids.bot }, result: { rules: [examples.rule] }, bad: {} },
  "rules.delete": { params: { id: ids.rule }, result: ok, bad: {} },

  "connections.list": {
    params: {},
    result: { connections: [examples.connection] },
    bad: null,
  },
  "connections.refresh": {
    params: {},
    result: { connections: [examples.connection] },
    bad: null,
  },
  "connections.models": {
    params: { connectionId: "claude", refresh: true },
    result: { models: [examples.modelInfo] },
    bad: {},
  },
  "connections.signIn": {
    params: { connectionId: "claude" },
    result: { terminalId: ids.terminal },
    bad: {},
  },
  "connections.remove": { params: { connectionId: "claude" }, result: ok, bad: {} },
  "connections.add": {
    params: { preset: "cursor" },
    result: examples.connection,
    bad: { preset: "" },
  },
  "connections.setEnv": {
    params: { connectionId: "gemini", set: { GEMINI_API_KEY: "value" }, remove: ["OLD_NAME"] },
    result: { names: ["GEMINI_API_KEY"] },
    bad: { connectionId: "gemini", set: { "BAD NAME": "value" } },
  },
  "connections.env": {
    params: { connectionId: "gemini" },
    result: { names: ["GEMINI_API_KEY"] },
    bad: {},
  },
  "connections.update": {
    params: { id: "claude", enabled: false, displayName: null },
    result: examples.connection,
    bad: { enabled: false },
  },
  "connections.setModelPrefs": {
    params: { connectionId: "claude", modelId: "claude-opus-5-5", favorite: true },
    result: { models: [examples.modelInfo] },
    bad: { connectionId: "claude" },
  },

  "terminal.input": {
    params: { terminalId: ids.terminal, data: "y\n" },
    result: ok,
    bad: { terminalId: ids.terminal },
  },
  "terminal.resize": {
    params: { terminalId: ids.terminal, cols: 100, rows: 30 },
    result: ok,
    bad: { terminalId: ids.terminal, cols: 0, rows: 30 },
  },
  "terminal.close": { params: { terminalId: ids.terminal }, result: ok, bad: {} },

  "routines.list": {
    params: { botId: ids.bot },
    result: { routines: [examples.routine] },
    bad: {},
  },
  "routines.create": {
    params: {
      botId: ids.bot,
      name: "Morning brief",
      instruction: "Sum up what the team did yesterday.",
      schedule: examples.routine.schedule,
    },
    result: examples.routine,
    bad: { botId: ids.bot, name: "Morning brief" },
  },
  "routines.update": {
    params: { id: ids.routine, enabled: false },
    result: { ...examples.routine, enabled: false },
    bad: { enabled: false },
  },
  "routines.delete": { params: { id: ids.routine }, result: ok, bad: {} },
  "routines.runNow": { params: { id: ids.routine }, result: ok, bad: {} },
  "routines.history": {
    params: { routineId: ids.routine },
    result: { runs: [examples.routineRun] },
    bad: {},
  },

  "memory.get": {
    params: { scope: "bot", botId: ids.bot },
    result: { content: "# Job\n", path: "/Users/dev/KivoBot/MEMORY.md", updatedAt: times.t1 },
    bad: { scope: "bot" },
  },
  "memory.set": {
    params: { scope: "user", content: "Name: Dev\n" },
    result: { updatedAt: times.t1 },
    bad: { scope: "bot", content: "x" },
  },

  "runs.get": {
    params: { id: ids.run },
    result: { run, items: [items.bot_message, items.helper], helperRuns: [helperRun] },
    bad: {},
  },
  "runs.list": {
    params: { limit: 100, since: times.t0 },
    result: { runs: [examples.runSummary] },
    bad: { limit: 0 },
  },
  "runs.runAgain": { params: { id: ids.run }, result: { ...run, status: "queued" }, bad: {} },
  "runs.stop": { params: { id: ids.run }, result: ok, bad: {} },

  "shares.list": { params: { botId: ids.bot }, result: { grants: [examples.shareGrant] }, bad: {} },
  "shares.revoke": { params: { id: ids.grant }, result: ok, bad: {} },

  "apps.list": { params: {}, result: { apps: [examples.app] }, bad: null },
  "apps.connect": {
    params: { appId: "notion" },
    result: { app: examples.app, signInUrl: "https://mcp.notion.com/authorize?state=abc" },
    bad: {},
  },
  "apps.disconnect": { params: { appId: "notion" }, result: ok, bad: {} },
  "apps.removeCustom": { params: { appId: "custom-my-server" }, result: ok, bad: {} },
  "apps.addCustom": {
    params: { name: "My server", url: "https://example.com/mcp", token: "secret" },
    result: { ...examples.app, id: "custom-my-server", kind: "custom" },
    bad: { name: "My server" },
  },
  "apps.tools": { params: { appId: "notion" }, result: { tools: [examples.appTool] }, bad: {} },
  "apps.setToolLevel": {
    params: { appId: "notion", tool: "search", level: "ask_first" },
    result: { ...examples.appTool, level: "ask_first" },
    bad: { appId: "notion", tool: "search", level: "sometimes" },
  },
  "apps.registrySearch": {
    params: { query: "notes" },
    result: { servers: [examples.registryServer], nextCursor: "com.example/notes-mcp:1.2.0" },
    bad: { query: "x".repeat(101) },
  },
  "apps.setClientId": {
    params: { appId: "vercel", clientId: "kivobot-123" },
    result: { ...examples.app, clientId: "kivobot-123" },
    bad: { appId: "vercel", clientId: "" },
  },
  "apps.clientFile": {
    params: {},
    result: {
      url: "https://example.com/kivobot/client.json",
      status: "ok",
      message: "Sign-in servers can read this file.",
      document: "{}",
    },
    bad: "x",
  },

  "workspace.reveal": {
    params: { botId: ids.bot, path: "notes/plan.md", action: "reveal" },
    result: { ok: true },
    bad: { botId: ids.bot, path: "notes/plan.md", action: "delete" },
  },

  "helpers.review": {
    params: { itemId: ids.item, connectionId: "codex", model: "gpt-6.2-sol" },
    result: helperRun,
    bad: { itemId: ids.item },
  },

  "team.log": {
    params: { botId: ids.bot },
    result: { exchanges: [examples.teamExchange] },
    bad: {},
  },
  "diagnostics.export": {
    params: { includeChats: false },
    result: { path: "/Users/dev/Downloads/kivobot-diagnostics.zip" },
    bad: {},
  },
  "usage.summary": { params: {}, result: examples.usageSummary, bad: "x" },
  "usage.history": { params: { days: 30 }, result: examples.usageHistory, bad: { days: 31 } },
  "data.paths": { params: {}, result: { paths: examples.dataPaths }, bad: "x" },
  "data.exportBot": {
    params: { botId: ids.bot },
    result: {
      fileName: "kivo-chat-2026-11-23.zip",
      zipBase64: "UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==",
      bytes: 22,
    },
    bad: {},
  },
  "data.exportGroup": {
    params: { groupId: ids.group },
    result: {
      fileName: "launch-team-chat-2026-11-23.zip",
      zipBase64: "UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==",
      bytes: 22,
    },
    bad: { botId: ids.bot },
  },
  "data.clearHistory": {
    params: { botId: ids.bot, undo: true },
    result: { count: 12, undoUntil: examples.times.t1 },
    bad: { botId: ids.bot, undo: "yes" },
  },
  "snapshots.capture": {
    params: { botId: ids.bot },
    result: { outcome: "captured", attachment: examples.attachment },
    bad: { botId: "../x" },
  },
  "search.query": {
    params: { text: '"tests pass" -flaky', botId: ids.bot, kind: "replies", from: times.t0 },
    result: {
      hits: [examples.searchHit],
      nextCursor: "42",
      indexing: { done: 10, total: 100 },
      ignoredTerms: 0,
    },
    bad: { text: "x", kind: "everything" },
  },
  "search.days": {
    params: { botId: ids.bot },
    result: { days: examples.historyDays },
    bad: { botId: "../x" },
  },
  "checkpoints.list": {
    params: { botId: ids.bot },
    result: { checkpoints: [examples.checkpoint] },
    bad: {},
  },
  "checkpoints.preview": {
    params: { id: examples.checkpoint.id },
    result: { checkpoint: examples.checkpoint, files: examples.fileChanges, total: 3 },
    bad: { id: "" },
  },
  "checkpoints.restore": {
    params: { id: examples.checkpoint.id, include: ["notes/plan.md"] },
    result: {
      restored: 3,
      left: 1,
      undo: { ...examples.checkpoint, kind: "before_undo", changedFiles: null },
    },
    bad: {},
  },
  "changes.recent": { params: {}, result: { changes: [examples.change] }, bad: "x" },
  "changes.undo": {
    params: { id: examples.change.id },
    result: { ...examples.change, undoneAt: examples.times.t1, canUndo: false },
    bad: {},
  },
  "limits.respond": {
    params: { itemId: items.limit_reached.id, response: "run_once" },
    result: { ...items.limit_reached, status: "ran_once" },
    bad: { itemId: items.limit_reached.id, response: "raise" },
  },
  "groups.list": { params: {}, result: { groups: [examples.group] }, bad: null },
  "groups.create": {
    params: { name: "Launch team", memberIds: [ids.bot, ids.otherBot] },
    result: examples.group,
    bad: { name: "Launch team", memberIds: [ids.bot] },
  },
  "groups.update": {
    params: { id: ids.group, leadId: ids.otherBot, snoozedUntil: null, paused: true },
    result: { ...examples.group, leadId: ids.otherBot, paused: true },
    bad: { id: ids.group, memberIds: [ids.bot] },
  },
  "groups.delete": { params: { id: ids.group }, result: ok, bad: {} },
  "groups.history": {
    params: { groupId: ids.group, limit: 50 },
    result: { items: [{ ...items.user_message, groupId: ids.group }], hasMore: false },
    bad: { groupId: ids.group, limit: 0 },
  },
  "groups.stop": { params: { groupId: ids.group }, result: { stopped: 2 }, bad: {} },
  "groups.markRead": {
    params: { groupId: ids.group, read: false },
    result: ok,
    bad: { groupId: ids.group, read: "no" },
  },
  "groups.export": {
    params: { groupId: ids.group, part: "all" },
    result: { markdown: "# Launch team\n" },
    bad: { groupId: ids.group, part: "some" },
  },
  "skills.list": { params: {}, result: { skills: [examples.skill] }, bad: "x" },
  "skills.get": {
    params: { id: examples.skill.id },
    result: { skill: examples.skill, instructions: "Change one thing at a time." },
    bad: { id: "../x" },
  },
  "skills.save": {
    params: { name: "Small steps", description: "One change at a time.", instructions: "Go." },
    result: examples.skill,
    bad: { name: "", description: "x", instructions: "" },
  },
  "skills.import": {
    params: { files: [{ path: "small-steps/SKILL.md", base64: "IyBIaQ==" }] },
    result: examples.skill,
    bad: { files: [] },
  },
  "skills.delete": { params: { id: examples.skill.id }, result: ok, bad: { id: "A B" } },
  "workflows.list": { params: {}, result: { workflows: [examples.workflow] }, bad: "x" },
  "workflows.save": {
    params: {
      name: "Weekly report",
      steps: [
        { kind: "bot", botId: ids.bot, instruction: "Write the report." },
        { kind: "review", instruction: null },
      ],
    },
    result: examples.workflow,
    bad: { name: "Weekly report", steps: [] },
  },
  "workflows.delete": { params: { id: ids.workflow }, result: ok, bad: {} },
  "workflows.run": { params: { id: ids.workflow }, result: examples.workflowRun, bad: {} },
  "workflows.stop": {
    params: { id: ids.workflowRun },
    result: { ...examples.workflowRun, status: "stopped", endedAt: times.t2 },
    bad: { id: "" },
  },
  "workflows.runs": {
    params: { workflowId: ids.workflow, limit: 10 },
    result: { runs: [examples.workflowRun] },
    bad: { limit: 0 },
  },
  "workflows.review": {
    params: { itemId: items.workflow_review.id, response: "send_back", note: "Use last week." },
    result: { ...items.workflow_review, status: "sent_back", note: "Use last week." },
    bad: { itemId: items.workflow_review.id, response: "send_back" },
  },
  "workflows.setSchedule": {
    params: {
      id: ids.workflow,
      schedule: { kind: "cron", expr: "0 9 * * 1", tz: "Europe/London" },
      enabled: true,
    },
    result: { ...examples.workflow, routineId: ids.routine },
    bad: { id: ids.workflow },
  },
  "screen.status": { params: { botId: ids.bot }, result: examples.screenStatus, bad: {} },
  "screen.update": {
    params: { botId: ids.bot, enabled: false, forgetSite: "example.com" },
    result: { ...examples.screenStatus, botEnabled: false, enabled: false, sites: [] },
    bad: { botId: ids.bot, enabled: "yes" },
  },
  "screen.watch": {
    params: { botId: ids.bot, watching: true },
    result: { ok: true },
    bad: { botId: ids.bot },
  },
  "screen.control": {
    params: { botId: ids.bot, control: "user" },
    result: { ...examples.screenStatus, control: "user" },
    bad: { botId: ids.bot, control: "both" },
  },
  "screen.input": {
    params: { botId: ids.bot, input: { kind: "key", key: "Enter" } },
    result: { ok: true },
    bad: { botId: ids.bot, input: { kind: "key", key: "" } },
  },
  "screen.openWindow": {
    params: { botId: ids.bot },
    result: { ...examples.screenStatus, state: "window", control: "user" },
    bad: { botId: "../x" },
  },
  "screen.close": {
    params: { botId: ids.bot },
    result: { ...examples.screenStatus, state: "closed", openCount: 0 },
    bad: {},
  },
  "pages.get": {
    params: { pageId: ids.page },
    result: { page: items.page, versions: examples.pageVersions },
    bad: { pageId: "" },
  },
  "pages.frameUrl": {
    params: { pageId: ids.page, version: 1 },
    result: {
      url: "http://localhost:51234/v/abcdefghijklmnopqrstuv/index.html",
      expiresAt: times.t2,
    },
    bad: { pageId: ids.page, version: 0 },
  },
  "pages.open": {
    params: { pageId: ids.page, target: "finder" },
    result: { ok: true },
    bad: { pageId: ids.page, target: "trash" },
  },
  "webSearch.status": {
    params: {},
    result: { provider: "tavily", keySaved: true, usedThisMonth: 132, monthlyLimit: 1000 },
    bad: "x",
  },
  "webSearch.setKey": { params: { key: "tvly-example" }, result: { ok: true }, bad: {} },
  "webSearch.test": {
    params: {},
    result: { ok: false, message: "The key was refused. Check it and save it again." },
    bad: "x",
  },
  "updates.list": {
    params: {},
    result: { rows: [examples.updateRow], checkedAt: times.t0, jobId: null },
    bad: null,
  },
  "updates.check": {
    params: {},
    result: { rows: [examples.updateRow], checkedAt: null, jobId: ids.updateJob },
    bad: null,
  },
  "updates.start": {
    params: { ids: ["opencode", "claude"], stopRunning: false },
    result: { jobId: ids.updateJob, waitingForBots: [ids.bot] },
    bad: { ids: [], stopRunning: false },
  },
  "updates.cancel": {
    params: { jobId: ids.updateJob },
    result: { ok: true },
    bad: {},
  },
  "themes.list": { params: {}, result: { themes: [customTheme] }, bad: "x" },
  "themes.save": {
    params: { ...draft, id: customTheme.id },
    result: customTheme,
    bad: { ...draft, colors: { ...draft.colors, bg: "red" } },
  },
  "themes.remove": { params: { id: customTheme.id }, result: { ok: true }, bad: { id: "../x" } },
  "themes.searchCommunity": {
    params: { query: "nord" },
    result: { results: [examples.communityTheme] },
    bad: { query: "x".repeat(101) },
  },
  "themes.importCommunity": {
    params: { extensionId: "arcticicestudio.nord-visual-studio-code", version: "0.19.0" },
    result: { drafts: [draft] },
    bad: { extensionId: "arcticicestudio.nord-visual-studio-code" },
  },
};

/** Typed out from the table in master plan 6.2, one name per method. */
const methodsInThePlan = [
  "app.snapshot",
  "app.subscribe",
  "app.setSettings",
  "app.doctor",
  "bots.create",
  "bots.update",
  "bots.setConnection",
  "bots.resetConversation",
  "bots.delete",
  "bots.createFromTemplate",
  "templates.list",
  "chat.history",
  "chat.send",
  "chat.stop",
  "chat.markRead",
  "approvals.respond",
  "questions.answer",
  "rules.list",
  "rules.delete",
  "connections.list",
  "connections.refresh",
  "connections.models",
  "connections.signIn",
  "connections.remove",
  "connections.add",
  "connections.update",
  "connections.setModelPrefs",
  "connections.setEnv",
  "connections.env",
  "terminal.input",
  "terminal.resize",
  "terminal.close",
  "routines.list",
  "routines.create",
  "routines.update",
  "routines.delete",
  "routines.runNow",
  "routines.history",
  "memory.get",
  "memory.set",
  "runs.get",
  "runs.list",
  "runs.runAgain",
  "app.stopAll",
  "bots.snooze",
  "bots.wake",
  "bots.setPaused",
  "chat.handOff",
  "chat.export",
  "shares.list",
  "shares.revoke",
  "apps.list",
  "apps.connect",
  "apps.disconnect",
  "apps.addCustom",
  "apps.tools",
  "apps.setToolLevel",
  "apps.removeCustom",
  "runs.stop",
  "helpers.review",
  "team.log",
  "diagnostics.export",
  // T27, granted by the lead (master plan section 17).
  "themes.list",
  "themes.save",
  "themes.remove",
  "themes.searchCommunity",
  "themes.importCommunity",
  // M2 T32, granted by the lead (docs/plans/m2/M2-plan.md).
  "usage.summary",
  // M2 T35, granted by the lead (docs/plans/m2/T35-T37-wave-b.md).
  "usage.history",
  "data.paths",
  "data.exportBot",
  "data.clearHistory",
  // M2 T46 (docs/plans/m2/T38-T46-wave-c.md, item 8): a group's zip export.
  "data.exportGroup",
  // M2 T37, granted by the lead (docs/plans/m2/T35-T37-wave-b.md).
  "snapshots.capture",
  // M2 T38 (docs/plans/m2/T38-T46-wave-c.md).
  "search.query",
  "search.days",
  // M2 T39, granted by the lead (docs/plans/m2/T38-T46-wave-c.md). `limits.respond` is the
  // builder's addition for the card's Run once anyway and Cancel; listed in the handoff.
  "checkpoints.list",
  "checkpoints.preview",
  "checkpoints.restore",
  "changes.recent",
  "changes.undo",
  "limits.respond",
  // M2 T41, granted by the lead (docs/plans/m2/T38-T46-wave-c.md). The packet names
  // create, update, delete and list; history, stop, markRead and export are the builder's,
  // listed in the handoff.
  "groups.list",
  "groups.create",
  "groups.update",
  "groups.delete",
  "groups.history",
  "groups.stop",
  "groups.markRead",
  "groups.export",
  // M2 T43, granted by the lead (docs/plans/m2/T38-T46-wave-c.md): RPCs for each entity.
  "skills.list",
  "skills.get",
  "skills.save",
  "skills.import",
  "skills.delete",
  "workflows.list",
  "workflows.save",
  "workflows.delete",
  "workflows.run",
  "workflows.stop",
  "workflows.runs",
  "workflows.review",
  "workflows.setSchedule",
  // M2 T42 (docs/plans/m2/T38-T46-wave-c.md): the builder's additions for the Screen tab,
  // listed in the handoff.
  "screen.status",
  "screen.update",
  "screen.watch",
  "screen.control",
  "screen.input",
  "screen.openWindow",
  "screen.close",
  // M2 T45 (docs/plans/m2/T38-T46-wave-c.md): the builder's additions for registry search
  // and apps that need a client file, listed in the handoff.
  "apps.registrySearch",
  "apps.setClientId",
  "apps.clientFile",
  // M2 T50, granted by the lead (docs/plans/m2/T47-T52-ui-round-3-packets.md).
  "pages.get",
  "pages.frameUrl",
  "pages.open",
  // M2 T49 (docs/plans/m2/T47-T52-ui-round-3-packets.md), granted by the lead.
  "workspace.reveal",
  // M2 T52 (docs/plans/m2/T47-T52-ui-round-3-packets.md), granted by the lead.
  "webSearch.status",
  "webSearch.setKey",
  "webSearch.test",
  // M2 T51 (docs/plans/m2/T47-T52-ui-round-3-packets.md): one-click updates, granted there.
  "updates.list",
  "updates.check",
  "updates.start",
  "updates.cancel",
];

describe("rpc", () => {
  test("the methods are exactly the ones in the master plan", () => {
    expect(methodsInThePlan).toHaveLength(124);
    expect(new Set(methodsInThePlan).size).toBe(124);
    const actual: string[] = [...RPC_METHODS].sort();
    expect(actual).toEqual([...methodsInThePlan].sort());
    expect(Object.keys(rpcExamples).sort()).toEqual([...methodsInThePlan].sort());
  });

  for (const method of RPC_METHODS) {
    test(method, () => {
      const entry = rpcMethods[method];
      const example = rpcExamples[method];
      const params = entry.params.safeParse(example.params);
      if (!params.success) {
        throw new Error(`${method} rejected valid params: ${params.error.message}`);
      }
      const result = entry.result.safeParse(example.result);
      if (!result.success) {
        throw new Error(`${method} rejected a valid result: ${result.error.message}`);
      }
      expect(entry.params.safeParse(example.bad).success).toBe(false);
      expect(entry.params.safeParse("not an object").success).toBe(false);
      expect(entry.result.safeParse(undefined).success).toBe(false);
    });
  }

  test("isRpcMethod", () => {
    expect(contracts.isRpcMethod("chat.send")).toBe(true);
    expect(contracts.isRpcMethod("chat.sendAll")).toBe(false);
    expect(contracts.isRpcMethod("toString")).toBe(false);
  });

  test("chat.send takes text, attachments, or both, and at most ten attachments", () => {
    const { params } = rpcMethods["chat.send"];
    const base = { botId: ids.bot, clientId: "c-1" };
    expect(params.safeParse({ ...base, text: "Hi" }).success).toBe(true);
    expect(params.safeParse({ ...base, text: "", attachments: [ids.attachment] }).success).toBe(
      true,
    );
    expect(params.safeParse({ ...base, text: "  " }).success).toBe(false);
    expect(params.safeParse({ ...base, text: "", attachments: [] }).success).toBe(false);
    const eleven = Array.from({ length: 11 }, (_, i) => `01KATTACH0000000000000000${i % 10}`);
    expect(params.safeParse({ ...base, text: "Hi", attachments: eleven }).success).toBe(false);
    expect(params.safeParse({ ...base, text: "Hi", attachments: ["../etc"] }).success).toBe(false);
  });

  test("a user message may carry attachments, and one stored before T37 still parses", () => {
    const item = { ...examples.items.user_message, attachments: [examples.attachment] };
    expect(contracts.ItemSchema.safeParse(item).success).toBe(true);
    expect(contracts.ItemSchema.safeParse(examples.items.user_message).success).toBe(true);
  });

  test("chat.send goes to a bot or a group, and a group message is text only", () => {
    const { params } = rpcMethods["chat.send"];
    const base = { text: "Hi", clientId: "c-1" };
    expect(params.safeParse({ ...base, groupId: ids.group }).success).toBe(true);
    expect(params.safeParse({ ...base, groupId: ids.group, mentions: [ids.bot] }).success).toBe(
      true,
    );
    expect(params.safeParse(base).success).toBe(false);
    expect(params.safeParse({ ...base, botId: ids.bot, groupId: ids.group }).success).toBe(false);
    expect(
      params.safeParse({ ...base, groupId: ids.group, attachments: [ids.attachment] }).success,
    ).toBe(false);
    expect(
      params.safeParse({ ...base, groupId: ids.group, once: { connectionId: "codex" } }).success,
    ).toBe(false);
  });

  test("items, runs, and cards of a group carry its id; older ones still parse", () => {
    const item = { ...items.bot_message, groupId: ids.group };
    expect(contracts.ItemSchema.safeParse(item).success).toBe(true);
    expect(contracts.RunSchema.safeParse({ ...run, groupId: ids.group }).success).toBe(true);
    expect(
      contracts.ApprovalSchema.safeParse({ ...examples.approval, groupId: ids.group }).success,
    ).toBe(true);
    expect(contracts.ApprovalSchema.safeParse(examples.approval).success).toBe(true);
  });

  test("chat.handOff takes exactly one target", () => {
    const { params } = rpcMethods["chat.handOff"];
    const base = { fromBotId: ids.bot, include: "all" };
    expect(params.safeParse({ ...base, toBotId: ids.otherBot }).success).toBe(true);
    expect(params.safeParse({ ...base, newBot }).success).toBe(true);
    expect(params.safeParse({ ...base, toBotId: ids.otherBot, newBot }).success).toBe(false);
    expect(params.safeParse(base).success).toBe(false);
  });

  test("memory needs a bot id only for the bot scope", () => {
    const get = rpcMethods["memory.get"].params;
    expect(get.safeParse({ scope: "user" }).success).toBe(true);
    expect(get.safeParse({ scope: "bot", botId: ids.bot }).success).toBe(true);
    expect(get.safeParse({ scope: "bot" }).success).toBe(false);
    const set = rpcMethods["memory.set"].params;
    expect(set.safeParse({ scope: "bot", botId: ids.bot, content: "" }).success).toBe(true);
    expect(set.safeParse({ scope: "user", content: "x".repeat(32_769) }).success).toBe(false);
  });

  test("apps.addCustom takes a web address or a command, and a token only with an address", () => {
    const { params } = rpcMethods["apps.addCustom"];
    expect(params.safeParse({ name: "A", url: "https://example.com/mcp" }).success).toBe(true);
    expect(params.safeParse({ name: "A", command: "bunx my-server" }).success).toBe(true);
    expect(
      params.safeParse({ name: "A", url: "https://example.com/mcp", command: "bunx my-server" })
        .success,
    ).toBe(false);
    expect(params.safeParse({ name: "A", command: "bunx my-server", token: "t" }).success).toBe(
      false,
    );
    expect(params.safeParse({ name: "A", url: "not a url" }).success).toBe(false);
  });

  test("bots.update can clear a field with null and cannot change the id away", () => {
    const { params } = rpcMethods["bots.update"];
    const cleared = params.safeParse({ id: ids.bot, job: null, model: null, allowedAppIds: null });
    expect(cleared.success).toBe(true);
    expect(params.safeParse({ id: ids.bot, permissionMode: "yolo" }).success).toBe(false);
    expect(params.safeParse({ id: ids.bot, name: "x".repeat(41) }).success).toBe(false);
  });
});

describe("defaults", () => {
  test("the default appearance and settings are valid", () => {
    expect(contracts.AppearanceSchema.safeParse(contracts.DEFAULT_APPEARANCE).success).toBe(true);
    const settings = contracts.defaultSettings({ timeZone: "America/Chicago", memoryGb: 16 });
    expect(contracts.SettingsSchema.safeParse(settings).success).toBe(true);
    expect(settings.maxConcurrentRuns).toBe(2);
    expect(settings.maxHelpersPerBot).toBe(3);
    expect(settings.fullAutoAllowed).toBe(false);
    expect(settings.backgroundCardMinutes).toBe(30);
    expect(settings.defaultPermissionMode).toBe("ask");
    expect(settings.notifications).toEqual({ finished: false, needsYou: true, failed: true });
    expect(settings.shortcuts).toEqual({});
    expect(settings.newBotDefaults).toEqual({
      mode: "ask",
      connectionId: null,
      model: null,
      helpers: true,
    });
    expect(settings.spendingLimits).toEqual({ dailyUsd: null, providers: {} });
  });

  test("a settings patch may hold part of the spending limits (T39)", () => {
    const { SettingsPatchSchema } = contracts;
    expect(SettingsPatchSchema.safeParse({ spendingLimits: { dailyUsd: 10 } }).success).toBe(true);
    expect(
      SettingsPatchSchema.safeParse({
        spendingLimits: { providers: { opencode: { dailyUsd: 2, monthlyUsd: null } } },
      }).success,
    ).toBe(true);
    expect(SettingsPatchSchema.safeParse({ spendingLimits: { dailyUsd: -1 } }).success).toBe(false);
  });

  test("a settings patch may hold part of the notifications and new-bot defaults", () => {
    const { SettingsPatchSchema } = contracts;
    expect(SettingsPatchSchema.safeParse({ notifications: { finished: true } }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ newBotDefaults: { helpers: false } }).success).toBe(
      true,
    );
    expect(SettingsPatchSchema.safeParse({ shortcuts: { palette: "mod+p" } }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ notifications: { finished: 1 } }).success).toBe(false);
  });

  test("the cap on bots working at once follows the machine's memory", () => {
    expect(contracts.defaultMaxConcurrentRuns(8)).toBe(1);
    expect(contracts.defaultMaxConcurrentRuns(4)).toBe(1);
    expect(contracts.defaultMaxConcurrentRuns(16)).toBe(2);
    expect(contracts.defaultMaxConcurrentRuns(36)).toBe(4);
    expect(contracts.defaultMaxConcurrentRuns(128)).toBe(4);
  });

  test("the protocol version is 1", () => {
    expect(contracts.PROTOCOL_VERSION).toBe(1);
  });
});

describe("always allow reach", () => {
  test("matches the rule matcher's cases", () => {
    expect(contracts.alwaysAllowReach("shell", "git status")).toBe("command_with_arguments");
    expect(contracts.alwaysAllowReach("shell", "bun test")).toBe("exact");
    expect(contracts.alwaysAllowReach("shell", "env FOO=1 ls")).toBe("exact");
    expect(contracts.alwaysAllowReach("shell", "FOO=1 /usr/bin/python3 x.py")).toBe("exact");
    expect(contracts.alwaysAllowReach("file_edit", "/Users/dev/app")).toBe("path_and_inside");
    expect(contracts.alwaysAllowReach("file_edit", "app/x.ts")).toBe("exact");
    expect(contracts.alwaysAllowReach("web_fetch", "https://example.com")).toBe("prefix");
    expect(contracts.alwaysAllowReach("shell", "  ")).toBeNull();
  });
});
