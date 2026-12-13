import { z } from "zod";

// Every closed set of names in master plan 6.1 to 6.3.
// Each one is a `const` array, so the UI can list the values, plus a schema and a type.

export const PERMISSION_MODES = ["read_only", "ask", "auto_edit", "full_auto"] as const;
export const PermissionModeSchema = z.enum(PERMISSION_MODES);
export type PermissionMode = z.infer<typeof PermissionModeSchema>;

export const ENGINE_KINDS = ["claude", "codex", "acp", "mock"] as const;
export const EngineKindSchema = z.enum(ENGINE_KINDS);
export type EngineKind = z.infer<typeof EngineKindSchema>;

/**
 * The ACP presets KivoBot knows (master plan 4.4, M2 T40). A connection of kind `acp` names one
 * in `preset`. `custom` is an agent the user describes: command, arguments, working folder.
 */
export const ACP_PRESET_IDS = [
  "opencode",
  "cursor",
  "grok",
  "gemini",
  "goose",
  "qwen",
  "kimi",
  "copilot",
  "kiro",
  "antigravity",
  "hermes",
  "custom",
] as const;
export const AcpPresetIdSchema = z.enum(ACP_PRESET_IDS);
export type AcpPresetId = z.infer<typeof AcpPresetIdSchema>;

export const BOT_STATES = [
  "idle",
  "thinking",
  "working",
  "waiting_approval",
  "waiting_user",
  "blocked",
  "done",
  "error",
  "offline",
] as const;
export const BotStateSchema = z.enum(BOT_STATES);
export type BotState = z.infer<typeof BotStateSchema>;

/** Paper folds (master plan 8.4). T03 may swap one that fails the outline test, with the lead's agreement. */
export const AVATAR_SHAPES = [
  "crane",
  "fox",
  "boat",
  "kite",
  "fan",
  "leaf",
  "shell",
  "whale",
  "swan",
  "peak",
  "gem",
  "star",
] as const;
export const AvatarShapeSchema = z.enum(AVATAR_SHAPES);
export type AvatarShape = z.infer<typeof AvatarShapeSchema>;

export const AVATAR_COLORS = [
  "ember",
  "amber",
  "lime",
  "mint",
  "teal",
  "sky",
  "indigo",
  "violet",
  "rose",
  "slate",
] as const;
export const AvatarColorSchema = z.enum(AVATAR_COLORS);
export type AvatarColor = z.infer<typeof AvatarColorSchema>;

export const CONNECTION_STATES = [
  "checking",
  "connected",
  "needs_sign_in",
  "not_installed",
  "untested_version",
  "error",
] as const;
export const ConnectionStateSchema = z.enum(CONNECTION_STATES);
export type ConnectionState = z.infer<typeof ConnectionStateSchema>;

export const BILLING_KINDS = ["plan", "api_key", "free", "local", "unknown"] as const;
export const BillingKindSchema = z.enum(BILLING_KINDS);
export type BillingKind = z.infer<typeof BillingKindSchema>;

export const MODEL_LIST_KINDS = ["dynamic", "static", "none"] as const;
export const ModelListKindSchema = z.enum(MODEL_LIST_KINDS);
export type ModelListKind = z.infer<typeof ModelListKindSchema>;

export const MCP_TRANSPORTS = ["http", "stdio", "both", "none"] as const;
export const McpTransportSchema = z.enum(MCP_TRANSPORTS);
export type McpTransport = z.infer<typeof McpTransportSchema>;

export const MODEL_TAGS = ["free", "local", "plan", "paid", "experimental"] as const;
export const ModelTagSchema = z.enum(MODEL_TAGS);
export type ModelTag = z.infer<typeof ModelTagSchema>;

export const RUN_TRIGGERS = [
  "user",
  "routine",
  "peer",
  "reply",
  "handoff",
  "helper",
  "system",
] as const;
export const RunTriggerSchema = z.enum(RUN_TRIGGERS);
export type RunTrigger = z.infer<typeof RunTriggerSchema>;

export const RUN_STATUSES = [
  "queued",
  "starting",
  "running",
  "waiting_approval",
  "waiting_user",
  "completed",
  "failed",
  "cancelled",
  "interrupted",
  "expired",
] as const;
export const RunStatusSchema = z.enum(RUN_STATUSES);
export type RunStatus = z.infer<typeof RunStatusSchema>;

export const HELPER_ROLES = ["do", "review", "research"] as const;
export const HelperRoleSchema = z.enum(HELPER_ROLES);
export type HelperRole = z.infer<typeof HelperRoleSchema>;

/**
 * What the model picker does, without asking, when the user picks a model of another provider
 * (T33): `switch` moves the bot there, `once` sends only the next message to a one-off helper.
 */
export const OTHER_MODEL_CHOICES = ["switch", "once"] as const;
export const OtherModelChoiceSchema = z.enum(OTHER_MODEL_CHOICES);
export type OtherModelChoice = z.infer<typeof OtherModelChoiceSchema>;

export const TOOL_KINDS = [
  "shell",
  "file_read",
  "file_edit",
  "file_write",
  "search",
  "web_fetch",
  "web_search",
  "browser",
  "mcp",
  "subagent",
  "todo",
  "other",
] as const;
export const ToolKindSchema = z.enum(TOOL_KINDS);
export type ToolKind = z.infer<typeof ToolKindSchema>;

export const TOOL_CALL_STATUSES = ["running", "completed", "failed", "denied"] as const;
export const ToolCallStatusSchema = z.enum(TOOL_CALL_STATUSES);
export type ToolCallStatus = z.infer<typeof ToolCallStatusSchema>;

export const PLAN_STEP_STATUSES = ["pending", "active", "done"] as const;
export const PlanStepStatusSchema = z.enum(PLAN_STEP_STATUSES);
export type PlanStepStatus = z.infer<typeof PlanStepStatusSchema>;

export const NOTE_KINDS = [
  "session_started",
  "conversation_reset",
  "engine_changed",
  "run_stopped",
  "run_failed",
  "run_interrupted",
  "rate_limited",
  "routine_run",
  "routine_saved",
  "bot_created",
  "peer_request_in",
  "peer_request_out",
  "peer_reply",
  "card_expired",
  "handoff_out",
  "handoff_in",
  "app_connect",
  "back_from_snooze",
  "helper_unavailable",
  /** "Ask once" ran Read only because the bot was working in the same folder (T33). */
  "helper_read_only",
  /** The engine cannot take images, so it got the image's path only (T37). */
  "images_not_seen",
  /** A run changed files in the bot's workspace. `ref` is the checkpoint taken before it (T39). */
  "files_changed",
  /**
   * A card of this bot's waits in a group chat (M2, T41). `ref` is the group id. The bot's own
   * chat shows "In the group <name>" with a link.
   */
  "group_card",
  /** A workflow started a step in this bot's chat. `ref` is the workflow run (T43). */
  "workflow_step",
] as const;
export const NoteKindSchema = z.enum(NOTE_KINDS);
export type NoteKind = z.infer<typeof NoteKindSchema>;

/**
 * Who asked for an approval (M2, T46). `engine`: the agent program wants to run a tool.
 * `kivobot`: one of KivoBot's own tools wants to act, such as an app or the browser. `save`:
 * one of KivoBot's own tools wants to save something new (a routine, a bot), so the card reads
 * Save and Don't save.
 */
export const APPROVAL_ORIGINS = ["engine", "kivobot", "save"] as const;
export const ApprovalOriginSchema = z.enum(APPROVAL_ORIGINS);
export type ApprovalOrigin = z.infer<typeof ApprovalOriginSchema>;

export const APPROVAL_STATUSES = ["pending", "allowed", "denied", "expired", "cancelled"] as const;
export const ApprovalStatusSchema = z.enum(APPROVAL_STATUSES);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

/** `with_bot`: a helper asked, and its bot has the first go (master plan 4.20). */
export const QUESTION_STATUSES = [
  "pending",
  "with_bot",
  "answered",
  "cancelled",
  "expired",
] as const;
export const QuestionStatusSchema = z.enum(QUESTION_STATUSES);
export type QuestionStatus = z.infer<typeof QuestionStatusSchema>;

export const ANSWERERS = ["user", "bot"] as const;
export const AnswererSchema = z.enum(ANSWERERS);
export type Answerer = z.infer<typeof AnswererSchema>;

export const RULE_EFFECTS = ["allow", "deny"] as const;
export const RuleEffectSchema = z.enum(RULE_EFFECTS);
export type RuleEffect = z.infer<typeof RuleEffectSchema>;

export const MISSED_POLICIES = ["skip", "run_once"] as const;
export const MissedPolicySchema = z.enum(MISSED_POLICIES);
export type MissedPolicy = z.infer<typeof MissedPolicySchema>;

/** What a routine's last firing ended as: a run status, or `skipped` when no run was started. */
export const ROUTINE_RUN_STATUSES = [...RUN_STATUSES, "skipped"] as const;
export const RoutineRunStatusSchema = z.enum(ROUTINE_RUN_STATUSES);
export type RoutineRunStatus = z.infer<typeof RoutineRunStatusSchema>;

export const COLOR_SCHEMES = ["system", "light", "dark"] as const;
export const ColorSchemeSchema = z.enum(COLOR_SCHEMES);
export type ColorScheme = z.infer<typeof ColorSchemeSchema>;

export const THEME_IDS = ["kivo", "graphite", "moss", "canyon", "orchid", "paper"] as const;
export const ThemeIdSchema = z.enum(THEME_IDS);
export type ThemeId = z.infer<typeof ThemeIdSchema>;

/** The twelve base colours a theme sets. Everything else is derived from them. */
export const THEME_TOKENS = [
  "bg",
  "surface-1",
  "surface-2",
  "surface-3",
  "border",
  "text",
  "text-muted",
  "text-faint",
  "accent",
  "success",
  "warning",
  "danger",
] as const;
export const ThemeTokenSchema = z.enum(THEME_TOKENS);
export type ThemeToken = z.infer<typeof ThemeTokenSchema>;

/** The look a custom theme has. A built-in theme has both. */
export const THEME_SCHEMES = ["light", "dark"] as const;
export const ThemeSchemeSchema = z.enum(THEME_SCHEMES);
export type ThemeScheme = z.infer<typeof ThemeSchemeSchema>;

export const CHAT_WIDTHS = ["compact", "comfortable", "wide"] as const;
export const ChatWidthSchema = z.enum(CHAT_WIDTHS);
export type ChatWidth = z.infer<typeof ChatWidthSchema>;

export const TEMPLATE_CATEGORIES = ["work", "code", "research", "writing", "personal"] as const;
export const TemplateCategorySchema = z.enum(TEMPLATE_CATEGORIES);
export type TemplateCategory = z.infer<typeof TemplateCategorySchema>;

export const BOARD_COLUMNS = ["needs_you", "working", "waiting", "done"] as const;
export const BoardColumnSchema = z.enum(BOARD_COLUMNS);
export type BoardColumn = z.infer<typeof BoardColumnSchema>;

export const APP_KINDS = ["mac", "online", "custom"] as const;
export const AppKindSchema = z.enum(APP_KINDS);
export type AppKind = z.infer<typeof AppKindSchema>;

export const APP_AVAILABILITIES = [
  "available",
  "needs_provider_approval",
  "needs_client_file",
] as const;
export const AppAvailabilitySchema = z.enum(APP_AVAILABILITIES);
export type AppAvailability = z.infer<typeof AppAvailabilitySchema>;

/** How a server from the MCP registry is reached over the web (M2, T45). */
export const REGISTRY_TRANSPORTS = ["streamable-http", "sse"] as const;
export const RegistryTransportSchema = z.enum(REGISTRY_TRANSPORTS);
export type RegistryTransport = z.infer<typeof RegistryTransportSchema>;

/**
 * What KivoBot found at the client file address (M2, T45): not set, readable and right, on
 * this Mac or a private network (a sign-in server cannot read it), not readable, or a file
 * that does not match.
 */
export const CLIENT_FILE_STATUSES = ["not_set", "ok", "local", "unreachable", "mismatch"] as const;
export const ClientFileStatusSchema = z.enum(CLIENT_FILE_STATUSES);
export type ClientFileStatus = z.infer<typeof ClientFileStatusSchema>;

export const APP_STATES = [
  "not_connected",
  "connecting",
  "connected",
  "needs_reconnect",
  "error",
] as const;
export const AppStateSchema = z.enum(APP_STATES);
export type AppState = z.infer<typeof AppStateSchema>;

export const APP_TOOL_EFFECTS = ["read", "change", "unknown"] as const;
export const AppToolEffectSchema = z.enum(APP_TOOL_EFFECTS);
export type AppToolEffect = z.infer<typeof AppToolEffectSchema>;

export const APP_TOOL_LEVELS = ["always_allow", "ask_first", "blocked"] as const;
export const AppToolLevelSchema = z.enum(APP_TOOL_LEVELS);
export type AppToolLevel = z.infer<typeof AppToolLevelSchema>;

export const SHARE_REASONS = ["handoff", "mention"] as const;
export const ShareReasonSchema = z.enum(SHARE_REASONS);
export type ShareReason = z.infer<typeof ShareReasonSchema>;

export const MEMORY_SCOPES = ["bot", "user"] as const;
export const MemoryScopeSchema = z.enum(MEMORY_SCOPES);
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;

export const NOTICE_LEVELS = ["info", "warning", "error"] as const;
export const NoticeLevelSchema = z.enum(NOTICE_LEVELS);
export type NoticeLevel = z.infer<typeof NoticeLevelSchema>;

export const ERROR_CODES = [
  "invalid",
  "not_found",
  "conflict",
  "unauthorized",
  "engine_unavailable",
  "not_implemented",
  "resync_required",
  "internal",
] as const;
export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

/**
 * Where a cleared chat stands (M2, T35): hidden for the Undo window, brought back by Undo,
 * or deleted for good when the window ends.
 */
export const CHAT_CLEAR_PHASES = ["hidden", "restored", "deleted"] as const;
export const ChatClearPhaseSchema = z.enum(CHAT_CLEAR_PHASES);
export type ChatClearPhase = z.infer<typeof ChatClearPhaseSchema>;

/** How close a provider is to its usage limit, as its engine last said (M2, T32). */
export const LIMIT_STATES = ["ok", "close", "reached"] as const;
export const LimitStateSchema = z.enum(LIMIT_STATES);
export type LimitState = z.infer<typeof LimitStateSchema>;

// Choices that appear only in RPC params.

export const APPROVAL_DECISIONS = ["allow_once", "allow_always", "deny"] as const;
export const ApprovalDecisionSchema = z.enum(APPROVAL_DECISIONS);
export type ApprovalDecision = z.infer<typeof ApprovalDecisionSchema>;

/** How far "Always allow" reaches: until the conversation is reset, or for good for this bot. */
export const ALLOW_SCOPES = ["chat", "bot"] as const;
export const AllowScopeSchema = z.enum(ALLOW_SCOPES);
export type AllowScope = z.infer<typeof AllowScopeSchema>;

/** What a hand-off carries: the last answer, the last task, or the whole chat (master plan 4.18). */
export const HANDOFF_INCLUDES = ["last_answer", "last_task", "all"] as const;
export const HandoffIncludeSchema = z.enum(HANDOFF_INCLUDES);
export type HandoffInclude = z.infer<typeof HandoffIncludeSchema>;

export const EXPORT_PARTS = ["all", "last_answer"] as const;
export const ExportPartSchema = z.enum(EXPORT_PARTS);
export type ExportPart = z.infer<typeof ExportPartSchema>;

export const TEAM_EXCHANGE_STATUSES = ["waiting", "answered", "failed"] as const;
export const TeamExchangeStatusSchema = z.enum(TEAM_EXCHANGE_STATUSES);
export type TeamExchangeStatus = z.infer<typeof TeamExchangeStatusSchema>;

// ---- Attachments and snapshots (M2, T37, granted by the lead) ----

/** An image goes to the engine as a picture when it can take one. A file goes as a path. */
export const ATTACHMENT_KINDS = ["image", "file"] as const;
export const AttachmentKindSchema = z.enum(ATTACHMENT_KINDS);
export type AttachmentKind = z.infer<typeof AttachmentKindSchema>;

/** The image types an attachment of kind `image` may have. Anything else is a file. */
export const IMAGE_MIMES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export const ImageMimeSchema = z.enum(IMAGE_MIMES);
export type ImageMime = z.infer<typeof ImageMimeSchema>;

/**
 * How `snapshots.capture` ended: a window was captured, the user pressed Esc (or the page
 * went away), macOS has not given Screen Recording to the app that runs KivoBot, or no
 * window was picked in time.
 */
export const SNAPSHOT_OUTCOMES = [
  "captured",
  "cancelled",
  "needs_permission",
  "timed_out",
] as const;
export const SnapshotOutcomeSchema = z.enum(SNAPSHOT_OUTCOMES);
export type SnapshotOutcome = z.infer<typeof SnapshotOutcomeSchema>;

// ---- Undo and spending limits (M2, T39, granted by the lead) ----

/**
 * Which spending limit a run reached: a provider's daily or monthly limit, or the overall
 * daily limit across every provider billed per token.
 */
export const SPENDING_SCOPES = ["provider_day", "provider_month", "all_day"] as const;
export const SpendingScopeSchema = z.enum(SPENDING_SCOPES);
export type SpendingScope = z.infer<typeof SpendingScopeSchema>;

/**
 * A `limit_reached` card: waiting for the user, the limit was raised and the run went on,
 * the user let this one run, a new day or month began and the run went on, or the run was
 * cancelled.
 */
export const LIMIT_CARD_STATUSES = ["pending", "raised", "ran_once", "reset", "cancelled"] as const;
export const LimitCardStatusSchema = z.enum(LIMIT_CARD_STATUSES);
export type LimitCardStatus = z.infer<typeof LimitCardStatusSchema>;

/** What the user picked on a `limit_reached` card. Raise limit goes through Settings. */
export const LIMIT_RESPONSES = ["run_once", "cancel"] as const;
export const LimitResponseSchema = z.enum(LIMIT_RESPONSES);
export type LimitResponse = z.infer<typeof LimitResponseSchema>;

/** Why a checkpoint was taken: before a run, or before an undo put files back. */
export const CHECKPOINT_KINDS = ["before_run", "before_undo"] as const;
export const CheckpointKindSchema = z.enum(CHECKPOINT_KINDS);
export type CheckpointKind = z.infer<typeof CheckpointKindSchema>;

/** What putting a checkpoint back does to one file. */
export const FILE_CHANGE_KINDS = ["restore", "revert", "remove"] as const;
export const FileChangeKindSchema = z.enum(FILE_CHANGE_KINDS);
export type FileChangeKind = z.infer<typeof FileChangeKindSchema>;

/** The KivoBot actions that get Undo and a line in Recent changes. */
export const CHANGE_KINDS = [
  "bot_settings",
  "memory",
  "routine_created",
  "routine_changed",
  "routine_deleted",
  "connection_removed",
] as const;
export const ChangeKindSchema = z.enum(CHANGE_KINDS);
export type ChangeKind = z.infer<typeof ChangeKindSchema>;

// ---- skills and workflows (M2, T43) ----

/** Where a skill came from: one of KivoBot's starter skills, or the user's own. */
export const SKILL_SOURCES = ["starter", "user"] as const;
export const SkillSourceSchema = z.enum(SKILL_SOURCES);
export type SkillSource = z.infer<typeof SkillSourceSchema>;

/** A workflow step: a bot does an instruction, or the user reviews the step before. */
export const WORKFLOW_STEP_KINDS = ["bot", "review"] as const;
export const WorkflowStepKindSchema = z.enum(WORKFLOW_STEP_KINDS);
export type WorkflowStepKind = z.infer<typeof WorkflowStepKindSchema>;

/** A workflow run as a whole. */
export const WORKFLOW_RUN_STATUSES = [
  "running",
  "waiting_review",
  "completed",
  "failed",
  "stopped",
] as const;
export const WorkflowRunStatusSchema = z.enum(WORKFLOW_RUN_STATUSES);
export type WorkflowRunStatus = z.infer<typeof WorkflowRunStatusSchema>;

/** One step of a workflow run. `sent_back`: a review sent it back, and it runs again. */
export const WORKFLOW_STEP_STATUSES = [
  "pending",
  "running",
  "waiting_review",
  "done",
  "sent_back",
  "failed",
  "stopped",
] as const;
export const WorkflowStepStatusSchema = z.enum(WORKFLOW_STEP_STATUSES);
export type WorkflowStepStatus = z.infer<typeof WorkflowStepStatusSchema>;

/** What started a workflow run. */
export const WORKFLOW_TRIGGERS = ["user", "routine"] as const;
export const WorkflowTriggerSchema = z.enum(WORKFLOW_TRIGGERS);
export type WorkflowTrigger = z.infer<typeof WorkflowTriggerSchema>;

/** A `workflow_review` card: waiting, approved, sent back with a note, or the run stopped. */
export const WORKFLOW_REVIEW_STATUSES = ["pending", "approved", "sent_back", "stopped"] as const;
export const WorkflowReviewStatusSchema = z.enum(WORKFLOW_REVIEW_STATUSES);
export type WorkflowReviewStatus = z.infer<typeof WorkflowReviewStatusSchema>;

/** What the user picked on a `workflow_review` card. */
export const WORKFLOW_REVIEW_RESPONSES = ["approve", "send_back", "stop"] as const;
export const WorkflowReviewResponseSchema = z.enum(WORKFLOW_REVIEW_RESPONSES);
export type WorkflowReviewResponse = z.infer<typeof WorkflowReviewResponseSchema>;

/**
 * A bot's browser (M2, T42): closed, open in the background, or open in its own window on
 * the Mac for the user to sign in.
 */
export const SCREEN_STATES = ["closed", "open", "window"] as const;
export const ScreenStateSchema = z.enum(SCREEN_STATES);
export type ScreenState = z.infer<typeof ScreenStateSchema>;

/** Who drives a bot's browser. While the user does, the bot's browser tools wait. */
export const SCREEN_CONTROLLERS = ["bot", "user"] as const;
export const ScreenControllerSchema = z.enum(SCREEN_CONTROLLERS);
export type ScreenController = z.infer<typeof ScreenControllerSchema>;

// ---- Calendar and Reminders through EventKit (M2, T44) ----

/**
 * How KivoBot reaches a This Mac app: its own EventKit helper (Calendar and Reminders), or
 * AppleScript.
 */
export const MAC_ACCESS_PATHS = ["eventkit", "applescript"] as const;
export const MacAccessPathSchema = z.enum(MAC_ACCESS_PATHS);
export type MacAccessPath = z.infer<typeof MacAccessPathSchema>;

/**
 * Why Calendar or Reminders uses AppleScript instead of the helper: Xcode is not on this Mac,
 * so the helper cannot be built, or it was built but could not be built or started.
 */
export const MAC_ACCESS_FALLBACKS = ["no_xcode", "helper_failed"] as const;
export const MacAccessFallbackSchema = z.enum(MAC_ACCESS_FALLBACKS);
export type MacAccessFallback = z.infer<typeof MacAccessFallbackSchema>;

// ---- Pages the bot can share (M2, T50) ----

/** What a shared page holds, from its file's extension. */
export const PAGE_KINDS = ["markdown", "html", "pdf", "csv", "image"] as const;
export const PageKindSchema = z.enum(PAGE_KINDS);
export type PageKind = z.infer<typeof PageKindSchema>;

/**
 * A `page` card: shared once, updated since (a newer version was saved), or its file was moved
 * or deleted (earlier versions stay readable).
 */
export const PAGE_STATUSES = ["shared", "updated", "missing"] as const;
export const PageStatusSchema = z.enum(PAGE_STATUSES);
export type PageStatus = z.infer<typeof PageStatusSchema>;

// ---- Reply style (M2, T52) ----

/** How long a bot's replies run. `normal` adds nothing to the prompt. */
export const REPLY_STYLES = ["short", "normal", "detailed"] as const;
export const ReplyStyleSchema = z.enum(REPLY_STYLES);
export type ReplyStyle = z.infer<typeof ReplyStyleSchema>;

// ---- Updates for the agent programs (M2, T51) ----

/**
 * How a program is updated: a package manager, the program's own updater (`self`), or no
 * way KivoBot knows (`none`).
 */
export const UPDATE_METHODS = ["npm", "brew", "brew_cask", "uv", "pipx", "self", "none"] as const;
export const UpdateMethodSchema = z.enum(UPDATE_METHODS);
export type UpdateMethod = z.infer<typeof UpdateMethodSchema>;

/** One row of the Updates dialog. */
export const UPDATE_ROW_STATUSES = [
  "up_to_date",
  "available",
  "unknown",
  "waiting",
  "running",
  "done",
  "failed",
  "needs_admin",
  "timed_out",
  "cancelled",
] as const;
export const UpdateRowStatusSchema = z.enum(UPDATE_ROW_STATUSES);
export type UpdateRowStatus = z.infer<typeof UpdateRowStatusSchema>;
