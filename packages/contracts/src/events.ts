import { z } from "zod";
import {
  AppInfoSchema,
  ApprovalSchema,
  BotSchema,
  ChangeSchema,
  ConnectionSchema,
  CustomThemeIdSchema,
  CustomThemeSchema,
  GroupSchema,
  ItemSchema,
  QuestionSchema,
  RoutineSchema,
  RunSchema,
  ScreenStatusSchema,
  SettingsSchema,
  ShareGrantSchema,
  UpdateRowSchema,
  UsageSummarySchema,
  WorkflowRunSchema,
  WorkflowSchema,
} from "./entities";
import {
  BotStateSchema,
  ChatClearPhaseSchema,
  MemoryScopeSchema,
  NoticeLevelSchema,
} from "./enums";
import { IdSchema, IsoTimeSchema } from "./ids";

// The events of master plan 6.3.

/** Stored and ordered. Each one travels in an `evt` frame with a `seq`. */
export const AppEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("bot.updated"), bot: BotSchema }),
  z.object({ type: z.literal("bot.deleted"), botId: IdSchema }),
  z.object({ type: z.literal("item.added"), item: ItemSchema }),
  z.object({ type: z.literal("item.updated"), item: ItemSchema }),
  z.object({ type: z.literal("run.updated"), run: RunSchema }),
  z.object({ type: z.literal("approval.updated"), approval: ApprovalSchema }),
  z.object({ type: z.literal("question.updated"), question: QuestionSchema }),
  z.object({ type: z.literal("routine.updated"), routine: RoutineSchema }),
  z.object({ type: z.literal("routine.deleted"), routineId: IdSchema }),
  z.object({ type: z.literal("connection.updated"), connection: ConnectionSchema }),
  z.object({ type: z.literal("connection.removed"), connectionId: IdSchema }),
  z.object({ type: z.literal("app.removed"), appId: IdSchema }),
  z.object({ type: z.literal("app.updated"), app: AppInfoSchema }),
  z.object({ type: z.literal("share.updated"), grant: ShareGrantSchema, ended: z.boolean() }),
  z.object({
    type: z.literal("memory.updated"),
    scope: MemoryScopeSchema,
    botId: IdSchema.nullable(),
  }),
  z.object({ type: z.literal("settings.updated"), settings: SettingsSchema }),
  /** A custom theme was saved (`theme`) or removed (`theme` is null). */
  z.object({
    type: z.literal("theme.changed"),
    id: CustomThemeIdSchema,
    theme: CustomThemeSchema.nullable(),
  }),
  z.object({ type: z.literal("notice"), level: NoticeLevelSchema, text: z.string() }),
  /**
   * A bot's chat items made at or before `upTo` were cleared (M2, T35): hidden while Undo is
   * open, brought back by Undo, or deleted when the window ends. Every page acts on it.
   */
  z.object({
    type: z.literal("chat.cleared"),
    botId: IdSchema,
    upTo: IsoTimeSchema,
    phase: ChatClearPhaseSchema,
  }),
  /** A group chat was made or changed, or its roster row changed (M2, T41). */
  z.object({ type: z.literal("group.updated"), group: GroupSchema }),
  /** A group chat was deleted, with its messages (M2, T41). */
  z.object({ type: z.literal("group.deleted"), groupId: IdSchema }),
]);
export type AppEvent = z.infer<typeof AppEventSchema>;
export type AppEventType = AppEvent["type"];

export const APP_EVENT_TYPES = [
  "bot.updated",
  "bot.deleted",
  "item.added",
  "item.updated",
  "run.updated",
  "approval.updated",
  "question.updated",
  "routine.updated",
  "routine.deleted",
  "connection.updated",
  "connection.removed",
  "app.removed",
  "app.updated",
  "share.updated",
  "memory.updated",
  "settings.updated",
  "theme.changed",
  "notice",
  "chat.cleared",
  "group.updated",
  "group.deleted",
] as const satisfies ReadonlyArray<AppEventType>;

/** Not stored. Each one travels in a `live` frame. A client that reconnects does not get the ones it missed. */
export const LiveEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("item.delta"), itemId: IdSchema, append: z.string() }),
  z.object({ type: z.literal("tool.output"), itemId: IdSchema, append: z.string() }),
  z.object({
    type: z.literal("bot.activity"),
    botId: IdSchema,
    state: BotStateSchema,
    activity: z.string().nullable(),
  }),
  z.object({ type: z.literal("terminal.data"), terminalId: IdSchema, data: z.string() }),
  z.object({ type: z.literal("terminal.exit"), terminalId: IdSchema, code: z.number().int() }),
  /** A provider reported new limits, or a run ended (M2, T32). The whole summary, as `usage.summary` gives it. */
  z.object({ type: z.literal("usage.updated"), summary: UsageSummarySchema }),
  /**
   * The user changed something that has Undo (M2, T39): every page offers Undo until the
   * change's `noticeUntil`. A page that missed it finds it in Recent changes.
   */
  z.object({ type: z.literal("change.recorded"), change: ChangeSchema }),
  /** The skill library changed (M2, T43). Pages read `skills.list` again. */
  z.object({ type: z.literal("skills.changed") }),
  /** A workflow was saved (`workflow`) or deleted (`workflow` is null) (M2, T43). */
  z.object({
    type: z.literal("workflow.updated"),
    workflowId: IdSchema,
    workflow: WorkflowSchema.nullable(),
  }),
  /** A workflow run moved on (M2, T43). */
  z.object({ type: z.literal("workflow.run"), run: WorkflowRunSchema }),
  /** A bot's browser opened, closed, moved to another page, or changed hands (M2, T42). */
  z.object({ type: z.literal("screen.updated"), status: ScreenStatusSchema }),
  /**
   * One frame of a bot's page, a JPEG in base64, about 5 a second while a Screen tab watches
   * it (M2, T42). `width` and `height` are the frame's own size in pixels.
   */
  z.object({
    type: z.literal("screen.frame"),
    botId: IdSchema,
    data: z.string().min(1),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  /** One line an update command printed (M2, T51). */
  z.object({
    type: z.literal("updates.output"),
    jobId: IdSchema,
    rowId: IdSchema,
    line: z.string(),
  }),
  /** The Updates rows changed: a check ended, or an update moved on (M2, T51). */
  z.object({
    type: z.literal("updates.changed"),
    rows: z.array(UpdateRowSchema),
    jobId: IdSchema.nullable(),
  }),
]);
export type LiveEvent = z.infer<typeof LiveEventSchema>;
export type LiveEventType = LiveEvent["type"];

export const LIVE_EVENT_TYPES = [
  "item.delta",
  "tool.output",
  "bot.activity",
  "terminal.data",
  "terminal.exit",
  "usage.updated",
  "change.recorded",
  "skills.changed",
  "workflow.updated",
  "workflow.run",
  "screen.updated",
  "screen.frame",
  "updates.output",
  "updates.changed",
] as const satisfies ReadonlyArray<LiveEventType>;
