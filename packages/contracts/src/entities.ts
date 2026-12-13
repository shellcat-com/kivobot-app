import { z } from "zod";
import {
  AnswererSchema,
  AppAvailabilitySchema,
  AppKindSchema,
  ApprovalOriginSchema,
  ApprovalStatusSchema,
  AppStateSchema,
  AppToolEffectSchema,
  AppToolLevelSchema,
  AttachmentKindSchema,
  AvatarColorSchema,
  AvatarShapeSchema,
  BillingKindSchema,
  BoardColumnSchema,
  BotStateSchema,
  ChangeKindSchema,
  ChatWidthSchema,
  CheckpointKindSchema,
  ColorSchemeSchema,
  ConnectionStateSchema,
  EngineKindSchema,
  FileChangeKindSchema,
  HelperRoleSchema,
  IMAGE_MIMES,
  LimitCardStatusSchema,
  LimitStateSchema,
  MacAccessFallbackSchema,
  MacAccessPathSchema,
  McpTransportSchema,
  MissedPolicySchema,
  ModelListKindSchema,
  ModelTagSchema,
  NoteKindSchema,
  OtherModelChoiceSchema,
  PageKindSchema,
  PageStatusSchema,
  PermissionModeSchema,
  PlanStepStatusSchema,
  QuestionStatusSchema,
  RegistryTransportSchema,
  ReplyStyleSchema,
  RoutineRunStatusSchema,
  RuleEffectSchema,
  RunStatusSchema,
  RunTriggerSchema,
  ScreenControllerSchema,
  ScreenStateSchema,
  ShareReasonSchema,
  SkillSourceSchema,
  SpendingScopeSchema,
  TeamExchangeStatusSchema,
  TemplateCategorySchema,
  ThemeIdSchema,
  ThemeSchemeSchema,
  ToolCallStatusSchema,
  ToolKindSchema,
  UpdateMethodSchema,
  UpdateRowStatusSchema,
  WorkflowReviewStatusSchema,
  WorkflowRunStatusSchema,
  WorkflowStepKindSchema,
  WorkflowStepStatusSchema,
  WorkflowTriggerSchema,
} from "./enums";
import { IdSchema, IsoTimeSchema } from "./ids";
import {
  APPEARANCE_LIMITS,
  ATTACHMENT_LIMITS,
  GROUP_LIMITS,
  LIMITS,
  PAGE_LIMITS,
  PROVIDER_LAUNCH_LIMITS,
  SCREEN_LIMITS,
  SETTINGS_LIMITS,
  SKILL_LIMITS,
  THEME_LIMITS,
  UNDO_LIMITS,
  WORKFLOW_LIMITS,
} from "./limits";

// The entities of master plan 6.1. Type names and field names match the plan exactly.

// ---- Bot ----

export const AvatarSchema = z.object({
  shape: AvatarShapeSchema,
  color: AvatarColorSchema,
});
export type Avatar = z.infer<typeof AvatarSchema>;

export const BotNameSchema = z.string().trim().min(1).max(LIMITS.botName);

/**
 * M2, T43. A skill's id: its folder name under `<data>/skills/`. Lowercase letters, digits,
 * and single dashes, so it is always a safe folder name.
 */
export const SkillIdSchema = z
  .string()
  .min(1)
  .max(SKILL_LIMITS.id)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "a skill id uses lowercase letters, digits, and dashes");

export const BotStatusSchema = z.object({
  state: BotStateSchema,
  /** The current action while the bot works, such as "Running tests". */
  activity: z.string().nullable(),
  /** The first line of the last bot message. */
  preview: z.string(),
  unread: z.number().int().min(0),
  /** True while the bot has an open card for the user. */
  needsYou: z.boolean(),
});
export type BotStatus = z.infer<typeof BotStatusSchema>;

export const BotSchema = z.object({
  id: IdSchema,
  name: BotNameSchema,
  slug: z.string().min(1),
  avatar: AvatarSchema,
  job: z.string().nullable(),
  instructions: z.string().nullable(),
  isPrimary: z.boolean(),
  hidden: z.boolean(),
  pinned: z.boolean(),
  canAskTeam: z.boolean(),
  templateId: IdSchema.nullable(),
  snoozedUntil: IsoTimeSchema.nullable(),
  paused: z.boolean(),
  /** null means every connected app. */
  allowedAppIds: z.array(IdSchema).nullable(),
  helpersAllowed: z.boolean(),
  /** null means every connected provider. */
  helperConnectionIds: z.array(IdSchema).nullable(),
  connectionId: IdSchema,
  model: z.string().nullable(),
  effort: z.string().nullable(),
  permissionMode: PermissionModeSchema,
  workspacePath: z.string().min(1),
  loadProjectInstructions: z.boolean(),
  /**
   * The model picker's saved answer for a model of another provider (T33). null or left out:
   * ask each time. Optional, so bots written before T33 still parse.
   */
  otherModelChoice: OtherModelChoiceSchema.nullable().optional(),
  /**
   * M2, T43. The skills this bot may load with `skill_read`. Every skill is off until it is
   * listed here. Left out on bots written before T43, which means none.
   */
  skills: z.array(SkillIdSchema).max(SKILL_LIMITS.perBot).optional(),
  /** M2, T52. How long replies run. Left out on bots written before T52, which means `normal`. */
  replyStyle: ReplyStyleSchema.optional(),
  status: BotStatusSchema,
  createdAt: IsoTimeSchema,
  updatedAt: IsoTimeSchema,
  lastActivityAt: IsoTimeSchema.nullable(),
});
export type Bot = z.infer<typeof BotSchema>;

// ---- Connection and models ----

/** What an engine can do. Defined here because `Connection` carries it. `engine-kit` re-exports the type. */
export const EngineCapabilitiesSchema = z.object({
  resume: z.boolean(),
  approvals: z.boolean(),
  questions: z.boolean(),
  interrupt: z.boolean(),
  modelList: ModelListKindSchema,
  effort: z.boolean(),
  mcp: McpTransportSchema,
  images: z.boolean(),
  usage: z.boolean(),
  sandbox: z.boolean(),
});
export type EngineCapabilities = z.infer<typeof EngineCapabilitiesSchema>;

/** M2, T40. One launch argument. */
export const LaunchArgSchema = z.string().min(1).max(PROVIDER_LAUNCH_LIMITS.arg);

/** One engine installed on this Mac. It never holds an email address, an organisation id, or a token. */
export const ConnectionSchema = z.object({
  id: IdSchema,
  kind: EngineKindSchema,
  preset: z.string().nullable(),
  label: z.string().min(1),
  enabled: z.boolean(),
  displayName: z.string().nullable(),
  binaryPathOverride: z.string().nullable(),
  binaryPath: z.string().nullable(),
  version: z.string().nullable(),
  state: ConnectionStateSchema,
  signInMethod: z.string().nullable(),
  planLabel: z.string().nullable(),
  billing: BillingKindSchema,
  capabilities: EngineCapabilitiesSchema,
  lastCheckedAt: IsoTimeSchema.nullable(),
  error: z.string().nullable(),
  /**
   * M2, T40. The newest version the program's package registry lists, when KivoBot could read
   * it. null: unknown. Optional, so rows written before T40 still parse.
   */
  latestVersion: z.string().nullable().optional(),
  /** M2, T40. The command that updates the program, for the user to copy. KivoBot never runs it. */
  updateCommand: z.string().nullable().optional(),
  /** M2, T40. Arguments added after KivoBot's own when it starts an ACP agent. */
  launchArgs: z.array(LaunchArgSchema).max(PROVIDER_LAUNCH_LIMITS.args).optional(),
  /** M2, T40. The folder a custom agent's process starts in. null: the bot's workspace. */
  workingFolder: z.string().nullable().optional(),
});
export type Connection = z.infer<typeof ConnectionSchema>;

/** M2, T40. The name of an environment variable a provider gets. Its value lives in the Keychain. */
export const EnvNameSchema = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/, "A variable name uses letters, digits, and _.");
export type EnvName = z.infer<typeof EnvNameSchema>;

/**
 * M2, T40. A variable's value: one line of printable ASCII, at most 3,500 characters. It goes
 * to the Keychain and never comes back.
 */
export const EnvValueSchema = z
  .string()
  .min(1, "A value cannot be empty.")
  .max(
    PROVIDER_LAUNCH_LIMITS.envValue,
    `A value can be at most ${PROVIDER_LAUNCH_LIMITS.envValue} characters.`,
  )
  .regex(
    /^[\x20-\x7e]+$/,
    "A value may hold only letters, digits, spaces, and the symbols on a US keyboard.",
  );

/** M2, T40. A custom ACP agent: the program, its arguments, and the folder it starts in. */
export const CustomAgentSchema = z.object({
  name: z.string().trim().min(1).max(60),
  /** A full path to the program. */
  command: z.string().min(1).max(PROVIDER_LAUNCH_LIMITS.path),
  args: z.array(LaunchArgSchema).max(PROVIDER_LAUNCH_LIMITS.args),
  /** A full path, or null for the bot's workspace. */
  workingFolder: z.string().min(1).max(PROVIDER_LAUNCH_LIMITS.path).nullable(),
});
export type CustomAgent = z.infer<typeof CustomAgentSchema>;

export const ModelInfoSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  efforts: z.array(z.string()),
  defaultEffort: z.string().nullable(),
  isDefault: z.boolean(),
  tags: z.array(ModelTagSchema),
  note: z.string().nullable(),
  favorite: z.boolean(),
  hidden: z.boolean(),
});
export type ModelInfo = z.infer<typeof ModelInfoSchema>;

// ---- Run ----

export const RunErrorSchema = z.object({
  code: z.string().min(1),
  message: z.string(),
});
export type RunError = z.infer<typeof RunErrorSchema>;

export const RunUsageSchema = z.object({
  inputTokens: z.number().nonnegative().optional(),
  outputTokens: z.number().nonnegative().optional(),
  costUsd: z.number().nonnegative().optional(),
});
export type RunUsage = z.infer<typeof RunUsageSchema>;

/** Set on a helper's run (master plan 4.20). */
export const RunHelperSchema = z.object({
  connectionId: IdSchema,
  model: z.string().nullable(),
  effort: z.string().nullable(),
  role: HelperRoleSchema,
  title: z.string(),
  mayChangeFiles: z.boolean(),
  /** The bot has received the result. */
  delivered: z.boolean(),
});
export type RunHelper = z.infer<typeof RunHelperSchema>;

export const RunSchema = z
  .object({
    id: IdSchema,
    botId: IdSchema,
    sessionId: IdSchema.nullable(),
    trigger: RunTriggerSchema,
    triggerRef: z.string().nullable(),
    status: RunStatusSchema,
    model: z.string().nullable(),
    effort: z.string().nullable(),
    permissionMode: PermissionModeSchema,
    error: RunErrorSchema.nullable(),
    usage: RunUsageSchema.nullable(),
    queuedAt: IsoTimeSchema,
    startedAt: IsoTimeSchema.nullable(),
    endedAt: IsoTimeSchema.nullable(),
    /** Set on a helper's run: the run that started it. */
    parentRunId: IdSchema.nullable(),
    helper: RunHelperSchema.nullable(),
    /**
     * M2, T41. The group chat the run works in. Left out for a run in the bot's own chat, so
     * runs stored before T41 still parse.
     */
    groupId: IdSchema.nullable().optional(),
  })
  .refine((run) => (run.trigger === "helper") === (run.helper !== null), {
    message: "a run has helper details exactly when its trigger is helper",
    path: ["helper"],
  });
export type Run = z.infer<typeof RunSchema>;

// ---- Item: one row in a chat transcript ----

export const PlanStepSchema = z.object({
  text: z.string(),
  status: PlanStepStatusSchema,
});
export type PlanStep = z.infer<typeof PlanStepSchema>;

/** The fields every item has, whatever its kind. */
export const ItemBaseSchema = z.object({
  id: IdSchema,
  botId: IdSchema,
  runId: IdSchema.nullable(),
  sessionId: IdSchema.nullable(),
  createdAt: IsoTimeSchema,
  updatedAt: IsoTimeSchema,
  /** True when a helper's run made the item. The main chat leaves those out, except cards. */
  fromHelper: z.boolean(),
  /**
   * M2, T41. The group chat the item belongs to. Left out for an item of a bot's own chat, so
   * items stored before T41 still parse. A group item stays out of the bot's own chat.
   */
  groupId: IdSchema.nullable().optional(),
});
export type ItemBase = z.infer<typeof ItemBaseSchema>;

// ---- Attachment (M2, T37) ----

/**
 * A file or image the user attached to a message. The daemon keeps the stored copy in
 * `<data>/attachments/<botId>/`. `path` is relative to the data folder, so it names no user.
 */
export const AttachmentSchema = z
  .object({
    id: IdSchema,
    /** The file's own name, as the user's computer gave it. Shown, never used as a path. */
    name: z.string().trim().min(1).max(ATTACHMENT_LIMITS.name),
    kind: AttachmentKindSchema,
    mime: z.string().min(1).max(200),
    bytes: z.number().int().min(0).max(ATTACHMENT_LIMITS.fileBytes),
    path: z
      .string()
      .regex(
        /^attachments\/[A-Za-z0-9][A-Za-z0-9._:-]*\/[A-Za-z0-9][A-Za-z0-9_-]*(\.[a-z0-9]{1,10})?$/,
        "a path is attachments/<botId>/<file> inside the data folder",
      ),
  })
  .refine((a) => a.kind === "file" || (IMAGE_MIMES as readonly string[]).includes(a.mime), {
    message: "an image is a PNG, JPEG, GIF, or WebP",
    path: ["mime"],
  });
export type Attachment = z.infer<typeof AttachmentSchema>;

export const UserMessageItemSchema = ItemBaseSchema.extend({
  kind: z.literal("user_message"),
  text: z.string(),
  queued: z.boolean(),
  /**
   * The files and images sent with the message (T37). Left out when there are none, so
   * messages stored before T37 still parse.
   */
  attachments: z.array(AttachmentSchema).max(ATTACHMENT_LIMITS.perMessage).optional(),
});
export type UserMessageItem = z.infer<typeof UserMessageItemSchema>;

export const BotMessageItemSchema = ItemBaseSchema.extend({
  kind: z.literal("bot_message"),
  text: z.string(),
  streaming: z.boolean(),
});
export type BotMessageItem = z.infer<typeof BotMessageItemSchema>;

export const ReasoningItemSchema = ItemBaseSchema.extend({
  kind: z.literal("reasoning"),
  text: z.string(),
  streaming: z.boolean(),
});
export type ReasoningItem = z.infer<typeof ReasoningItemSchema>;

export const ToolCallItemSchema = ItemBaseSchema.extend({
  kind: z.literal("tool_call"),
  toolKind: ToolKindSchema,
  title: z.string(),
  input: z.unknown(),
  status: ToolCallStatusSchema,
  output: z.string().nullable(),
  diff: z.string().nullable(),
});
export type ToolCallItem = z.infer<typeof ToolCallItemSchema>;

export const PlanItemSchema = ItemBaseSchema.extend({
  kind: z.literal("plan"),
  steps: z.array(PlanStepSchema),
});
export type PlanItem = z.infer<typeof PlanItemSchema>;

export const ApprovalItemSchema = ItemBaseSchema.extend({
  kind: z.literal("approval"),
  approvalId: IdSchema,
});
export type ApprovalItem = z.infer<typeof ApprovalItemSchema>;

export const QuestionItemSchema = ItemBaseSchema.extend({
  kind: z.literal("question"),
  questionId: IdSchema,
});
export type QuestionItem = z.infer<typeof QuestionItemSchema>;

export const HelperItemSchema = ItemBaseSchema.extend({
  kind: z.literal("helper"),
  helperRunId: IdSchema,
  title: z.string(),
  providerLabel: z.string(),
  model: z.string().nullable(),
  role: HelperRoleSchema,
  status: RunStatusSchema,
  resultPreview: z.string().nullable(),
  /** Set for a second opinion: the answer it checked. */
  aboutItemId: IdSchema.nullable(),
});
export type HelperItem = z.infer<typeof HelperItemSchema>;

export const NoteItemSchema = ItemBaseSchema.extend({
  kind: z.literal("note"),
  note: NoteKindSchema,
  text: z.string(),
  ref: z.string().nullable(),
});
export type NoteItem = z.infer<typeof NoteItemSchema>;

/**
 * A run on a provider billed per token waits because a spending limit was reached (M2, T39).
 * The card offers Raise limit, Run once anyway, and Cancel. `runId` is the run that waits.
 */
export const LimitReachedItemSchema = ItemBaseSchema.extend({
  kind: z.literal("limit_reached"),
  /** The provider of the run that waits. */
  connectionId: IdSchema,
  /** The provider's name as the user sees it. */
  providerLabel: z.string(),
  scope: SpendingScopeSchema,
  /** The limit that was reached, in US dollars. */
  limitUsd: z.number().nonnegative(),
  /** What was spent in that period when the run was held, in US dollars. */
  spentUsd: z.number().nonnegative(),
  status: LimitCardStatusSchema,
});
export type LimitReachedItem = z.infer<typeof LimitReachedItemSchema>;

/**
 * A workflow waits for the user to review a step (M2, T43). It sits in the chat of the bot whose
 * step is under review. Approve goes on, Send back runs that step again with the note, Stop ends
 * the workflow run. `stepNumber` is the reviewed step, counted from 1: "Review step 2".
 */
export const WorkflowReviewItemSchema = ItemBaseSchema.extend({
  kind: z.literal("workflow_review"),
  workflowId: IdSchema,
  workflowRunId: IdSchema,
  workflowName: z.string().min(1),
  /** The review step's place in the workflow, from 0. */
  stepIndex: z.number().int().min(0),
  /** The step under review, counted from 1. */
  stepNumber: z.number().int().min(1),
  /** What the user is asked to check. null: the workflow gives no words. */
  instruction: z.string().nullable(),
  /** The reviewed step's output, as the next step would get it. */
  output: z.string(),
  status: WorkflowReviewStatusSchema,
  /** The Send back note. null for any other answer. */
  note: z.string().nullable(),
});
export type WorkflowReviewItem = z.infer<typeof WorkflowReviewItemSchema>;

/**
 * A file the bot shared as a page (M2, T50). The card in the chat opens it in a reader. The
 * item is updated in place when a newer version is saved (`status` becomes `updated`) and when
 * the file is moved or deleted (`missing`). `path` is relative to the bot's workspace; the
 * version copies live in `<data>/pages/<botId>/<pageId>/`.
 */
export const PageItemSchema = ItemBaseSchema.extend({
  kind: z.literal("page"),
  pageId: IdSchema,
  /** Shown as text, never as HTML. */
  title: z.string().trim().min(1).max(PAGE_LIMITS.title),
  summary: z.string().trim().min(1).max(PAGE_LIMITS.summary),
  pageKind: PageKindSchema,
  /** The file's own name, such as `plan.md`. */
  fileName: z.string().min(1).max(255),
  /** Relative to the bot's workspace, with `/` between folders. Never absolute, never `..`. */
  path: z
    .string()
    .min(1)
    .max(1024)
    .refine(
      (p) => !p.startsWith("/") && !p.split("/").some((s) => s === "" || s === "." || s === ".."),
      {
        message: "a page path is relative to the workspace, without empty, . or .. parts",
      },
    ),
  /** The newest version, counted from 1. */
  version: z.number().int().min(1),
  /** The newest version's size. */
  bytes: z.number().int().min(0).max(PAGE_LIMITS.binaryBytes),
  status: PageStatusSchema,
});
export type PageItem = z.infer<typeof PageItemSchema>;

/** One saved copy of a page (M2, T50). */
export const PageVersionSchema = z.object({
  version: z.number().int().min(1),
  createdAt: IsoTimeSchema,
  bytes: z.number().int().min(0).max(PAGE_LIMITS.binaryBytes),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 is 64 lowercase hex digits"),
});
export type PageVersion = z.infer<typeof PageVersionSchema>;

/**
 * The bot's live progress line in a run (M2, T52), from its `progress_update` tool. One per
 * run, updated in place. `step` and `total` are null when the bot gives no count. `state`
 * becomes `done` or `stopped` when the run ends.
 */
export const ProgressItemSchema = ItemBaseSchema.extend({
  kind: z.literal("progress"),
  text: z.string().trim().min(1).max(120),
  step: z.number().int().min(0).nullable(),
  total: z.number().int().min(1).max(50).nullable(),
  state: z.enum(["active", "done", "stopped"]),
});
export type ProgressItem = z.infer<typeof ProgressItemSchema>;

export const ItemSchema = z.discriminatedUnion("kind", [
  UserMessageItemSchema,
  BotMessageItemSchema,
  ReasoningItemSchema,
  ToolCallItemSchema,
  PlanItemSchema,
  ApprovalItemSchema,
  QuestionItemSchema,
  HelperItemSchema,
  NoteItemSchema,
  LimitReachedItemSchema,
  WorkflowReviewItemSchema,
  PageItemSchema,
  ProgressItemSchema,
]);
export type Item = z.infer<typeof ItemSchema>;

export const ITEM_KINDS = [
  "user_message",
  "bot_message",
  "reasoning",
  "tool_call",
  "plan",
  "approval",
  "question",
  "helper",
  "note",
  "limit_reached",
  "workflow_review",
  "page",
  "progress",
] as const satisfies ReadonlyArray<Item["kind"]>;
export type ItemKind = Item["kind"];

// ---- Cards ----

export const ApprovalSchema = z.object({
  id: IdSchema,
  botId: IdSchema,
  runId: IdSchema,
  itemId: IdSchema,
  toolKind: ToolKindSchema,
  title: z.string(),
  /** The exact command or path. */
  detail: z.string(),
  warning: z.string().nullable(),
  status: ApprovalStatusSchema,
  canAlwaysAllow: z.boolean(),
  expiresAt: IsoTimeSchema.nullable(),
  decidedAt: IsoTimeSchema.nullable(),
  /** Set when a helper asked: its provider and model. */
  helperLabel: z.string().nullable(),
  /** M2, T41. Set when the run that asked works in a group chat: the card shows there. */
  groupId: IdSchema.nullable().optional(),
  /** M2, T46. Who asked. The daemon always sets it; a client reads a missing one as `engine`. */
  origin: ApprovalOriginSchema.optional(),
});
export type Approval = z.infer<typeof ApprovalSchema>;

export const QuestionPromptSchema = z
  .object({
    id: z.string().min(1),
    text: z.string(),
    options: z.array(z.string()),
    multi: z.boolean(),
    /** M2, T52. A second line for each option, in the same order. null: no line. */
    details: z.array(z.string().max(200).nullable()).optional(),
    /** M2, T52. The index of the option the bot recommends. null or left out: none. */
    recommended: z.number().int().min(0).nullable().optional(),
  })
  .refine((q) => q.details === undefined || q.details.length === q.options.length, {
    message: "details has one entry for each option",
    path: ["details"],
  })
  .refine((q) => q.recommended == null || q.recommended < q.options.length, {
    message: "recommended is the index of an option",
    path: ["recommended"],
  });
export type QuestionPrompt = z.infer<typeof QuestionPromptSchema>;

/** For each question id, the options that were picked or the text that was typed. */
export const QuestionAnswersSchema = z.record(z.string(), z.array(z.string()));
export type QuestionAnswers = z.infer<typeof QuestionAnswersSchema>;

export const QuestionSchema = z.object({
  id: IdSchema,
  botId: IdSchema,
  runId: IdSchema,
  itemId: IdSchema,
  questions: z.array(QuestionPromptSchema).min(1).max(LIMITS.questionsPerCard),
  status: QuestionStatusSchema,
  answers: QuestionAnswersSchema.nullable(),
  helperLabel: z.string().nullable(),
  answeredBy: AnswererSchema.nullable(),
  /** M2, T41. Set when the run that asked works in a group chat: the card shows there. */
  groupId: IdSchema.nullable().optional(),
});
export type Question = z.infer<typeof QuestionSchema>;

export const PermissionRuleSchema = z.object({
  id: IdSchema,
  botId: IdSchema,
  effect: RuleEffectSchema,
  toolKind: ToolKindSchema,
  /** A command prefix or a path prefix. null covers the whole tool kind. */
  prefix: z.string().nullable(),
  createdAt: IsoTimeSchema,
});
export type PermissionRule = z.infer<typeof PermissionRuleSchema>;

// ---- Routine ----

export const RoutineScheduleSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("cron"), expr: z.string().min(1), tz: z.string().min(1) }),
  z.object({ kind: z.literal("once"), at: IsoTimeSchema, tz: z.string().min(1) }),
]);
export type RoutineSchedule = z.infer<typeof RoutineScheduleSchema>;

export const RoutineSchema = z.object({
  id: IdSchema,
  botId: IdSchema,
  name: z.string().trim().min(1).max(LIMITS.routineName),
  instruction: z.string().min(1).max(LIMITS.routineInstruction),
  schedule: RoutineScheduleSchema,
  /** The schedule in words, such as "Every weekday at 9:00 AM". */
  scheduleText: z.string(),
  enabled: z.boolean(),
  missedPolicy: MissedPolicySchema,
  nextRunAt: IsoTimeSchema.nullable(),
  lastRunAt: IsoTimeSchema.nullable(),
  lastRunStatus: RoutineRunStatusSchema.nullable(),
});
export type Routine = z.infer<typeof RoutineSchema>;

// ---- Themes (T27) ----

/** A custom theme's own id. It is also its file name, so it is kept to a safe set. */
export const CustomThemeIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "a theme id holds letters, digits, _ and - only");

/** The theme a look uses: a built-in id, or `custom-<id>` for a custom theme. */
export const ThemeRefSchema = z.union([
  ThemeIdSchema,
  z.string().regex(/^custom-[A-Za-z0-9_-]{1,64}$/, "a custom theme is custom-<id>"),
]);
export type ThemeRef = z.infer<typeof ThemeRefSchema>;

export const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "a colour is #rrggbb");

/** The twelve base tokens of THEME_TOKENS, each a hex colour. */
export const ThemeColorsSchema = z.object({
  bg: HexColorSchema,
  "surface-1": HexColorSchema,
  "surface-2": HexColorSchema,
  "surface-3": HexColorSchema,
  border: HexColorSchema,
  text: HexColorSchema,
  "text-muted": HexColorSchema,
  "text-faint": HexColorSchema,
  accent: HexColorSchema,
  success: HexColorSchema,
  warning: HexColorSchema,
  danger: HexColorSchema,
});
export type ThemeColors = z.infer<typeof ThemeColorsSchema>;

/** Where a custom theme came from. */
export const CustomThemeSourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("created") }),
  z.object({ kind: z.literal("imported") }),
  z.object({
    kind: z.literal("openvsx"),
    /** `namespace.name`, as Open VSX writes it. */
    extensionId: z.string().min(3).max(200),
    version: z.string().min(1).max(100),
  }),
]);
export type CustomThemeSource = z.infer<typeof CustomThemeSourceSchema>;

/** A theme the user made or added. It has one look, light or dark. */
export const CustomThemeSchema = z.object({
  id: CustomThemeIdSchema,
  name: z.string().trim().min(1).max(THEME_LIMITS.name),
  scheme: ThemeSchemeSchema,
  colors: ThemeColorsSchema,
  /** Extra CSS, scoped to the theme. `@import` and `url(` are removed before it is used. */
  css: z.string().max(THEME_LIMITS.css),
  source: CustomThemeSourceSchema,
  createdAt: IsoTimeSchema,
  updatedAt: IsoTimeSchema,
});
export type CustomTheme = z.infer<typeof CustomThemeSchema>;

/** A custom theme before it is saved: no id and no times. */
export const CustomThemeDraftSchema = CustomThemeSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type CustomThemeDraft = z.infer<typeof CustomThemeDraftSchema>;

/** One community theme extension in a search on Open VSX. */
export const CommunityThemeSchema = z.object({
  /** `namespace.name`. */
  extensionId: z.string().min(3).max(200),
  version: z.string().min(1).max(100),
  name: z.string(),
  publisher: z.string(),
  description: z.string(),
  downloads: z.number().int().min(0),
  /** Up to four colours of its first theme: background, surface, text, accent. Empty when unknown. */
  colors: z.array(HexColorSchema).max(4),
});
export type CommunityTheme = z.infer<typeof CommunityThemeSchema>;

// ---- Settings ----

export const AppearanceSchema = z.object({
  colorScheme: ColorSchemeSchema,
  /** The theme for the light look. */
  lightThemeId: ThemeRefSchema,
  /** The theme for the dark look. */
  darkThemeId: ThemeRefSchema,
  contrast: z.number().min(APPEARANCE_LIMITS.contrast.min).max(APPEARANCE_LIMITS.contrast.max),
  chatWidth: ChatWidthSchema,
  interfaceFont: z.string().min(1).max(80),
  interfaceSize: z
    .number()
    .min(APPEARANCE_LIMITS.interfaceSize.min)
    .max(APPEARANCE_LIMITS.interfaceSize.max),
  promptFont: z.string().min(1).max(80),
  promptSize: z
    .number()
    .min(APPEARANCE_LIMITS.promptSize.min)
    .max(APPEARANCE_LIMITS.promptSize.max),
  codeFont: z.string().min(1).max(80),
  codeSize: z.number().min(APPEARANCE_LIMITS.codeSize.min).max(APPEARANCE_LIMITS.codeSize.max),
  wordWrap: z.boolean(),
});
export type Appearance = z.infer<typeof AppearanceSchema>;

const settingNumber = (range: { min: number; max: number }) =>
  z.number().int().min(range.min).max(range.max);

/** Which events send a notification (M2, T35). */
export const NotificationPrefsSchema = z.object({
  /** A bot finished a run. */
  finished: z.boolean(),
  /** A bot asks a question or waits for an approval. */
  needsYou: z.boolean(),
  /** A run failed. */
  failed: z.boolean(),
});
export type NotificationPrefs = z.infer<typeof NotificationPrefsSchema>;

/** A shortcut's name in the web app's table, such as `palette` or `handOff`. */
export const ShortcutNameSchema = z.string().regex(/^[a-z][A-Za-z0-9]{0,39}$/);

/**
 * Keys as code writes them: modifiers, then one key, joined by `+`. `mod` is Cmd on a Mac and
 * Ctrl elsewhere. Examples: `mod+k`, `mod+shift+h`, `alt+arrowup`.
 */
export const ShortcutKeysSchema = z
  .string()
  .max(40)
  .regex(/^((mod|ctrl|alt|shift)\+)*([^\s+]{1,20})$/);

/** Only the shortcuts the user changed, by name. An empty map means every default. */
export const ShortcutOverridesSchema = z
  .record(ShortcutNameSchema, ShortcutKeysSchema)
  .refine((map) => Object.keys(map).length <= 64, { message: "too many shortcuts" });
export type ShortcutOverrides = z.infer<typeof ShortcutOverridesSchema>;

/** What a new bot starts with (M2, T35). The create-bot dialog and templates read it. */
export const NewBotDefaultsSchema = z.object({
  /** Kept equal to `defaultPermissionMode`. Full auto is never applied to a new bot. */
  mode: PermissionModeSchema,
  /** The provider picked first. null: the best ready one. */
  connectionId: IdSchema.nullable(),
  /** The model on that provider. null: the provider's default. */
  model: z.string().min(1).max(200).nullable(),
  /** The bot may start helpers. */
  helpers: z.boolean(),
});
export type NewBotDefaults = z.infer<typeof NewBotDefaultsSchema>;

/** A limit in US dollars. null means no limit. */
const UsdLimitSchema = z.number().positive().max(UNDO_LIMITS.spendingUsd).nullable();

/** One provider's spending limits (M2, T39). */
export const ProviderSpendingLimitSchema = z.object({
  dailyUsd: UsdLimitSchema,
  monthlyUsd: UsdLimitSchema,
});
export type ProviderSpendingLimit = z.infer<typeof ProviderSpendingLimitSchema>;

/**
 * Spending limits (M2, T39). They count only providers billed per token (`billing` is
 * `api_key`). Days and months follow `Settings.timeZone`. Costs come from `RunUsage`.
 */
export const SpendingLimitsSchema = z.object({
  /** Across every provider billed per token, per day. null means no limit. */
  dailyUsd: UsdLimitSchema,
  /** Per provider, by connection id. A provider left out has no limit. */
  providers: z
    .record(IdSchema, ProviderSpendingLimitSchema)
    .refine((map) => Object.keys(map).length <= 64, { message: "too many providers" }),
});
export type SpendingLimits = z.infer<typeof SpendingLimitsSchema>;

export const SettingsSchema = z.object({
  userName: z.string().max(80),
  timeZone: z.string().min(1),
  appearance: AppearanceSchema,
  providerCheckSeconds: settingNumber(SETTINGS_LIMITS.providerCheckSeconds),
  maxConcurrentRuns: settingNumber(SETTINGS_LIMITS.maxConcurrentRuns),
  keepAwake: z.boolean(),
  idleEngineSeconds: settingNumber(SETTINGS_LIMITS.idleEngineSeconds),
  runTimeoutMinutes: settingNumber(SETTINGS_LIMITS.runTimeoutMinutes),
  routineTimeoutMinutes: settingNumber(SETTINGS_LIMITS.routineTimeoutMinutes),
  defaultPermissionMode: PermissionModeSchema,
  onboardingDone: z.boolean(),
  paused: z.boolean(),
  backgroundCardMinutes: settingNumber(SETTINGS_LIMITS.backgroundCardMinutes),
  animateAvatars: z.boolean(),
  oauthClientFileUrl: z.url().nullable(),
  maxHelpersPerBot: settingNumber(SETTINGS_LIMITS.maxHelpersPerBot),
  /** Lets the user choose Full auto for a bot. Off by default. Only the user changes it, in Settings. */
  fullAutoAllowed: z.boolean(),
  /** M2, T35. */
  notifications: NotificationPrefsSchema,
  /** M2, T35. */
  shortcuts: ShortcutOverridesSchema,
  /** M2, T35. */
  newBotDefaults: NewBotDefaultsSchema,
  /** M2, T39. */
  spendingLimits: SpendingLimitsSchema,
  /**
   * M2, T42: bots may use a browser of their own. Off by default. Each bot also has its own
   * switch (`screen.update`). Only the user changes it.
   */
  screen: z.boolean(),
  /**
   * M2, T52. The web search service for KivoBot's own `web_search` tool. `basic` searches
   * Wikipedia and needs no key. The key itself lives in the Keychain, never here.
   */
  webSearch: z.object({ provider: z.enum(["tavily", "basic"]) }),
  /**
   * M2, T51: read the newest version of each agent program once a day. It only reads; an
   * update runs only when the user clicks Update.
   */
  updates: z.object({ dailyCheck: z.boolean() }),
});
export type Settings = z.infer<typeof SettingsSchema>;

// ---- Templates, board, apps, sharing ----

export const TemplateRoutineSchema = z.object({
  name: z.string().min(1),
  instruction: z.string().min(1),
  cron: z.string().min(1),
});
export type TemplateRoutine = z.infer<typeof TemplateRoutineSchema>;

export const BotTemplateSchema = z.object({
  id: IdSchema,
  name: z.string().min(1),
  category: TemplateCategorySchema,
  avatar: AvatarSchema,
  summary: z.string(),
  description: z.string(),
  examples: z.array(z.string()),
  job: z.string(),
  instructions: z.string(),
  starterMemory: z.string(),
  /** Created switched off. */
  routines: z.array(TemplateRoutineSchema),
  firstMessage: z.string(),
  modelNote: z.string(),
  /** M2, T43. Starter skills a new bot from this template gets switched on. */
  skills: z.array(SkillIdSchema).optional(),
  /** M2, T52. A new bot's reply style. Left out: `normal`. */
  replyStyle: ReplyStyleSchema.optional(),
  /** M2, T52. The job needs a strong model: start on Claude Code or Codex when one is ready. */
  strongModel: z.boolean().optional(),
});
export type BotTemplate = z.infer<typeof BotTemplateSchema>;

/** One card on the team board. */
export const RunSummarySchema = z.object({
  run: RunSchema,
  botId: IdSchema,
  /** The first line of the request. For a helper's run, the helper's title. */
  title: z.string(),
  column: BoardColumnSchema,
});
export type RunSummary = z.infer<typeof RunSummarySchema>;

/** M2, T44. How KivoBot reaches Calendar or Reminders on this Mac. */
export const MacAccessSchema = z.object({
  path: MacAccessPathSchema,
  /** Why the helper is not in use. null on the helper's path. */
  fallback: MacAccessFallbackSchema.nullable(),
  /**
   * macOS has not given the helper full access to the user's calendars or reminders. The
   * details offer a button that opens the right page of System Settings.
   */
  denied: z.boolean(),
});
export type MacAccess = z.infer<typeof MacAccessSchema>;

export const AppInfoSchema = z.object({
  id: IdSchema,
  name: z.string().min(1),
  kind: AppKindSchema,
  category: z.string(),
  summary: z.string(),
  availability: AppAvailabilitySchema,
  state: AppStateSchema,
  host: z.string().nullable(),
  error: z.string().nullable(),
  connectedAt: IsoTimeSchema.nullable(),
  /** Why an app is not available yet, in one plain sentence. null when it is available. */
  reason: z.string().nullable(),
  /**
   * M2, T44. How KivoBot reaches Calendar or Reminders, for the app's details. Left out for
   * every other app, and by a daemon from before T44.
   */
  access: MacAccessSchema.optional(),
  /**
   * A client id the user registered with the app and pasted (M2, T45). It is not a secret.
   * null when there is none.
   */
  clientId: z.string().nullable(),
  /**
   * The app's sign-in needs a client file KivoBot can publish or a pasted client id: it
   * accepts no other way to register (M2, T45).
   */
  needsClient: z.boolean(),
});
export type AppInfo = z.infer<typeof AppInfoSchema>;

/** A server from the official MCP registry that connects over the web (M2, T45). */
export const RegistryRemoteSchema = z.object({
  url: z.url(),
  transport: RegistryTransportSchema,
  /** The server wants a token in its Authorization header. It goes in the token field. */
  needsToken: z.boolean(),
  /** Why KivoBot cannot connect it yet, in one plain sentence. null when it can. */
  problem: z.string().nullable(),
});
export type RegistryRemote = z.infer<typeof RegistryRemoteSchema>;

/** A server from the MCP registry that runs on this Mac from a package (M2, T45). */
export const RegistryPackageSchema = z.object({
  /** npm, pypi, oci, nuget, mcpb, cargo, or another the registry adds. */
  registryType: z.string().min(1).max(40),
  identifier: z.string().min(1).max(500),
  version: z.string().max(100).nullable(),
  /** A command for the user to copy and run. KivoBot never runs it. null when there is none. */
  command: z.string().max(1_000).nullable(),
  /** The environment variables the server says it needs, by name. */
  envNames: z.array(z.string().min(1).max(100)).max(20),
});
export type RegistryPackage = z.infer<typeof RegistryPackageSchema>;

/** One server in a registry search (M2, T45). Its text comes from the registry, as is. */
export const RegistryServerSchema = z.object({
  /** The registry's name for it, such as `com.notion/mcp`. */
  name: z.string().min(3).max(LIMITS.registryName),
  title: z.string().max(100),
  /** Who published it, from its name: `notion.com` or `github.com/user`. */
  publisher: z.string().max(200),
  description: z.string().max(300),
  version: z.string().max(100),
  websiteUrl: z.url().nullable(),
  /** The id for `GET /app-icons/:id` while the daemon runs, or null when there is no icon. */
  logoId: z.string().max(64).nullable(),
  remote: RegistryRemoteSchema.nullable(),
  packages: z.array(RegistryPackageSchema).max(8),
  /** The custom connector already added from this server, or null. */
  addedAppId: IdSchema.nullable(),
});
export type RegistryServer = z.infer<typeof RegistryServerSchema>;

export const AppToolInfoSchema = z.object({
  appId: IdSchema,
  name: z.string().min(1),
  title: z.string(),
  description: z.string(),
  /** From the server's hints. */
  effect: AppToolEffectSchema,
  level: AppToolLevelSchema,
  /** The tool always asks, such as sending mail or a message. Always allow is refused for it. */
  alwaysAsk: z.boolean(),
});
export type AppToolInfo = z.infer<typeof AppToolInfoSchema>;

export const ShareGrantSchema = z.object({
  id: IdSchema,
  readerBotId: IdSchema,
  sourceBotId: IdSchema,
  reason: ShareReasonSchema,
  expiresAt: IsoTimeSchema,
});
export type ShareGrant = z.infer<typeof ShareGrantSchema>;

// ---- Shapes that the RPC table of 6.2 names in words ----

/** One bot-to-bot exchange, for `team.log`. */
export const TeamExchangeSchema = z.object({
  id: IdSchema,
  fromBotId: IdSchema,
  toBotId: IdSchema,
  /** The request, cut short for display. */
  text: z.string(),
  /** The reply, cut short for display. */
  reply: z.string().nullable(),
  status: TeamExchangeStatusSchema,
  /** True when the reply came after the asker had stopped waiting. */
  repliedLate: z.boolean(),
  askedAt: IsoTimeSchema,
  answeredAt: IsoTimeSchema.nullable(),
});
export type TeamExchange = z.infer<typeof TeamExchangeSchema>;

/** One firing of a routine, for `routines.history`. */
export const RoutineRunSchema = z.object({
  id: IdSchema,
  routineId: IdSchema,
  /** null when the firing was skipped and no run was started. */
  runId: IdSchema.nullable(),
  status: RoutineRunStatusSchema,
  firedAt: IsoTimeSchema,
  endedAt: IsoTimeSchema.nullable(),
  /** Why it was skipped, or the error in one line. */
  note: z.string().nullable(),
});
export type RoutineRun = z.infer<typeof RoutineRunSchema>;

/** What `app.doctor` returns. It holds no email address, organisation id, token, or user name. */
export const DoctorReportSchema = z.object({
  app: z.object({ version: z.string(), protocol: z.number().int() }),
  runtime: z.object({ bun: z.string(), os: z.string(), arch: z.string() }),
  paths: z.object({ dataDir: z.string(), database: z.string(), logs: z.string() }),
  database: z.object({ ok: z.boolean(), sizeBytes: z.number().int().nonnegative().nullable() }),
  memory: z.object({
    totalMb: z.number().nonnegative(),
    freeMb: z.number().nonnegative().nullable(),
    /** The value of `kern.memorystatus_vm_pressure_level`, or null when it cannot be read. */
    pressureLevel: z.number().int().nullable(),
  }),
  connections: z.array(
    z.object({
      id: IdSchema,
      label: z.string(),
      kind: EngineKindSchema,
      state: ConnectionStateSchema,
      version: z.string().nullable(),
      binaryPath: z.string().nullable(),
    }),
  ),
  processes: z.array(
    z.object({
      pid: z.number().int().positive(),
      botId: IdSchema.nullable(),
      connectionId: IdSchema.nullable(),
      startedAt: IsoTimeSchema,
      memoryMb: z.number().nonnegative().nullable(),
    }),
  ),
  queue: z.object({
    active: z.number().int().nonnegative(),
    queued: z.number().int().nonnegative(),
    maxConcurrent: z.number().int().positive(),
    paused: z.boolean(),
  }),
  nextRoutines: z.array(
    z.object({
      routineId: IdSchema,
      botId: IdSchema,
      name: z.string(),
      nextRunAt: IsoTimeSchema,
    }),
  ),
});
export type DoctorReport = z.infer<typeof DoctorReportSchema>;

// ---- Usage (M2, T32) ----

/** One rolling usage window an engine reports, such as Codex's 5-hour and weekly limits. */
export const LimitWindowSchema = z.object({
  /** The window's length: 300 is five hours, 10080 a week. null when the engine does not say. */
  windowMinutes: z.number().int().positive().nullable(),
  usedPercent: z.number().min(0).max(100),
  resetsAt: IsoTimeSchema.nullable(),
});
export type LimitWindow = z.infer<typeof LimitWindowSchema>;

/**
 * The last limit state an engine reported for one connection, kept by the daemon. It comes
 * only from what the engine sends during a run, never from login files. `windows` is empty
 * when the engine gives a state and no figures.
 */
export const ProviderLimitsSchema = z.object({
  state: LimitStateSchema,
  resetsAt: IsoTimeSchema.nullable(),
  windows: z.array(LimitWindowSchema),
  updatedAt: IsoTimeSchema,
});
export type ProviderLimits = z.infer<typeof ProviderLimitsSchema>;

/** Runs and tokens from `RunUsage`, added up. */
export const UsageTotalsSchema = z.object({
  runs: z.number().int().nonnegative(),
  inputTokens: z.number().nonnegative(),
  outputTokens: z.number().nonnegative(),
  /** null when no run reported a cost. */
  costUsd: z.number().nonnegative().nullable(),
  /**
   * How many of the runs reported a cost (M2, T35). Fewer than `runs` means `costUsd` is a
   * floor: some runs cost something nobody reported.
   */
  costRuns: z.number().int().nonnegative(),
});
export type UsageTotals = z.infer<typeof UsageTotalsSchema>;

export const ConnectionUsageSchema = z.object({
  connectionId: IdSchema,
  /** null when the engine has reported no limits. */
  limits: ProviderLimitsSchema.nullable(),
  today: UsageTotalsSchema,
});
export type ConnectionUsage = z.infer<typeof ConnectionUsageSchema>;

/** `usage.summary`: each connected provider's limits and today's totals. */
export const UsageSummarySchema = z.object({
  /** The day the totals cover, in the user's time zone, as YYYY-MM-DD. */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  connections: z.array(ConnectionUsageSchema),
  today: UsageTotalsSchema,
});
export type UsageSummary = z.infer<typeof UsageSummarySchema>;

// ---- Usage history and data (M2, T35) ----

const DaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const UsageDaySchema = z.object({
  /** YYYY-MM-DD in the user's time zone. */
  day: DaySchema,
  totals: UsageTotalsSchema,
});
export type UsageDay = z.infer<typeof UsageDaySchema>;

/** `usage.history`: runs and tokens per day, per bot, and per provider, from stored `RunUsage`. */
export const UsageHistorySchema = z.object({
  /** The first and last day covered, both included. */
  from: DaySchema,
  to: DaySchema,
  /** One entry per day, oldest first, days with no runs included. */
  days: z.array(UsageDaySchema),
  /** Bots with at least one run in the range, most runs first. */
  bots: z.array(z.object({ botId: IdSchema, totals: UsageTotalsSchema })),
  /** Providers with at least one run in the range, most runs first. */
  connections: z.array(z.object({ connectionId: IdSchema, totals: UsageTotalsSchema })),
  total: UsageTotalsSchema,
});
export type UsageHistory = z.infer<typeof UsageHistorySchema>;

export const DATA_PATH_KINDS = ["data", "database", "workspaces", "logs", "appIcons"] as const;
export const DataPathKindSchema = z.enum(DATA_PATH_KINDS);
export type DataPathKind = z.infer<typeof DataPathKindSchema>;

/** One place on disk KivoBot uses. The home folder is written as `~`. */
export const DataPathSchema = z.object({
  kind: DataPathKindSchema,
  path: z.string().min(1),
  /** 0 when the folder is not made yet. null when it is too large to count quickly. */
  bytes: z.number().int().nonnegative().nullable(),
});
export type DataPath = z.infer<typeof DataPathSchema>;

// ---- Search and history (M2, T38) ----

/**
 * What a search looks in. `mine`: the user's messages. `replies`: the bots' messages.
 * `tools`: tool titles. `cards`: approval and question titles. `helpers`: a helper's title
 * and result. `files`: the names of attached files.
 */
export const SEARCH_KINDS = ["mine", "replies", "tools", "cards", "helpers", "files"] as const;
export const SearchKindSchema = z.enum(SEARCH_KINDS);
export type SearchKind = z.infer<typeof SearchKindSchema>;

/** A part of a hit's excerpt that matched, as start and end offsets into `excerpt`. */
export const SearchMarkSchema = z
  .tuple([z.number().int().nonnegative(), z.number().int().nonnegative()])
  .refine(([start, end]) => end > start, { message: "a mark ends after it starts" });
export type SearchMark = z.infer<typeof SearchMarkSchema>;

/** One chat item that matches a search. */
export const SearchHitSchema = z.object({
  itemId: IdSchema,
  botId: IdSchema,
  runId: IdSchema.nullable(),
  kind: z.enum(ITEM_KINDS),
  createdAt: IsoTimeSchema,
  /** A short part of the item's text around the match, with `…` where it was cut. */
  excerpt: z.string().max(1_000),
  marks: z.array(SearchMarkSchema).max(64),
  /** M2, T41. Set for an item of a group chat: the hit opens that group. */
  groupId: IdSchema.nullable().optional(),
});
export type SearchHit = z.infer<typeof SearchHitSchema>;

/** The search index is still being built for older items. Hits may miss some of them. */
export const SearchIndexingSchema = z.object({
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type SearchIndexing = z.infer<typeof SearchIndexingSchema>;

/** One day of a bot's chat, for the History list (in the user's time zone). */
export const HistoryDaySchema = z.object({
  /** YYYY-MM-DD in the user's time zone. */
  day: DaySchema,
  /** Messages that day, the user's and the bot's. */
  count: z.number().int().positive(),
  /** The day's first message, to open the chat there. */
  firstItemId: IdSchema,
  firstAt: IsoTimeSchema,
});
export type HistoryDay = z.infer<typeof HistoryDaySchema>;
// ---- Undo (M2, T39) ----

/**
 * A copy of a bot's workspace, kept in a hidden git repository under
 * `<data>/checkpoints/<botId>` with its own git folder, so the workspace's own `.git` is never
 * touched. `skipped` says why no copy was made, and then nothing can be put back.
 */
export const CheckpointSchema = z.object({
  id: IdSchema,
  botId: IdSchema,
  /** The run it was taken before, or the run whose undo it was taken before. */
  runId: IdSchema.nullable(),
  kind: CheckpointKindSchema,
  createdAt: IsoTimeSchema,
  /** The workspace folder as it was named then. The home folder is written as `~`. */
  workspacePath: z.string().min(1),
  /** Files the run changed, counted when it ended. null while it runs or when skipped. */
  changedFiles: z.number().int().nonnegative().nullable(),
  /** Why no copy was made, in plain words. null when the copy was made. */
  skipped: z.string().nullable(),
  /** When this checkpoint was put back. null while it was not. */
  restoredAt: IsoTimeSchema.nullable(),
});
export type Checkpoint = z.infer<typeof CheckpointSchema>;

/** One file that putting a checkpoint back changes. */
export const FileChangeSchema = z.object({
  /** Relative to the workspace, with `/`. */
  path: z.string().min(1),
  /** `restore`: the run deleted it. `revert`: the run changed it. `remove`: the run made it. */
  change: FileChangeKindSchema,
  /**
   * The file changed again after the run, so undo would replace that later edit. Left alone
   * unless the user ticks it (`checkpoints.restore` `include`).
   */
  stale: z.boolean(),
  /**
   * Why this file is always left alone, such as a folder on the way that is now a link, or a
   * folder that now holds files the run did not make. null when it can change back.
   */
  refused: z.string().nullable(),
});
export type FileChange = z.infer<typeof FileChangeSchema>;

/**
 * A KivoBot action the user can take back: a bot's settings, a memory file, a routine, or a
 * removed provider. Recent changes keeps them for 7 days.
 */
export const ChangeSchema = z.object({
  id: IdSchema,
  kind: ChangeKindSchema,
  /** The bot it belongs to. null for the shared memory file and for a provider. */
  botId: IdSchema.nullable(),
  /** What happened, in plain words, such as "Changed Kivo's instructions". */
  title: z.string().min(1),
  createdAt: IsoTimeSchema,
  /** When the Undo notice closes: 10 seconds after `createdAt`. */
  noticeUntil: IsoTimeSchema,
  /** False when it can no longer be taken back, with the reason in `blocked`. */
  canUndo: z.boolean(),
  /** Why Undo is not offered, such as a newer change to the same thing. */
  blocked: z.string().nullable(),
  undoneAt: IsoTimeSchema.nullable(),
});
export type Change = z.infer<typeof ChangeSchema>;

// ---- Group chats (M2, T41) ----

export const GroupNameSchema = z.string().trim().min(1).max(GROUP_LIMITS.name);

/** What the roster row of a group shows. The daemon keeps it current. */
export const GroupStatusSchema = z.object({
  /** "Name: first line" of the last message in the group, or "" when there is none. */
  preview: z.string(),
  unread: z.number().int().min(0),
  /** True while a member has a card in the group that waits for the user. */
  needsYou: z.boolean(),
  /** The members with a run in the group that is queued or working, in member order. */
  activeBotIds: z.array(IdSchema),
});
export type GroupStatus = z.infer<typeof GroupStatusSchema>;

/**
 * Several bots in one chat. A message with `@Name` goes to that member; one with no `@` goes
 * to the lead. Each member keeps its own engine session. The avatar is drawn from the
 * members' colours, so a group stores none.
 */
export const GroupSchema = z
  .object({
    id: IdSchema,
    name: GroupNameSchema,
    /** In the order the user picked them. Its first member is the default lead. */
    memberIds: z.array(IdSchema).max(GROUP_LIMITS.maxMembers),
    /** A member. null only while the group has no members left. */
    leadId: IdSchema.nullable(),
    snoozedUntil: IsoTimeSchema.nullable(),
    /** No new run of the group starts while it is paused. */
    paused: z.boolean(),
    status: GroupStatusSchema,
    /**
     * Bots that were members and are not now, removed or deleted, with their name and avatar
     * as last seen, so their messages in the group still say who wrote them.
     */
    formerMembers: z.array(
      z.object({ id: IdSchema, name: z.string().min(1), avatar: AvatarSchema }),
    ),
    createdAt: IsoTimeSchema,
    updatedAt: IsoTimeSchema,
    lastActivityAt: IsoTimeSchema.nullable(),
  })
  .refine((g) => new Set(g.memberIds).size === g.memberIds.length, {
    message: "a bot is in a group once",
    path: ["memberIds"],
  })
  .refine((g) => (g.leadId === null ? g.memberIds.length === 0 : g.memberIds.includes(g.leadId)), {
    message: "the lead is a member",
    path: ["leadId"],
  });
export type Group = z.infer<typeof GroupSchema>;
// ---- Skills and workflows (M2, T43) ----

/**
 * A skill: reusable know-how for bots, kept as a folder `<data>/skills/<id>/` with a SKILL.md
 * (a name, a one-line description, then instructions in Markdown) and optional files. Bots see
 * only the name and the description of the skills they may use, and load one with `skill_read`.
 * Nothing in a skill is ever run.
 */
export const SkillSchema = z.object({
  id: SkillIdSchema,
  name: z.string().trim().min(1).max(SKILL_LIMITS.name),
  description: z.string().trim().min(1).max(SKILL_LIMITS.description),
  source: SkillSourceSchema,
  /** The optional files beside SKILL.md, relative to the skill's folder, with `/`. */
  files: z.array(z.string().min(1)).max(SKILL_LIMITS.files),
  /** The size of SKILL.md. */
  bytes: z.number().int().nonnegative(),
  updatedAt: IsoTimeSchema,
});
export type Skill = z.infer<typeof SkillSchema>;

/** A file of a skill being added: its path inside the skill's folder and its bytes, base64. */
export const SkillFileSchema = z.object({
  path: z.string().min(1).max(200),
  base64: z.string(),
});
export type SkillFile = z.infer<typeof SkillFileSchema>;

/** One step: a bot does an instruction, or the user reviews the step before it. */
export const WorkflowStepSchema = z.discriminatedUnion("kind", [
  z.object({
    id: IdSchema,
    kind: z.literal("bot"),
    botId: IdSchema,
    instruction: z.string().trim().min(1).max(WORKFLOW_LIMITS.instruction),
  }),
  z.object({
    id: IdSchema,
    kind: z.literal("review"),
    /** What the user should check. */
    instruction: z.string().trim().max(WORKFLOW_LIMITS.instruction).nullable(),
  }),
]);
export type WorkflowStep = z.infer<typeof WorkflowStepSchema>;

/**
 * A saved chain of steps, run in order with no branching. The first step is a bot's. A
 * review step never follows another review step.
 */
export const WorkflowSchema = z.object({
  id: IdSchema,
  name: z.string().trim().min(1).max(WORKFLOW_LIMITS.name),
  description: z.string().max(WORKFLOW_LIMITS.description).nullable(),
  steps: z.array(WorkflowStepSchema).min(1).max(WORKFLOW_LIMITS.steps),
  /**
   * The routine that starts it on a schedule, or null. It belongs to the first step's bot, so
   * the bot's Routines tab shows it as well.
   */
  routineId: IdSchema.nullable(),
  createdAt: IsoTimeSchema,
  updatedAt: IsoTimeSchema,
  lastRunAt: IsoTimeSchema.nullable(),
});
export type Workflow = z.infer<typeof WorkflowSchema>;

/** One step of one workflow run. */
export const WorkflowStepRunSchema = z.object({
  stepId: IdSchema,
  kind: WorkflowStepKindSchema,
  /** The bot of a bot step. For a review step, the bot whose step is under review. */
  botId: IdSchema.nullable(),
  status: WorkflowStepStatusSchema,
  /** The bot runs of this step, oldest first. A Send back adds one. */
  runIds: z.array(IdSchema),
  /** The output passed on, capped at 6,000 characters. null until the step is done. */
  output: z.string().nullable(),
  /** The last Send back note this step got. */
  note: z.string().nullable(),
  /** A review step's card. */
  reviewItemId: IdSchema.nullable(),
  startedAt: IsoTimeSchema.nullable(),
  endedAt: IsoTimeSchema.nullable(),
  /** Why the step failed or stopped, in one line. */
  error: z.string().nullable(),
});
export type WorkflowStepRun = z.infer<typeof WorkflowStepRunSchema>;

/** One run of a workflow, as a timeline of its steps. */
export const WorkflowRunSchema = z.object({
  id: IdSchema,
  workflowId: IdSchema,
  /** The workflow's name when the run started. */
  workflowName: z.string().min(1),
  trigger: WorkflowTriggerSchema,
  status: WorkflowRunStatusSchema,
  /** The step that runs or waits now, from 0. */
  current: z.number().int().min(0),
  steps: z.array(WorkflowStepRunSchema).min(1).max(WORKFLOW_LIMITS.steps),
  startedAt: IsoTimeSchema,
  endedAt: IsoTimeSchema.nullable(),
  /** Why the run failed or stopped, in one line. */
  error: z.string().nullable(),
});
export type WorkflowRun = z.infer<typeof WorkflowRunSchema>;

// ---- A browser per bot (M2, T42) ----

/** One bot's browser, as the Screen tab shows it. */
export const ScreenStatusSchema = z.object({
  botId: IdSchema,
  /** The Chromium the browser tests cache was found on this Mac. When false, the feature is off. */
  available: z.boolean(),
  /** This bot's own switch. Off by default. */
  botEnabled: z.boolean(),
  /** `available`, Settings `screen`, and `botEnabled` are all true. */
  enabled: z.boolean(),
  state: ScreenStateSchema,
  control: ScreenControllerSchema,
  /** The page open now, or the last one before the browser closed. */
  url: z.string().nullable(),
  title: z.string().nullable(),
  /** The sites this bot may visit without a card, such as "example.com" or "127.0.0.1:8080". */
  sites: z.array(z.string()),
  /** Bot browsers open now on this Mac, for every bot. */
  openCount: z.number().int().nonnegative(),
  maxOpen: z.number().int().positive(),
});
export type ScreenStatus = z.infer<typeof ScreenStatusSchema>;

/** A point on the page, from 0 to 1 across and down the frame the Screen tab shows. */
const ScreenPoint = { x: z.number().min(0).max(1), y: z.number().min(0).max(1) };

/** The user's input while they have taken over. Keys use Playwright names, such as "Enter" or "Control+A". */
export const ScreenInputSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("mouse"),
    action: z.enum(["move", "down", "up"]),
    ...ScreenPoint,
    button: z.enum(["left", "middle", "right"]).optional(),
  }),
  z.object({
    kind: z.literal("wheel"),
    ...ScreenPoint,
    dx: z.number().min(-10_000).max(10_000),
    dy: z.number().min(-10_000).max(10_000),
  }),
  z.object({ kind: z.literal("key"), key: z.string().min(1).max(40) }),
  z.object({ kind: z.literal("text"), text: z.string().min(1).max(SCREEN_LIMITS.textChars) }),
]);
export type ScreenInput = z.infer<typeof ScreenInputSchema>;

// ---- Updates for the agent programs (M2, T51) ----

/** One row of the Updates dialog: KivoBot itself, or one installed agent program. */
export const UpdateRowSchema = z.object({
  /** The catalog id, such as `claude` or `opencode`, or `kivobot` for KivoBot itself. */
  id: IdSchema,
  label: z.string().min(1),
  currentVersion: z.string().nullable(),
  latestVersion: z.string().nullable(),
  method: UpdateMethodSchema,
  /** The install method in words, such as "Homebrew". */
  methodLabel: z.string().min(1),
  /** The update command's words joined by spaces, for display and Copy only. null: none. */
  command: z.string().nullable(),
  status: UpdateRowStatusSchema,
  /** One line about the status, such as why it failed. */
  message: z.string().nullable(),
  /** True when the row has an Update button. */
  canUpdate: z.boolean(),
});
export type UpdateRow = z.infer<typeof UpdateRowSchema>;
