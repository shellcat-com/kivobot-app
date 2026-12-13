// One valid example of every entity, event, and frame.
// The contract tests parse them. Other packages may import them for their own tests and fixtures:
//   import { examples } from "@kivobot/contracts/examples";
// Nothing here is real data.

import { DEFAULT_APPEARANCE, defaultSettings } from "./defaults";
import type {
  AppInfo,
  Approval,
  AppToolInfo,
  Attachment,
  Bot,
  BotTemplate,
  Change,
  Checkpoint,
  CommunityTheme,
  Connection,
  CustomTheme,
  DataPath,
  DoctorReport,
  EngineCapabilities,
  FileChange,
  Group,
  HistoryDay,
  Item,
  MacAccess,
  ModelInfo,
  PageVersion,
  PermissionRule,
  Question,
  RegistryServer,
  Routine,
  RoutineRun,
  Run,
  RunHelper,
  RunSummary,
  ScreenStatus,
  SearchHit,
  Settings,
  ShareGrant,
  Skill,
  TeamExchange,
  UpdateRow,
  UsageHistory,
  UsageSummary,
  Workflow,
  WorkflowRun,
} from "./entities";
import type { AppEvent, LiveEvent } from "./events";
import type { ClientFrame, ServerFrame } from "./frames";

const t0 = "2026-11-23T09:00:00.000Z";
const t1 = "2026-11-23T09:00:05.000Z";
const t2 = "2026-11-23T09:01:30.000Z";

const ids = {
  bot: "01KB0T0000000000000000KIVO",
  otherBot: "01KB0T000000000000RESEARCH",
  run: "01KRVN00000000000000000001",
  helperRun: "01KRVN00000000000000000002",
  session: "01KSESS0000000000000000001",
  item: "01K1TEM0000000000000000001",
  approval: "01KAPPR0000000000000000001",
  question: "01KQVES0000000000000000001",
  rule: "01KRVLE0000000000000000001",
  routine: "01KR0VT0000000000000000001",
  routineRun: "01KR0VTRVN0000000000000001",
  grant: "01KGRANT000000000000000001",
  exchange: "01KEXCH0000000000000000001",
  terminal: "01KTERM0000000000000000001",
  attachment: "01KATTACH00000000000000001",
  group: "01KGROUP000000000000000001",
  connection: "claude",
  otherConnection: "codex",
  app: "notion",
  template: "developer",
  workflow: "01KWFLOW000000000000000001",
  workflowRun: "01KWFRUN000000000000000001",
  stepA: "01KWSTEP00000000000000000A",
  stepB: "01KWSTEP00000000000000000B",
  stepC: "01KWSTEP00000000000000000C",
  page: "01KPAGE0000000000000000001",
  updateJob: "01KUPDJOB00000000000000001",
} as const;

const capabilities: EngineCapabilities = {
  resume: true,
  approvals: true,
  questions: true,
  interrupt: true,
  modelList: "dynamic",
  effort: true,
  mcp: "http",
  images: false,
  usage: true,
  sandbox: true,
};

const bot: Bot = {
  id: ids.bot,
  name: "Kivo",
  slug: "kivo",
  avatar: { shape: "crane", color: "teal" },
  job: "Keeps the team moving",
  instructions: null,
  isPrimary: true,
  hidden: false,
  pinned: false,
  canAskTeam: true,
  templateId: null,
  snoozedUntil: null,
  paused: false,
  allowedAppIds: null,
  helpersAllowed: true,
  helperConnectionIds: null,
  connectionId: ids.connection,
  model: null,
  effort: null,
  permissionMode: "ask",
  workspacePath: "/Users/dev/KivoBot/kivo",
  loadProjectInstructions: false,
  status: { state: "idle", activity: null, preview: "Hello", unread: 0, needsYou: false },
  createdAt: t0,
  updatedAt: t1,
  lastActivityAt: t1,
};

const connection: Connection = {
  id: ids.connection,
  kind: "claude",
  preset: null,
  label: "Claude Code",
  enabled: true,
  displayName: null,
  binaryPathOverride: null,
  binaryPath: "/opt/homebrew/bin/claude",
  version: "2.1.328",
  state: "connected",
  signInMethod: "plan",
  planLabel: "Max",
  billing: "plan",
  capabilities,
  lastCheckedAt: t0,
  error: null,
};

const modelInfo: ModelInfo = {
  id: "claude-opus-5-5",
  label: "Claude Opus 5.5",
  efforts: ["low", "medium", "high"],
  defaultEffort: "medium",
  isDefault: true,
  tags: ["plan"],
  note: null,
  favorite: true,
  hidden: false,
};

const run: Run = {
  id: ids.run,
  botId: ids.bot,
  sessionId: ids.session,
  trigger: "user",
  triggerRef: null,
  status: "completed",
  model: "claude-opus-5-5",
  effort: "medium",
  permissionMode: "ask",
  error: null,
  usage: { inputTokens: 1200, outputTokens: 340 },
  queuedAt: t0,
  startedAt: t1,
  endedAt: t2,
  parentRunId: null,
  helper: null,
};

const runHelper: RunHelper = {
  connectionId: ids.otherConnection,
  model: "gpt-6.2-sol",
  effort: "high",
  role: "review",
  title: "Check the parser",
  mayChangeFiles: false,
  delivered: false,
};

const helperRun: Run = {
  ...run,
  id: ids.helperRun,
  sessionId: null,
  trigger: "helper",
  status: "running",
  model: "gpt-6.2-sol",
  effort: "high",
  permissionMode: "read_only",
  usage: null,
  endedAt: null,
  parentRunId: ids.run,
  helper: runHelper,
};

const itemBase = {
  botId: ids.bot,
  runId: ids.run,
  sessionId: ids.session,
  createdAt: t1,
  updatedAt: t1,
  fromHelper: false,
} as const;

const attachment: Attachment = {
  id: ids.attachment,
  name: "screen.png",
  kind: "image",
  mime: "image/png",
  bytes: 48_213,
  path: `attachments/${ids.bot}/${ids.attachment}.png`,
};

const fileAttachment: Attachment = {
  id: "01KATTACH00000000000000002",
  name: "notes.pdf",
  kind: "file",
  mime: "application/pdf",
  bytes: 120_400,
  path: `attachments/${ids.bot}/01KATTACH00000000000000002.pdf`,
};

const items = {
  user_message: {
    ...itemBase,
    id: `${ids.item}A`,
    kind: "user_message",
    text: "Hi",
    queued: false,
  },
  bot_message: {
    ...itemBase,
    id: `${ids.item}B`,
    kind: "bot_message",
    text: "Hello",
    streaming: false,
  },
  reasoning: {
    ...itemBase,
    id: `${ids.item}C`,
    kind: "reasoning",
    text: "Thinking about it",
    streaming: false,
  },
  tool_call: {
    ...itemBase,
    id: `${ids.item}D`,
    kind: "tool_call",
    toolKind: "shell",
    title: "Run bun test",
    input: { command: "bun test" },
    status: "completed",
    output: "12 pass",
    diff: null,
  },
  plan: {
    ...itemBase,
    id: `${ids.item}E`,
    kind: "plan",
    steps: [
      { text: "Read the code", status: "done" },
      { text: "Write the test", status: "active" },
    ],
  },
  approval: { ...itemBase, id: `${ids.item}F`, kind: "approval", approvalId: ids.approval },
  question: { ...itemBase, id: `${ids.item}G`, kind: "question", questionId: ids.question },
  helper: {
    ...itemBase,
    id: `${ids.item}H`,
    kind: "helper",
    helperRunId: ids.helperRun,
    title: "Check the parser",
    providerLabel: "Codex",
    model: "gpt-6.2-sol",
    role: "review",
    status: "running",
    resultPreview: null,
    aboutItemId: null,
  },
  note: {
    ...itemBase,
    id: `${ids.item}J`,
    runId: null,
    kind: "note",
    note: "session_started",
    text: "New session",
    ref: null,
  },
  limit_reached: {
    ...itemBase,
    id: `${ids.item}K`,
    runId: `${ids.run}L`,
    kind: "limit_reached",
    connectionId: "opencode",
    providerLabel: "OpenCode",
    scope: "provider_day",
    limitUsd: 5,
    spentUsd: 5.12,
    status: "pending",
  },
  workflow_review: {
    ...itemBase,
    id: `${ids.item}L`,
    runId: null,
    kind: "workflow_review",
    workflowId: ids.workflow,
    workflowRunId: ids.workflowRun,
    workflowName: "Weekly report",
    stepIndex: 2,
    stepNumber: 2,
    instruction: "Check the numbers before it goes out.",
    output: "Sales rose 4 % this week.",
    status: "pending",
    note: null,
  },
  page: {
    ...itemBase,
    id: `${ids.item}M`,
    kind: "page",
    pageId: ids.page,
    title: "Launch plan",
    summary: "The steps, the dates, and who does what.",
    pageKind: "markdown",
    fileName: "plan.md",
    path: "notes/plan.md",
    version: 2,
    bytes: 2048,
    status: "updated",
  },
  progress: {
    ...itemBase,
    id: `${ids.item}N`,
    kind: "progress",
    text: "Reading the sales file",
    step: 2,
    total: 4,
    state: "active",
  },
} satisfies { [K in Item["kind"]]: Extract<Item, { kind: K }> };

const approval: Approval = {
  id: ids.approval,
  botId: ids.bot,
  runId: ids.run,
  itemId: `${ids.item}F`,
  toolKind: "shell",
  title: "Run a command",
  detail: "bun test",
  warning: null,
  status: "pending",
  canAlwaysAllow: true,
  expiresAt: null,
  decidedAt: null,
  helperLabel: null,
  origin: "engine",
};

const question: Question = {
  id: ids.question,
  botId: ids.bot,
  runId: ids.run,
  itemId: `${ids.item}G`,
  questions: [{ id: "q1", text: "Which folder?", options: ["src", "docs"], multi: false }],
  status: "pending",
  answers: null,
  helperLabel: null,
  answeredBy: null,
};

const rule: PermissionRule = {
  id: ids.rule,
  botId: ids.bot,
  effect: "allow",
  toolKind: "shell",
  prefix: "bun test",
  createdAt: t0,
};

const routine: Routine = {
  id: ids.routine,
  botId: ids.bot,
  name: "Morning brief",
  instruction: "Sum up what the team did yesterday.",
  schedule: { kind: "cron", expr: "0 9 * * 1-5", tz: "America/Chicago" },
  scheduleText: "Every weekday at 9:00 AM",
  enabled: true,
  missedPolicy: "skip",
  nextRunAt: t2,
  lastRunAt: null,
  lastRunStatus: null,
};

const settings: Settings = {
  ...defaultSettings({ timeZone: "America/Chicago", memoryGb: 16 }),
  userName: "Dev",
  onboardingDone: true,
};

const template: BotTemplate = {
  id: ids.template,
  name: "Developer",
  category: "code",
  avatar: { shape: "fox", color: "indigo" },
  summary: "Writes and changes code in a project folder.",
  description: "Writes and changes code, runs the tests, and explains what changed.",
  examples: ["Add a test for the parser", "Fix the failing build", "Explain this file"],
  job: "Write and change code in the project folder.",
  instructions: "Run the tests before you say a change works.",
  starterMemory: "# Job\n",
  routines: [{ name: "Check the build", instruction: "Run the tests.", cron: "0 9 * * 1-5" }],
  firstMessage: "Which folder should I work in?",
  modelNote: "Works best on a strong coding model.",
  skills: ["small-steps"],
};

const skill: Skill = {
  id: "small-steps",
  name: "Small steps",
  description: "Make a change in small steps and test each one.",
  source: "starter",
  files: ["checklist.md"],
  bytes: 812,
  updatedAt: t0,
};

const workflow: Workflow = {
  id: ids.workflow,
  name: "Weekly report",
  description: "Draft the report, check it, then send it.",
  steps: [
    {
      id: ids.stepA,
      kind: "bot",
      botId: ids.otherBot,
      instruction: "Collect this week's numbers.",
    },
    { id: ids.stepB, kind: "bot", botId: ids.bot, instruction: "Write the report." },
    { id: ids.stepC, kind: "review", instruction: "Check the numbers." },
  ],
  routineId: null,
  createdAt: t0,
  updatedAt: t0,
  lastRunAt: t1,
};

const workflowRun: WorkflowRun = {
  id: ids.workflowRun,
  workflowId: ids.workflow,
  workflowName: "Weekly report",
  trigger: "user",
  status: "waiting_review",
  current: 2,
  steps: [
    {
      stepId: ids.stepA,
      kind: "bot",
      botId: ids.otherBot,
      status: "done",
      runIds: [ids.run],
      output: "Sales: 104.",
      note: null,
      reviewItemId: null,
      startedAt: t0,
      endedAt: t1,
      error: null,
    },
    {
      stepId: ids.stepB,
      kind: "bot",
      botId: ids.bot,
      status: "done",
      runIds: [`${ids.run}B`],
      output: "Sales rose 4 % this week.",
      note: null,
      reviewItemId: null,
      startedAt: t1,
      endedAt: t2,
      error: null,
    },
    {
      stepId: ids.stepC,
      kind: "review",
      botId: ids.bot,
      status: "waiting_review",
      runIds: [],
      output: null,
      note: null,
      reviewItemId: `${ids.item}L`,
      startedAt: t2,
      endedAt: null,
      error: null,
    },
  ],
  startedAt: t0,
  endedAt: null,
  error: null,
};

const runSummary: RunSummary = {
  run,
  botId: ids.bot,
  title: "Add a test for the parser",
  column: "done",
};

const app: AppInfo = {
  id: ids.app,
  name: "Notion",
  kind: "online",
  category: "Work",
  summary: "Search, read, and create pages.",
  availability: "available",
  state: "connected",
  host: "mcp.notion.com",
  error: null,
  connectedAt: t0,
  reason: null,
  clientId: null,
  needsClient: false,
};

const registryServer: RegistryServer = {
  name: "com.example/notes-mcp",
  title: "Example Notes",
  publisher: "example.com",
  description: "Search and edit notes.",
  version: "1.2.0",
  websiteUrl: "https://example.com/notes",
  logoId: "reg-0a1b2c3d4e5f",
  remote: {
    url: "https://mcp.example.com/mcp",
    transport: "streamable-http",
    needsToken: false,
    problem: null,
  },
  packages: [
    {
      registryType: "npm",
      identifier: "@example/notes-mcp",
      version: "1.2.0",
      command: "npx -y @example/notes-mcp@1.2.0",
      envNames: ["NOTES_DIR"],
    },
  ],
  addedAppId: null,
};

const macAccess: MacAccess = { path: "eventkit", fallback: null, denied: false };

/** Calendar on this Mac, reached through the EventKit helper (M2, T44). */
const macApp: AppInfo = {
  id: "calendar",
  name: "Calendar",
  kind: "mac",
  category: "Productivity",
  summary: "See your day and add events.",
  availability: "available",
  state: "connected",
  host: null,
  error: null,
  connectedAt: t0,
  reason: null,
  access: macAccess,
  clientId: null,
  needsClient: false,
};

const appTool: AppToolInfo = {
  appId: ids.app,
  name: "search",
  title: "Search pages",
  description: "Find pages by words in the title or the text.",
  effect: "read",
  level: "always_allow",
  alwaysAsk: false,
};

const shareGrant: ShareGrant = {
  id: ids.grant,
  readerBotId: ids.bot,
  sourceBotId: ids.otherBot,
  reason: "mention",
  expiresAt: t2,
};

const teamExchange: TeamExchange = {
  id: ids.exchange,
  fromBotId: ids.bot,
  toBotId: ids.otherBot,
  text: "What did you find about the pricing page?",
  reply: "Three sources, all from this month.",
  status: "answered",
  repliedLate: false,
  askedAt: t0,
  answeredAt: t1,
};

const routineRun: RoutineRun = {
  id: ids.routineRun,
  routineId: ids.routine,
  runId: null,
  status: "skipped",
  firedAt: t0,
  endedAt: null,
  note: "The bot was paused",
};

const doctor: DoctorReport = {
  app: { version: "0.1.0", protocol: 1 },
  runtime: { bun: "1.3.14", os: "macOS 27.0", arch: "arm64" },
  paths: {
    dataDir: "/Users/dev/Library/Application Support/KivoBot",
    database: "/Users/dev/Library/Application Support/KivoBot/kivobot.db",
    logs: "/Users/dev/Library/Application Support/KivoBot/logs",
  },
  database: { ok: true, sizeBytes: 409600 },
  memory: { totalMb: 16384, freeMb: 7200, pressureLevel: 1 },
  connections: [
    {
      id: ids.connection,
      label: "Claude Code",
      kind: "claude",
      state: "connected",
      version: "2.1.328",
      binaryPath: "/opt/homebrew/bin/claude",
    },
  ],
  processes: [
    { pid: 4242, botId: ids.bot, connectionId: ids.connection, startedAt: t1, memoryMb: 310 },
  ],
  queue: { active: 1, queued: 0, maxConcurrent: 2, paused: false },
  nextRoutines: [{ routineId: ids.routine, botId: ids.bot, name: "Morning brief", nextRunAt: t2 }],
};

const customTheme: CustomTheme = {
  id: "01JTHEME0000000000000000AA",
  name: "Harbour",
  scheme: "dark",
  colors: {
    bg: "#10161d",
    "surface-1": "#151d26",
    "surface-2": "#1b2530",
    "surface-3": "#24303d",
    border: "#2d3a49",
    text: "#e9eef4",
    "text-muted": "#a3b2c2",
    "text-faint": "#8d9db0",
    accent: "#6cc3e8",
    success: "#4cc38a",
    warning: "#f0b44c",
    danger: "#f0736a",
  },
  css: "",
  source: { kind: "created" },
  createdAt: t0,
  updatedAt: t1,
};

const communityTheme: CommunityTheme = {
  extensionId: "arcticicestudio.nord-visual-studio-code",
  version: "0.19.0",
  name: "Nord",
  publisher: "arcticicestudio",
  description: "An arctic, north-bluish clean and elegant theme.",
  downloads: 73138,
  colors: ["#2e3440", "#3b4252", "#d8dee9", "#88c0d0"],
};

/** A group chat (M2, T41). */
const group: Group = {
  id: ids.group,
  name: "Launch team",
  memberIds: [ids.bot, ids.otherBot],
  leadId: ids.bot,
  snoozedUntil: null,
  paused: false,
  status: { preview: "Kivo: The draft is ready.", unread: 1, needsYou: false, activeBotIds: [] },
  formerMembers: [],
  createdAt: t0,
  updatedAt: t1,
  lastActivityAt: t1,
};

const appEvents = {
  "bot.updated": { type: "bot.updated", bot },
  "bot.deleted": { type: "bot.deleted", botId: ids.bot },
  "item.added": { type: "item.added", item: items.user_message },
  "item.updated": { type: "item.updated", item: items.tool_call },
  "run.updated": { type: "run.updated", run },
  "approval.updated": { type: "approval.updated", approval },
  "question.updated": { type: "question.updated", question },
  "routine.updated": { type: "routine.updated", routine },
  "routine.deleted": { type: "routine.deleted", routineId: ids.routine },
  "connection.updated": { type: "connection.updated", connection },
  "connection.removed": { type: "connection.removed", connectionId: connection.id },
  "app.removed": { type: "app.removed", appId: "custom-my-server" },
  "app.updated": { type: "app.updated", app },
  "share.updated": { type: "share.updated", grant: shareGrant, ended: false },
  "memory.updated": { type: "memory.updated", scope: "bot", botId: ids.bot },
  "settings.updated": { type: "settings.updated", settings },
  "theme.changed": { type: "theme.changed", id: customTheme.id, theme: customTheme },
  notice: { type: "notice", level: "info", text: "Saved" },
  "chat.cleared": { type: "chat.cleared", botId: ids.bot, upTo: t1, phase: "hidden" },
  "group.updated": { type: "group.updated", group },
  "group.deleted": { type: "group.deleted", groupId: ids.group },
} satisfies { [K in AppEvent["type"]]: Extract<AppEvent, { type: K }> };

const usageSummary: UsageSummary = {
  day: "2026-11-23",
  connections: [
    {
      connectionId: ids.otherConnection,
      limits: {
        state: "ok",
        resetsAt: null,
        windows: [
          { windowMinutes: 300, usedPercent: 42, resetsAt: "2026-11-23T13:00:00.000Z" },
          { windowMinutes: 10080, usedPercent: 18, resetsAt: "2026-11-27T09:00:00.000Z" },
        ],
        updatedAt: t1,
      },
      today: { runs: 3, inputTokens: 51_200, outputTokens: 4_100, costUsd: null, costRuns: 0 },
    },
    {
      connectionId: ids.connection,
      limits: {
        state: "close",
        resetsAt: "2026-11-23T14:00:00.000Z",
        windows: [],
        updatedAt: t2,
      },
      today: { runs: 2, inputTokens: 20_000, outputTokens: 1_800, costUsd: 0.12, costRuns: 2 },
    },
  ],
  today: { runs: 5, inputTokens: 71_200, outputTokens: 5_900, costUsd: 0.12, costRuns: 2 },
};

const usageHistory: UsageHistory = {
  from: "2026-11-22",
  to: "2026-11-23",
  days: [
    {
      day: "2026-11-22",
      totals: { runs: 0, inputTokens: 0, outputTokens: 0, costUsd: null, costRuns: 0 },
    },
    { day: "2026-11-23", totals: usageSummary.today },
  ],
  bots: [{ botId: ids.bot, totals: usageSummary.today }],
  connections: [
    {
      connectionId: ids.otherConnection,
      totals: usageSummary.connections[0]?.today ?? usageSummary.today,
    },
    {
      connectionId: ids.connection,
      totals: usageSummary.connections[1]?.today ?? usageSummary.today,
    },
  ],
  total: usageSummary.today,
};

const dataPaths: DataPath[] = [
  { kind: "data", path: "~/Library/Application Support/KivoBot", bytes: 4_210_688 },
  { kind: "database", path: "~/Library/Application Support/KivoBot/kivobot.db", bytes: 1_048_576 },
  { kind: "workspaces", path: "~/KivoBot", bytes: null },
  { kind: "logs", path: "~/Library/Application Support/KivoBot/logs", bytes: 20_480 },
  { kind: "appIcons", path: "~/Library/Application Support/KivoBot/app-icons", bytes: 0 },
];

const searchHit: SearchHit = {
  itemId: `${ids.item}B`,
  botId: ids.bot,
  runId: ids.run,
  kind: "bot_message",
  createdAt: t1,
  excerpt: "…the tests pass after the fix…",
  marks: [[5, 10]],
};

const historyDays: HistoryDay[] = [
  { day: "2026-11-23", count: 4, firstItemId: `${ids.item}A`, firstAt: t0 },
  { day: "2026-11-22", count: 1, firstItemId: ids.item, firstAt: "2026-11-22T18:30:00.000Z" },
];

const pageVersions: PageVersion[] = [
  { version: 1, createdAt: t0, bytes: 1900, sha256: "a".repeat(64) },
  { version: 2, createdAt: t2, bytes: 2048, sha256: "b".repeat(64) },
];

const checkpoint: Checkpoint = {
  id: "01KCHECK000000000000000001",
  botId: ids.bot,
  runId: ids.run,
  kind: "before_run",
  createdAt: t0,
  workspacePath: "~/KivoBot/kivo",
  changedFiles: 3,
  skipped: null,
  restoredAt: null,
};

const fileChanges: FileChange[] = [
  { path: "src/app.ts", change: "revert", stale: false, refused: null },
  { path: "notes/plan.md", change: "remove", stale: true, refused: null },
  {
    path: "README.md",
    change: "restore",
    stale: false,
    refused: "A folder on the way is now a link, so this file is left alone.",
  },
];

const change: Change = {
  id: "01KCHANGE00000000000000001",
  kind: "bot_settings",
  botId: ids.bot,
  title: "Changed Kivo's instructions",
  createdAt: t0,
  noticeUntil: "2026-11-23T09:00:10.000Z",
  canUndo: true,
  blocked: null,
  undoneAt: null,
};

const screenStatus: ScreenStatus = {
  botId: ids.bot,
  available: true,
  botEnabled: true,
  enabled: true,
  state: "open",
  control: "bot",
  url: "https://example.com/",
  title: "Example Domain",
  sites: ["example.com"],
  openCount: 1,
  maxOpen: 2,
};

const updateRow: UpdateRow = {
  id: "opencode",
  label: "OpenCode",
  currentVersion: "1.19.5",
  latestVersion: "1.20.0",
  method: "npm",
  methodLabel: "Installed with npm",
  command: "npm install -g opencode-ai@latest",
  status: "available",
  message: null,
  canUpdate: true,
};

const liveEvents = {
  "item.delta": { type: "item.delta", itemId: `${ids.item}B`, append: "Hel" },
  "tool.output": { type: "tool.output", itemId: `${ids.item}D`, append: "12 pass\n" },
  "bot.activity": {
    type: "bot.activity",
    botId: ids.bot,
    state: "working",
    activity: "Running tests",
  },
  "terminal.data": { type: "terminal.data", terminalId: ids.terminal, data: "$ " },
  "terminal.exit": { type: "terminal.exit", terminalId: ids.terminal, code: 0 },
  "usage.updated": { type: "usage.updated", summary: usageSummary },
  "change.recorded": { type: "change.recorded", change },
  "skills.changed": { type: "skills.changed" },
  "workflow.updated": { type: "workflow.updated", workflowId: ids.workflow, workflow },
  "workflow.run": { type: "workflow.run", run: workflowRun },
  "screen.updated": { type: "screen.updated", status: screenStatus },
  "screen.frame": {
    type: "screen.frame",
    botId: ids.bot,
    data: "/9j/4AAQ",
    width: 1280,
    height: 800,
  },
  "updates.output": {
    type: "updates.output",
    jobId: ids.updateJob,
    rowId: "opencode",
    line: "changed 1 package in 2s",
  },
  "updates.changed": {
    type: "updates.changed",
    rows: [{ ...updateRow, status: "running" }],
    jobId: ids.updateJob,
  },
} satisfies { [K in LiveEvent["type"]]: Extract<LiveEvent, { type: K }> };

const clientFrame: ClientFrame = { t: "req", id: 1, m: "app.snapshot", p: {} };

const serverFrames = {
  hello: { t: "hello", protocol: 1, lastSeq: 41 },
  resOk: { t: "res", id: 1, ok: true, r: { ok: true } },
  resError: { t: "res", id: 2, ok: false, e: { code: "not_found", message: "No such bot" } },
  evt: { t: "evt", seq: 42, e: appEvents["run.updated"] },
  live: { t: "live", e: liveEvents["item.delta"] },
} satisfies Record<string, ServerFrame>;

export const examples = {
  ids,
  times: { t0, t1, t2 },
  appearance: DEFAULT_APPEARANCE,
  capabilities,
  bot,
  connection,
  modelInfo,
  run,
  runHelper,
  helperRun,
  items,
  approval,
  question,
  rule,
  routine,
  settings,
  template,
  runSummary,
  app,
  macApp,
  macAccess,
  appTool,
  registryServer,
  shareGrant,
  teamExchange,
  routineRun,
  doctor,
  customTheme,
  communityTheme,
  usageSummary,
  usageHistory,
  dataPaths,
  searchHit,
  historyDays,
  checkpoint,
  fileChanges,
  pageVersions,
  change,
  skill,
  workflow,
  workflowRun,
  screenStatus,
  updateRow,
  attachment,
  fileAttachment,
  group,
  appEvents,
  liveEvents,
  clientFrame,
  serverFrames,
} as const;
