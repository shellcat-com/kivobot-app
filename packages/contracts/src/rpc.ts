import { z } from "zod";
import {
  AppearanceSchema,
  AppInfoSchema,
  ApprovalSchema,
  AppToolInfoSchema,
  AttachmentSchema,
  AvatarSchema,
  BotNameSchema,
  BotSchema,
  BotTemplateSchema,
  ChangeSchema,
  CheckpointSchema,
  CommunityThemeSchema,
  ConnectionSchema,
  CustomAgentSchema,
  CustomThemeDraftSchema,
  CustomThemeIdSchema,
  CustomThemeSchema,
  DataPathSchema,
  DoctorReportSchema,
  EnvNameSchema,
  EnvValueSchema,
  FileChangeSchema,
  GroupNameSchema,
  GroupSchema,
  HistoryDaySchema,
  ItemSchema,
  LaunchArgSchema,
  ModelInfoSchema,
  NewBotDefaultsSchema,
  NotificationPrefsSchema,
  PageItemSchema,
  PageVersionSchema,
  PermissionRuleSchema,
  QuestionAnswersSchema,
  QuestionSchema,
  RegistryServerSchema,
  RoutineRunSchema,
  RoutineScheduleSchema,
  RoutineSchema,
  RunSchema,
  RunSummarySchema,
  ScreenInputSchema,
  ScreenStatusSchema,
  SearchHitSchema,
  SearchIndexingSchema,
  SearchKindSchema,
  SettingsSchema,
  ShareGrantSchema,
  SkillFileSchema,
  SkillIdSchema,
  SkillSchema,
  SpendingLimitsSchema,
  TeamExchangeSchema,
  UpdateRowSchema,
  UsageHistorySchema,
  UsageSummarySchema,
  WorkflowRunSchema,
  WorkflowSchema,
} from "./entities";
import {
  AllowScopeSchema,
  ApprovalDecisionSchema,
  AppToolLevelSchema,
  ClientFileStatusSchema,
  ExportPartSchema,
  HandoffIncludeSchema,
  LimitResponseSchema,
  MemoryScopeSchema,
  MissedPolicySchema,
  OtherModelChoiceSchema,
  PermissionModeSchema,
  ReplyStyleSchema,
  ScreenControllerSchema,
  SnapshotOutcomeSchema,
  WorkflowReviewResponseSchema,
} from "./enums";
import { IdSchema, IsoTimeSchema } from "./ids";
import {
  ATTACHMENT_LIMITS,
  GROUP_LIMITS,
  LIMITS,
  PROVIDER_LAUNCH_LIMITS,
  SKILL_LIMITS,
  THEME_LIMITS,
  UNDO_LIMITS,
  WORKFLOW_LIMITS,
} from "./limits";

// The RPC table of master plan 6.2. One entry per method: the params and the result.
//
// Conventions:
// - Params are always an object. A method with no params takes {}.
// - A result that is one entity is that entity. A list is wrapped: { bots }, { rules }, { models }.
// - A method that only confirms returns { ok: true }.
// - A partial update names the id and only the fields that change.

/** The result of a method that only confirms. */
export const OkSchema = z.object({ ok: z.literal(true) });
export type Ok = z.infer<typeof OkSchema>;

const NoParams = z.object({});

/** What `updates.list` and `updates.check` answer (M2, T51). */
const UpdatesListSchema = z.object({
  rows: z.array(UpdateRowSchema),
  /** When the newest versions were last read. null: never. */
  checkedAt: IsoTimeSchema.nullable(),
  jobId: IdSchema.nullable(),
});
const ById = z.object({ id: IdSchema });
const ByBot = z.object({ botId: IdSchema });

/** An export the page saves as a file (M2, T35 and T46). */
const ExportZipSchema = z.object({
  fileName: z.string().regex(/^[\w.-]+\.zip$/),
  /** The zip file, base64. */
  zipBase64: z.string().min(1),
  bytes: z.number().int().positive(),
});
const ByConnection = z.object({ connectionId: IdSchema });
const ByApp = z.object({ appId: IdSchema });
const ByTerminal = z.object({ terminalId: IdSchema });

const modelId = z.string().min(1).max(200);
const effortName = z.string().min(1).max(40);

/** The fields that make a bot. Used by `bots.create` and by a hand-off to a new bot. */
export const NewBotSchema = z.object({
  name: BotNameSchema,
  avatar: AvatarSchema,
  connectionId: IdSchema,
  model: modelId.optional(),
});
export type NewBot = z.infer<typeof NewBotSchema>;

/**
 * Any subset of the settings. `appearance`, `notifications`, `newBotDefaults`, and
 * `spendingLimits` may themselves be subsets. The daemon merges them. `shortcuts` and
 * `spendingLimits.providers` replace the whole map.
 */
export const SettingsPatchSchema = SettingsSchema.partial().extend({
  appearance: AppearanceSchema.partial().optional(),
  notifications: NotificationPrefsSchema.partial().optional(),
  newBotDefaults: NewBotDefaultsSchema.partial().optional(),
  spendingLimits: SpendingLimitsSchema.partial().optional(),
});
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

const routineFields = z.object({
  name: RoutineSchema.shape.name,
  instruction: RoutineSchema.shape.instruction,
  schedule: RoutineScheduleSchema,
  missedPolicy: MissedPolicySchema,
  enabled: z.boolean(),
});

/** A workflow step as the editor sends it. A step without an id is new. */
const workflowStepDraft = z.discriminatedUnion("kind", [
  z.object({
    id: IdSchema.optional(),
    kind: z.literal("bot"),
    botId: IdSchema,
    instruction: z.string().trim().min(1).max(WORKFLOW_LIMITS.instruction),
  }),
  z.object({
    id: IdSchema.optional(),
    kind: z.literal("review"),
    instruction: z.string().trim().max(WORKFLOW_LIMITS.instruction).nullable(),
  }),
]);

const memoryTarget = z.object({
  scope: MemoryScopeSchema,
  /** Required when the scope is `bot`. */
  botId: IdSchema.optional(),
});
const needsBotId = (p: { scope: "bot" | "user"; botId?: string | undefined }) =>
  p.scope === "user" || p.botId !== undefined;
const needsBotIdIssue = { message: "botId is required when scope is bot", path: ["botId"] };

export const rpcMethods = {
  // ---- app ----
  "app.snapshot": {
    params: NoParams,
    /** `approvals` and `questions` hold only the ones that wait for the user (status `pending`). */
    result: z.object({
      settings: SettingsSchema,
      bots: z.array(BotSchema),
      connections: z.array(ConnectionSchema),
      approvals: z.array(ApprovalSchema),
      questions: z.array(QuestionSchema),
      /** M2, T41. */
      groups: z.array(GroupSchema),
      lastSeq: z.number().int().nonnegative(),
    }),
  },
  "app.subscribe": {
    params: z.object({ sinceSeq: z.number().int().nonnegative() }),
    /**
     * The stored events after `sinceSeq` are sent as `evt` frames before this result.
     * When more than 5,000 are missing the request fails with `resync_required`.
     */
    result: z.object({
      replayed: z.number().int().nonnegative(),
      lastSeq: z.number().int().nonnegative(),
    }),
  },
  "app.setSettings": { params: SettingsPatchSchema, result: SettingsSchema },
  "app.doctor": { params: NoParams, result: DoctorReportSchema },
  "app.stopAll": {
    params: NoParams,
    result: z.object({ stopped: z.number().int().nonnegative() }),
  },

  // ---- bots ----
  "bots.create": {
    params: NewBotSchema.extend({ isPrimary: z.boolean().optional() }),
    result: BotSchema,
  },
  "bots.update": {
    params: z.object({
      id: IdSchema,
      name: BotNameSchema.optional(),
      avatar: AvatarSchema.optional(),
      job: z.string().max(LIMITS.job).nullable().optional(),
      instructions: z.string().max(LIMITS.instructions).nullable().optional(),
      hidden: z.boolean().optional(),
      pinned: z.boolean().optional(),
      canAskTeam: z.boolean().optional(),
      allowedAppIds: z.array(IdSchema).nullable().optional(),
      helpersAllowed: z.boolean().optional(),
      helperConnectionIds: z.array(IdSchema).nullable().optional(),
      model: modelId.nullable().optional(),
      effort: effortName.nullable().optional(),
      permissionMode: PermissionModeSchema.optional(),
      workspacePath: z.string().min(1).optional(),
      loadProjectInstructions: z.boolean().optional(),
      otherModelChoice: OtherModelChoiceSchema.nullable().optional(),
      /** M2, T43. The skills the bot may load. Replaces the whole list. */
      skills: z.array(SkillIdSchema).max(SKILL_LIMITS.perBot).optional(),
      /** M2, T52. */
      replyStyle: ReplyStyleSchema.optional(),
    }),
    result: BotSchema,
  },
  "bots.setConnection": {
    params: z.object({
      id: IdSchema,
      connectionId: IdSchema,
      /** The model on the new connection. Left out: its default (T33). */
      model: modelId.nullable().optional(),
      effort: effortName.nullable().optional(),
      /**
       * Before the switch, the current engine condenses the last messages into a summary,
       * which goes with the first turn of the new session and shows in the chat (T33).
       */
      carrySummary: z.boolean().optional(),
    }),
    result: BotSchema,
  },
  "bots.resetConversation": { params: ById, result: OkSchema },
  "bots.delete": { params: ById, result: OkSchema },
  "bots.createFromTemplate": {
    params: z.object({
      templateId: IdSchema,
      connectionId: IdSchema,
      name: BotNameSchema.optional(),
      avatar: AvatarSchema.optional(),
      model: modelId.optional(),
    }),
    result: BotSchema,
  },
  "bots.snooze": {
    params: z.object({ id: IdSchema, until: IsoTimeSchema }),
    result: BotSchema,
  },
  "bots.wake": { params: ById, result: BotSchema },
  "bots.setPaused": {
    params: z.object({ id: IdSchema, paused: z.boolean() }),
    result: BotSchema,
  },

  // ---- templates ----
  "templates.list": {
    params: NoParams,
    result: z.object({ templates: z.array(BotTemplateSchema) }),
  },

  // ---- chat ----
  "chat.history": {
    params: z.object({
      botId: IdSchema,
      /** An item id. The page holds the items older than it. Left out, the newest page. */
      before: IdSchema.optional(),
      limit: z.number().int().min(1).max(LIMITS.historyPage),
    }),
    /** Items made by a helper's run are left out, except its cards. */
    result: z.object({ items: z.array(ItemSchema), hasMore: z.boolean() }),
  },
  "chat.send": {
    params: z
      .object({
        /** Give exactly one of `botId` and `groupId` (M2, T41). */
        botId: IdSchema.optional(),
        /**
         * M2, T41. The message goes to a group chat: to each member named in `mentions` or
         * with `@Name` in the text, or to the lead when it names none. Text only: no `once`
         * and no attachments.
         */
        groupId: IdSchema.optional(),
        /** May be empty when the message carries attachments (T37). */
        text: z.string().max(LIMITS.messageText),
        /** Made by the client. Sending the same one twice creates one message. */
        clientId: z.string().min(1).max(64),
        /** Stop the active run first and start this message ahead of the queue. */
        sendNow: z.boolean().optional(),
        /** Ids of the bots the user pointed at with `@`. */
        mentions: z.array(IdSchema).max(LIMITS.mentionsPerMessage).optional(),
        /**
         * "Ask once" (T33): this message goes to a one-off helper on this provider and model,
         * and the bot stays on its own. The result's `run` is the helper's run.
         */
        once: z
          .object({
            connectionId: IdSchema,
            model: modelId.optional(),
            effort: effortName.optional(),
            /** The user allowed the cost of a provider billed per token (4.20). */
            costAllowed: z.boolean().optional(),
          })
          .optional(),
        /**
         * Ids from the upload route or `snapshots.capture`, for this bot (T37). They go with the
         * message to the bot's engine.
         */
        attachments: z.array(IdSchema).max(ATTACHMENT_LIMITS.perMessage).optional(),
      })
      .refine((p) => p.text.trim().length > 0 || (p.attachments?.length ?? 0) > 0, {
        message: "a message needs text or an attachment",
        path: ["text"],
      })
      .refine((p) => (p.botId === undefined) !== (p.groupId === undefined), {
        message: "give botId or groupId, and not both",
        path: ["botId"],
      })
      .refine((p) => p.groupId === undefined || (!p.once && !p.attachments?.length), {
        message: "a group message is text only",
        path: ["groupId"],
      }),
    /** In a group, `run` is the first of the runs it started (M2, T41). */
    result: z.object({ item: ItemSchema, run: RunSchema }),
  },
  "chat.stop": { params: ByBot, result: OkSchema },
  "chat.markRead": {
    /** `read: false` marks the chat unread. Left out, it marks it read. */
    params: z.object({ botId: IdSchema, read: z.boolean().optional() }),
    result: OkSchema,
  },
  "chat.handOff": {
    params: z
      .object({
        fromBotId: IdSchema,
        /**
         * M2, T41. Hand off from a group chat: the included part comes from the group's
         * messages and the source note goes in the group. `fromBotId` is then the group's
         * lead, or the member the user handed off from.
         */
        fromGroupId: IdSchema.optional(),
        /** Give exactly one of `toBotId` and `newBot`. */
        toBotId: IdSchema.optional(),
        newBot: NewBotSchema.optional(),
        note: z.string().max(LIMITS.note).optional(),
        include: HandoffIncludeSchema,
      })
      .refine((p) => (p.toBotId === undefined) !== (p.newBot === undefined), {
        message: "give toBotId or newBot, and not both",
        path: ["toBotId"],
      }),
    /** The run that was queued on the target bot. */
    result: RunSchema,
  },
  "chat.export": {
    params: z.object({ botId: IdSchema, part: ExportPartSchema }),
    result: z.object({ markdown: z.string() }),
  },

  // ---- cards and rules ----
  "approvals.respond": {
    params: z.object({
      id: IdSchema,
      decision: ApprovalDecisionSchema,
      message: z.string().max(LIMITS.note).optional(),
      /** With `allow_always`: how far it reaches. Left out, it means `bot`. */
      scope: AllowScopeSchema.optional(),
    }),
    result: ApprovalSchema,
  },
  "questions.answer": {
    params: z.object({ id: IdSchema, answers: QuestionAnswersSchema }),
    result: QuestionSchema,
  },
  "rules.list": { params: ByBot, result: z.object({ rules: z.array(PermissionRuleSchema) }) },
  "rules.delete": { params: ById, result: OkSchema },

  // ---- connections ----
  "connections.list": {
    params: NoParams,
    result: z.object({ connections: z.array(ConnectionSchema) }),
  },
  "connections.refresh": {
    params: NoParams,
    result: z.object({ connections: z.array(ConnectionSchema) }),
  },
  "connections.models": {
    /** `refresh` skips the 5-minute cache. */
    params: z.object({ connectionId: IdSchema, refresh: z.boolean().optional() }),
    result: z.object({ models: z.array(ModelInfoSchema) }),
  },
  "connections.signIn": { params: ByConnection, result: z.object({ terminalId: IdSchema }) },
  "connections.remove": { params: ByConnection, result: OkSchema },
  "connections.add": {
    params: z.object({
      preset: z.string().min(1).max(64),
      /** M2, T40. With `preset: "custom"`: the agent to add. */
      custom: CustomAgentSchema.optional(),
    }),
    result: ConnectionSchema,
  },
  "connections.update": {
    params: z.object({
      id: IdSchema,
      enabled: z.boolean().optional(),
      displayName: z.string().trim().min(1).max(60).nullable().optional(),
      binaryPathOverride: z.string().min(1).nullable().optional(),
      /** M2, T40. ACP agents only. An empty list clears them. */
      launchArgs: z.array(LaunchArgSchema).max(PROVIDER_LAUNCH_LIMITS.args).optional(),
      /** M2, T40. Custom agents only. */
      workingFolder: z.string().min(1).max(PROVIDER_LAUNCH_LIMITS.path).nullable().optional(),
    }),
    result: ConnectionSchema,
  },
  /**
   * M2, T40. Saves environment variables for a provider. Values go to the macOS Keychain and
   * never come back: the answer holds the names only. `remove` deletes names.
   */
  "connections.setEnv": {
    params: z.object({
      connectionId: IdSchema,
      set: z.record(EnvNameSchema, EnvValueSchema).optional(),
      remove: z.array(EnvNameSchema).max(PROVIDER_LAUNCH_LIMITS.envVars).optional(),
    }),
    result: z.object({ names: z.array(EnvNameSchema) }),
  },
  /** M2, T40. The names of a provider's saved variables. Never their values. */
  "connections.env": {
    params: ByConnection,
    result: z.object({ names: z.array(EnvNameSchema) }),
  },
  "connections.setModelPrefs": {
    params: z.object({
      connectionId: IdSchema,
      modelId,
      favorite: z.boolean().optional(),
      hidden: z.boolean().optional(),
    }),
    result: z.object({ models: z.array(ModelInfoSchema) }),
  },

  // ---- the sign-in terminal ----
  "terminal.input": { params: ByTerminal.extend({ data: z.string() }), result: OkSchema },
  "terminal.resize": {
    params: ByTerminal.extend({
      cols: z.number().int().min(1).max(1000),
      rows: z.number().int().min(1).max(500),
    }),
    result: OkSchema,
  },
  "terminal.close": { params: ByTerminal, result: OkSchema },

  // ---- routines ----
  "routines.list": { params: ByBot, result: z.object({ routines: z.array(RoutineSchema) }) },
  "routines.create": {
    params: routineFields
      .partial({ missedPolicy: true, enabled: true })
      .extend({ botId: IdSchema }),
    result: RoutineSchema,
  },
  "routines.update": {
    params: routineFields.partial().extend({ id: IdSchema }),
    result: RoutineSchema,
  },
  "routines.delete": { params: ById, result: OkSchema },
  "routines.runNow": { params: ById, result: OkSchema },
  "routines.history": {
    params: z.object({ routineId: IdSchema }),
    /** The last ten firings, newest first. */
    result: z.object({ runs: z.array(RoutineRunSchema) }),
  },

  // ---- memory ----
  "memory.get": {
    params: memoryTarget.refine(needsBotId, needsBotIdIssue),
    result: z.object({
      content: z.string(),
      path: z.string(),
      /** null when the file does not exist yet. */
      updatedAt: IsoTimeSchema.nullable(),
    }),
  },
  "memory.set": {
    params: memoryTarget
      .extend({ content: z.string().max(LIMITS.memoryContent) })
      .refine(needsBotId, needsBotIdIssue),
    result: z.object({ updatedAt: IsoTimeSchema }),
  },

  // ---- runs ----
  "runs.get": {
    params: ById,
    result: z.object({
      run: RunSchema,
      items: z.array(ItemSchema),
      helperRuns: z.array(RunSchema),
    }),
  },
  "runs.list": {
    params: z.object({
      since: IsoTimeSchema.optional(),
      limit: z.number().int().min(1).max(LIMITS.runsPage),
    }),
    result: z.object({ runs: z.array(RunSummarySchema) }),
  },
  /** A new queued run with the same request. */
  "runs.runAgain": { params: ById, result: RunSchema },
  "runs.stop": { params: ById, result: OkSchema },

  // ---- sharing ----
  "shares.list": { params: ByBot, result: z.object({ grants: z.array(ShareGrantSchema) }) },
  "shares.revoke": { params: ById, result: OkSchema },

  // ---- apps ----
  "apps.list": { params: NoParams, result: z.object({ apps: z.array(AppInfoSchema) }) },
  "apps.connect": {
    /** `token` is for an app that connects with a token instead of a sign-in page. */
    params: ByApp.extend({ token: z.string().min(1).max(LIMITS.token).optional() }),
    /** `signInUrl` is the app's own sign-in page when the app uses OAuth, otherwise null. */
    result: z.object({ app: AppInfoSchema, signInUrl: z.url().nullable() }),
  },
  "apps.disconnect": { params: ByApp, result: OkSchema },
  /** Removes a custom connector, its tool levels, and its secrets. */
  "apps.removeCustom": { params: ByApp, result: OkSchema },
  "apps.addCustom": {
    params: z
      .object({
        name: z.string().trim().min(1).max(LIMITS.appName),
        /** Give exactly one of `url` and `command`. */
        url: z.url().optional(),
        command: z.string().min(1).max(LIMITS.command).optional(),
        /** Only with `url`. */
        token: z.string().min(1).max(LIMITS.token).optional(),
        /**
         * The MCP registry server this connector comes from (M2, T45). The daemon reads its
         * logo and website from its own copy of the registry entry, not from the page.
         */
        registryName: z.string().min(3).max(LIMITS.registryName).optional(),
      })
      .refine((p) => (p.url === undefined) !== (p.command === undefined), {
        message: "give a web address or a command, and not both",
        path: ["url"],
      })
      .refine((p) => p.token === undefined || p.url !== undefined, {
        message: "a token goes with a web address",
        path: ["token"],
      }),
    result: AppInfoSchema,
  },
  "apps.tools": { params: ByApp, result: z.object({ tools: z.array(AppToolInfoSchema) }) },
  "apps.setToolLevel": {
    params: ByApp.extend({ tool: z.string().min(1), level: AppToolLevelSchema }),
    result: AppToolInfoSchema,
  },
  /**
   * Searches the official MCP registry through the daemon (M2, T45). An empty query lists
   * the registry from the start. `cursor` is the `nextCursor` of the page before.
   */
  "apps.registrySearch": {
    params: z.object({
      query: z.string().trim().max(LIMITS.registryQuery),
      cursor: z
        .string()
        .min(1)
        .max(LIMITS.registryName + 120)
        .optional(),
    }),
    result: z.object({
      servers: z.array(RegistryServerSchema).max(LIMITS.registryPage),
      nextCursor: z.string().nullable(),
    }),
  },
  /**
   * Saves or clears a client id the user registered with an app (M2, T45). Sign-in uses it
   * before the client file and dynamic registration.
   */
  "apps.setClientId": {
    params: ByApp.extend({
      clientId: z.string().trim().min(1).max(LIMITS.clientId).nullable(),
    }),
    result: AppInfoSchema,
  },
  /**
   * KivoBot's public client file (M2, T45): the address in `settings.oauthClientFileUrl`,
   * whether a sign-in server can read it, and the file to publish there.
   */
  "apps.clientFile": {
    params: NoParams,
    result: z.object({
      url: z.url().nullable(),
      status: ClientFileStatusSchema,
      /** One plain sentence about the status. */
      message: z.string(),
      /** The JSON to publish at `url`. null when no address is set. */
      document: z.string().nullable(),
    }),
  },

  // ---- helpers ----
  "helpers.review": {
    /** A second opinion on one bot message (master plan 4.20). */
    params: z.object({
      itemId: IdSchema,
      connectionId: IdSchema,
      model: modelId.optional(),
      effort: effortName.optional(),
    }),
    result: RunSchema,
  },

  // ---- themes (T27) ----
  "themes.list": { params: NoParams, result: z.object({ themes: z.array(CustomThemeSchema) }) },
  "themes.save": {
    /** Creates a theme, or replaces the one with `id`. */
    params: CustomThemeDraftSchema.extend({ id: CustomThemeIdSchema.optional() }),
    result: CustomThemeSchema,
  },
  "themes.remove": { params: z.object({ id: CustomThemeIdSchema }), result: OkSchema },
  "themes.searchCommunity": {
    /** An empty query lists the most downloaded themes. */
    params: z.object({ query: z.string().max(THEME_LIMITS.query) }),
    result: z.object({ results: z.array(CommunityThemeSchema).max(THEME_LIMITS.searchResults) }),
  },
  "themes.importCommunity": {
    /**
     * Reads the themes inside an extension. Each comes back as a draft that is not saved.
     * With `label`, only that theme. Without it, every theme the extension has.
     */
    params: z.object({
      extensionId: z.string().min(3).max(200),
      version: z.string().min(1).max(100),
      label: z.string().min(1).max(200).optional(),
    }),
    result: z.object({ drafts: z.array(CustomThemeDraftSchema).min(1) }),
  },

  // ---- team and diagnostics ----
  "team.log": { params: ByBot, result: z.object({ exchanges: z.array(TeamExchangeSchema) }) },
  "diagnostics.export": {
    params: z.object({ includeChats: z.boolean() }),
    result: z.object({ path: z.string().min(1) }),
  },

  // ---- usage (M2, T32, granted by the lead) ----
  "usage.summary": { params: NoParams, result: UsageSummarySchema },

  // ---- usage history and data (M2, T35, granted by the lead) ----
  /** Runs and tokens per day, per bot, and per provider, for the last `days` days (default 30). */
  "usage.history": {
    params: z.object({ days: z.number().int().min(1).max(30).optional() }),
    result: UsageHistorySchema,
  },
  /** Where the data folder, the database, workspaces, logs, and app icons live, with sizes. */
  "data.paths": { params: NoParams, result: z.object({ paths: z.array(DataPathSchema) }) },
  /** A bot's chat as Markdown and JSON in one zip, for the page to save. */
  "data.exportBot": { params: ByBot, result: ExportZipSchema },
  /** M2, T46. A group chat as Markdown and JSON in one zip, as `data.exportBot` does for a bot. */
  "data.exportGroup": { params: z.object({ groupId: IdSchema }), result: ExportZipSchema },
  /**
   * Hides a bot's chat now and deletes it when `undoUntil` passes. With `undo`, brings back a
   * chat cleared in the last 10 seconds. A bot that is working cannot be cleared.
   */
  "data.clearHistory": {
    params: ByBot.extend({ undo: z.boolean().optional() }),
    result: z.object({
      /** How many chat rows were hidden or brought back. */
      count: z.number().int().nonnegative(),
      /** When the hidden rows are deleted. null after an undo. */
      undoUntil: IsoTimeSchema.nullable(),
    }),
  },
  // ---- snapshots (M2, T37, granted by the lead) ----
  "snapshots.capture": {
    /**
     * macOS only. The daemon runs screencapture: the user clicks a window, or presses Esc.
     * The picture is stored like an upload for this bot. The call waits for the user.
     */
    params: ByBot,
    result: z.object({
      outcome: SnapshotOutcomeSchema,
      /** Set when the outcome is `captured`. */
      attachment: AttachmentSchema.nullable(),
    }),
  },
  // ---- search and history (M2, T38) ----
  /**
   * Finds chat items by their words, newest first, 50 a page. `text` takes plain words
   * (each matches the start of a word), "quoted phrases", and -word to leave a word out;
   * the first 12 count. Newest first means newest written. Pass `nextCursor` back as
   * `cursor` for the next page.
   */
  "search.query": {
    params: z.object({
      text: z.string().max(500),
      botId: IdSchema.optional(),
      kind: SearchKindSchema.optional(),
      /** Items at or after this time. */
      from: IsoTimeSchema.optional(),
      /** Items before this time. */
      to: IsoTimeSchema.optional(),
      cursor: z.string().min(1).max(200).optional(),
    }),
    result: z.object({
      hits: z.array(SearchHitSchema).max(50),
      nextCursor: z.string().min(1).nullable(),
      /** Set while older items are still being added to the index. */
      indexing: SearchIndexingSchema.nullable(),
      /** Words and phrases past the first 12, which the search left out. */
      ignoredTerms: z.number().int().nonnegative(),
    }),
  },
  /** The days a bot's chat has messages, newest first, with a count for each. */
  "search.days": {
    params: ByBot,
    result: z.object({ days: z.array(HistoryDaySchema) }),
  },

  // ---- undo and spending limits (M2, T39, granted by the lead) ----
  /** A bot's checkpoints, newest first. At most 50 are kept. */
  "checkpoints.list": {
    params: ByBot,
    result: z.object({ checkpoints: z.array(CheckpointSchema) }),
  },
  /**
   * What putting a checkpoint back would change now: the files of the workspace that differ
   * from the checkpoint. `files` lists at most 500; `total` counts them all.
   */
  "checkpoints.preview": {
    params: ById,
    result: z.object({
      checkpoint: CheckpointSchema,
      files: z.array(FileChangeSchema).max(UNDO_LIMITS.previewFiles),
      total: z.number().int().nonnegative(),
    }),
  },
  /**
   * Puts a checkpoint's files back. A new `before_undo` checkpoint is taken first, so the
   * undo can itself be undone. A bot that is working cannot be restored. Files marked `stale`
   * in the preview stay as they are unless named in `include`; `refused` ones always stay.
   */
  "checkpoints.restore": {
    params: ById.extend({
      include: z.array(z.string().min(1)).max(UNDO_LIMITS.previewFiles).optional(),
    }),
    result: z.object({
      /** How many files changed back. */
      restored: z.number().int().nonnegative(),
      /** How many files were left as they are: changed since the run, or refused. */
      left: z.number().int().nonnegative(),
      /** The checkpoint taken just before, to redo with. null when nothing changed. */
      undo: CheckpointSchema.nullable(),
    }),
  },
  /** The KivoBot actions of the last 7 days, newest first. */
  "changes.recent": {
    params: NoParams,
    result: z.object({ changes: z.array(ChangeSchema) }),
  },
  /** Takes one action back. Refused when it was undone already or changed again since. */
  "changes.undo": { params: ById, result: ChangeSchema },
  /**
   * Answers a `limit_reached` card: let this one run go over the limit, or cancel it. Raise
   * limit is `app.setSettings`; the held runs start once they fit under the new limit.
   */
  "limits.respond": {
    params: z.object({ itemId: IdSchema, response: LimitResponseSchema }),
    result: ItemSchema,
  },

  // ---- a bot's files (M2, T49, granted by the lead) ----
  /**
   * Opens a file of the bot's workspace in its own app ("open"), or shows it in Finder
   * ("reveal"). `path` is relative to the workspace. Refused outside the workspace, through a
   * link, or when the file is not there. macOS only.
   */
  "workspace.reveal": {
    params: z.object({
      botId: IdSchema,
      path: z.string().min(1).max(1_024),
      action: z.enum(["open", "reveal"]),
    }),
    result: OkSchema,
  },

  // ---- group chats (M2, T41, granted by the lead) ----
  "groups.list": { params: NoParams, result: z.object({ groups: z.array(GroupSchema) }) },
  /** The lead is the first member when left out. */
  "groups.create": {
    params: z.object({
      name: GroupNameSchema,
      memberIds: z.array(IdSchema).min(GROUP_LIMITS.minMembers).max(GROUP_LIMITS.maxMembers),
      leadId: IdSchema.optional(),
    }),
    result: GroupSchema,
  },
  /**
   * `memberIds` replaces the list. A lead that leaves passes the lead to the first member.
   * `snoozedUntil` snoozes the group, null wakes it. `paused` holds its new runs.
   */
  "groups.update": {
    params: z.object({
      id: IdSchema,
      name: GroupNameSchema.optional(),
      memberIds: z
        .array(IdSchema)
        .min(GROUP_LIMITS.minMembers)
        .max(GROUP_LIMITS.maxMembers)
        .optional(),
      leadId: IdSchema.optional(),
      snoozedUntil: IsoTimeSchema.nullable().optional(),
      paused: z.boolean().optional(),
    }),
    result: GroupSchema,
  },
  /** Stops the group's runs, then deletes the group and its messages. The bots stay. */
  "groups.delete": { params: ById, result: OkSchema },
  /** One page of a group chat, oldest first. A helper's items are left out, except cards. */
  "groups.history": {
    params: z.object({
      groupId: IdSchema,
      before: IdSchema.optional(),
      limit: z.number().int().min(1).max(LIMITS.historyPage),
    }),
    result: z.object({ items: z.array(ItemSchema), hasMore: z.boolean() }),
  },
  /** Stops every member's run in the group, queued ones too. */
  "groups.stop": {
    params: z.object({ groupId: IdSchema }),
    result: z.object({ stopped: z.number().int().nonnegative() }),
  },
  "groups.markRead": {
    params: z.object({ groupId: IdSchema, read: z.boolean().optional() }),
    result: OkSchema,
  },
  /** The group chat, or its last answer, as Markdown. */
  "groups.export": {
    params: z.object({ groupId: IdSchema, part: ExportPartSchema }),
    result: z.object({ markdown: z.string() }),
  },
  // ---- skills and workflows (M2, T43, granted by the lead) ----
  /** Every skill in the library, by name. */
  "skills.list": { params: NoParams, result: z.object({ skills: z.array(SkillSchema) }) },
  /** One skill with its instructions: the part of SKILL.md after the name and description. */
  "skills.get": {
    params: z.object({ id: SkillIdSchema }),
    result: z.object({ skill: SkillSchema, instructions: z.string() }),
  },
  /**
   * Writes a skill's SKILL.md from the editor. Without `id` it makes a new skill, its id made
   * from the name. A starter skill the user edits becomes the user's own.
   */
  "skills.save": {
    params: z.object({
      id: SkillIdSchema.optional(),
      name: SkillSchema.shape.name,
      description: SkillSchema.shape.description,
      instructions: z.string().max(SKILL_LIMITS.fileBytes),
    }),
    result: SkillSchema,
  },
  /**
   * Adds a skill from a Markdown file or a folder the user picked. One `.md` file is the
   * SKILL.md. A folder must hold a SKILL.md; its other files are kept beside it, never run.
   * A SKILL.md over 50 KB, more than 20 other files, or more than 512 KB in all is refused.
   */
  "skills.import": {
    params: z.object({
      files: z
        .array(SkillFileSchema)
        .min(1)
        .max(SKILL_LIMITS.files + 1),
    }),
    result: SkillSchema,
  },
  /** Deletes a skill's folder and turns it off for every bot. */
  "skills.delete": { params: z.object({ id: SkillIdSchema }), result: OkSchema },
  /** Every workflow, by name. */
  "workflows.list": {
    params: NoParams,
    result: z.object({ workflows: z.array(WorkflowSchema) }),
  },
  /** Makes a workflow (no `id`) or replaces one's name, description, and steps. */
  "workflows.save": {
    params: z.object({
      id: IdSchema.optional(),
      name: WorkflowSchema.shape.name,
      description: WorkflowSchema.shape.description.optional(),
      steps: z.array(workflowStepDraft).min(1).max(WORKFLOW_LIMITS.steps),
    }),
    result: WorkflowSchema,
  },
  /** Deletes a workflow, its schedule, and its runs. A step that is running is stopped. */
  "workflows.delete": { params: ById, result: OkSchema },
  /** Starts a run now. Refused while another run of the same workflow is not finished. */
  "workflows.run": { params: ById, result: WorkflowRunSchema },
  /** Stops a workflow run, and the bot run of its current step. */
  "workflows.stop": { params: ById, result: WorkflowRunSchema },
  /** Workflow runs, newest first: of one workflow, or of all. */
  "workflows.runs": {
    params: z.object({
      workflowId: IdSchema.optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    result: z.object({ runs: z.array(WorkflowRunSchema) }),
  },
  /**
   * Answers a `workflow_review` card. `send_back` needs a note: the reviewed step runs again
   * with it.
   */
  "workflows.review": {
    params: z
      .object({
        itemId: IdSchema,
        response: WorkflowReviewResponseSchema,
        note: z.string().trim().min(1).max(WORKFLOW_LIMITS.note).optional(),
      })
      .refine((p) => p.response !== "send_back" || p.note !== undefined, {
        message: "Send back needs a note",
        path: ["note"],
      }),
    result: ItemSchema,
  },
  /**
   * Runs a workflow on a schedule, through a routine of its first step's bot, or stops that
   * (`schedule: null` deletes the routine).
   */
  "workflows.setSchedule": {
    params: z.object({
      id: IdSchema,
      schedule: RoutineScheduleSchema.nullable(),
      enabled: z.boolean().optional(),
      missedPolicy: MissedPolicySchema.optional(),
    }),
    result: WorkflowSchema,
  },

  // ---- a browser per bot (M2, T42) ----
  /** The bot's browser: whether it can be used, whether it is open, and the sites it may visit. */
  "screen.status": { params: ByBot, result: ScreenStatusSchema },
  /** Turns the bot's own switch on or off (off also closes its browser), or forgets a site. */
  "screen.update": {
    params: ByBot.extend({
      enabled: z.boolean().optional(),
      forgetSite: z.string().min(1).max(300).optional(),
    }),
    result: ScreenStatusSchema,
  },
  /**
   * Starts or stops the `screen.frame` live events for this bot while the Screen tab is
   * visible. A watch ends by itself when the connection closes.
   */
  "screen.watch": {
    params: ByBot.extend({ watching: z.boolean() }),
    result: OkSchema,
  },
  /** Take over (`user`) or Give back (`bot`). While the user has it, the bot's browser tools wait. */
  "screen.control": {
    params: ByBot.extend({ control: ScreenControllerSchema }),
    result: ScreenStatusSchema,
  },
  /** One click, scroll, key, or piece of text from the user. Refused unless the user has taken over. */
  "screen.input": {
    params: ByBot.extend({ input: ScreenInputSchema }),
    result: OkSchema,
  },
  /**
   * Opens the bot's browser in its own window on the Mac, on the same profile, so the user
   * can sign in to a site. The bot's tools wait until the user closes the window.
   */
  "screen.openWindow": { params: ByBot, result: ScreenStatusSchema },
  /** Closes the bot's browser. Its profile stays, so sign-ins are kept. */
  "screen.close": { params: ByBot, result: ScreenStatusSchema },

  // ---- pages the bot can share (M2, T50, granted by the lead) ----
  /** A page card and its saved versions, oldest first. */
  "pages.get": {
    params: z.object({ pageId: IdSchema }),
    result: z.object({ page: PageItemSchema, versions: z.array(PageVersionSchema) }),
  },
  /**
   * An address on the pages origin for one version of an HTML or PDF page, valid for an hour.
   * The newest version when `version` is left out. Refused for the other kinds.
   */
  "pages.frameUrl": {
    params: z.object({ pageId: IdSchema, version: z.number().int().min(1).optional() }),
    result: z.object({ url: z.string().url(), expiresAt: IsoTimeSchema }),
  },
  /**
   * Opens a page outside KivoBot: `browser` opens HTML and PDF from the pages origin and the
   * other kinds in their default app; `finder` shows the file in Finder (the saved version
   * when the file is gone). macOS only.
   */
  "pages.open": {
    params: z.object({
      pageId: IdSchema,
      version: z.number().int().min(1).optional(),
      target: z.enum(["browser", "finder"]),
    }),
    result: OkSchema,
  },

  // ---- web search (M2, T52) ----
  /** The chosen service, whether a key is saved, and this month's count. Never the key. */
  "webSearch.status": {
    params: NoParams,
    result: z.object({
      provider: z.enum(["tavily", "basic"]),
      keySaved: z.boolean(),
      usedThisMonth: z.number().int().min(0),
      monthlyLimit: z.number().int().min(1).nullable(),
    }),
  },
  /** Saves the key in the Keychain. null removes it. The key is never returned. */
  "webSearch.setKey": {
    params: z.object({ key: z.string().trim().min(1).max(200).nullable() }),
    result: OkSchema,
  },
  /** Runs one small search with the saved key. */
  "webSearch.test": {
    params: NoParams,
    result: z.object({ ok: z.boolean(), message: z.string() }),
  },

  // ---- updates for the agent programs (M2, T51) ----
  /** KivoBot and each installed program, with the newest versions last read. `jobId`: the update job now, or null. */
  "updates.list": { params: NoParams, result: UpdatesListSchema },
  /** Reads the newest versions again, then answers as `updates.list`. It never installs anything. */
  "updates.check": { params: NoParams, result: UpdatesListSchema },
  /**
   * Updates these rows one after another, in this order, only because the user clicked.
   * `waitingForBots`: bots with an active run on those programs; each update waits for them,
   * unless `stopRunning` stops them first.
   */
  "updates.start": {
    params: z.object({
      ids: z.array(IdSchema).min(1).max(64),
      stopRunning: z.boolean(),
    }),
    result: z.object({ jobId: IdSchema, waitingForBots: z.array(IdSchema) }),
  },
  /** Stops the running update and cancels the rest of the job. */
  "updates.cancel": { params: z.object({ jobId: IdSchema }), result: OkSchema },
} as const;

export type RpcMethod = keyof typeof rpcMethods;
export type RpcParams<M extends RpcMethod> = z.infer<(typeof rpcMethods)[M]["params"]>;
export type RpcResult<M extends RpcMethod> = z.infer<(typeof rpcMethods)[M]["result"]>;

/** Every method name, in the order of the table above. */
export const RPC_METHODS = Object.keys(rpcMethods) as RpcMethod[];

export function isRpcMethod(name: string): name is RpcMethod {
  return Object.hasOwn(rpcMethods, name);
}
