// Size and range limits that the schemas enforce. The UI reads them to draw steppers and counters.

/** Longest text, in characters, or largest count, that a request may carry. */
export const LIMITS = {
  botName: 40,
  job: 500,
  instructions: 8_000,
  messageText: 100_000,
  note: 2_000,
  routineName: 80,
  routineInstruction: 4_000,
  /** The memory files. Master plan 4.8 caps what goes into the prompt at 8,000. A write may be larger. */
  memoryContent: 32_768,
  questionsPerCard: 4,
  mentionsPerMessage: 10,
  historyPage: 200,
  runsPage: 500,
  appName: 60,
  command: 2_000,
  token: 4_000,
  /** Apps depth (M2, T45): a registry search, a registry server's name, a pasted client id. */
  registryQuery: 100,
  registryName: 200,
  registryPage: 30,
  clientId: 500,
} as const;

/** Launch arguments and environment variables per provider (M2, T40). */
export const PROVIDER_LAUNCH_LIMITS = {
  /** Arguments per provider, and characters per argument. */
  args: 32,
  arg: 500,
  /**
   * Variables per provider, and characters per value. A value is printable ASCII, so this is
   * also its size in bytes; `security -i` takes at most about 4,000 bytes per command line.
   */
  envVars: 32,
  envValue: 3_500,
  /** A path: a custom agent's program or working folder. */
  path: 1_024,
} as const;

/** Allowed ranges for the numbers in Settings. Master plan 4.5, 4.6, 4.20, and 8.7. */
export const SETTINGS_LIMITS = {
  maxConcurrentRuns: { min: 1, max: 6 },
  maxHelpersPerBot: { min: 1, max: 6 },
  /** 0 turns the background check off. */
  providerCheckSeconds: { min: 0, max: 86_400 },
  idleEngineSeconds: { min: 30, max: 3_600 },
  runTimeoutMinutes: { min: 1, max: 720 },
  routineTimeoutMinutes: { min: 1, max: 720 },
  /** 0 means a background card waits without limit. */
  backgroundCardMinutes: { min: 0, max: 10_080 },
} as const;

/** Custom themes (T27). `css` is in characters; the UI calls it 20 KB. */
export const THEME_LIMITS = {
  name: 60,
  css: 20_480,
  /** Results one community search returns. */
  searchResults: 24,
  query: 100,
} as const;

/** Allowed ranges for the numbers in Appearance. Sizes are in px. Master plan 6.1 and 8.3. */
export const APPEARANCE_LIMITS = {
  contrast: { min: 0.8, max: 1.5 },
  interfaceSize: { min: 13, max: 18 },
  promptSize: { min: 12, max: 20 },
  codeSize: { min: 12, max: 20 },
} as const;

/** Attachments (M2, T37). */
export const ATTACHMENT_LIMITS = {
  /** Largest file the upload route takes: 20 MB. */
  fileBytes: 20 * 1024 * 1024,
  /** Most attachments one message may carry. */
  perMessage: 10,
  /** Longest file name kept, in characters. */
  name: 200,
} as const;

/** Undo and spending limits (M2, T39). */
export const UNDO_LIMITS = {
  /** A workspace larger than this gets no checkpoint: 2 GB. */
  checkpointBytes: 2 * 1024 * 1024 * 1024,
  /** A workspace with more files than this gets no checkpoint. */
  checkpointFiles: 50_000,
  /** Checkpoints kept per bot. Older ones are deleted. */
  checkpointsPerBot: 50,
  /** Files a preview lists. The count is always whole. */
  previewFiles: 500,
  /** How long the Undo notice of a KivoBot action stays: 10 seconds. */
  undoNoticeMs: 10_000,
  /** How long Recent changes keeps an action: 7 days. */
  changesDays: 7,
  /** The highest spending limit, in US dollars. */
  spendingUsd: 100_000,
} as const;

/** Group chats (M2, T41). */
export const GROUP_LIMITS = {
  /** Longest group name, in characters. */
  name: 40,
  /** Fewest and most bots in a group. */
  minMembers: 2,
  maxMembers: 8,
  /** The group messages a member gets before its turn, in characters. Oldest go first. */
  contextChars: 8_000,
} as const;

/** Skills and workflows (M2, T43). */
export const SKILL_LIMITS = {
  /** Longest skill id: a folder name of lowercase letters, digits, and dashes. */
  id: 60,
  name: 60,
  /** The one-line description bots see. */
  description: 200,
  /** A SKILL.md larger than this is refused: 50 KB. */
  fileBytes: 50 * 1024,
  /** Optional files beside SKILL.md. */
  files: 20,
  /** Everything in a skill's folder together: 512 KB. */
  folderBytes: 512 * 1024,
  /** Skills one bot may have on. */
  perBot: 30,
  /** Skills in the library. */
  library: 200,
} as const;

export const WORKFLOW_LIMITS = {
  name: 60,
  description: 300,
  /** Steps in one workflow. */
  steps: 12,
  /** One step's instruction. */
  instruction: 4_000,
  /** A step's output passed to the next step, in characters. */
  stepOutput: 6_000,
  /** The note of a Send back. */
  note: 2_000,
  /** Workflows in the library. */
  workflows: 100,
  /** Runs kept per workflow. Older ones are deleted. */
  runsKept: 20,
} as const;

/** A browser per bot (M2, T42). */
export const SCREEN_LIMITS = {
  /** Bot browsers open at once on this Mac. */
  maxOpen: 2,
  /** A browser with no tool call and no user input for this long is closed. */
  idleMs: 10 * 60_000,
  /** The longest accessibility snapshot `browser_snapshot` returns, in characters. */
  snapshotChars: 12_000,
  /** Frames a second the Screen tab gets while it is visible. */
  framesPerSecond: 5,
  /** The longest text one `browser_type` or `screen.input` may send. */
  textChars: 2_000,
  /** The page size, in CSS pixels. */
  viewport: { width: 1280, height: 800 },
} as const;

/** Pages the bot can share (M2, T50). */
export const PAGE_LIMITS = {
  /** Longest page title, in characters. */
  title: 80,
  /** Longest summary under the title, in characters. */
  summary: 200,
  /** Largest Markdown, HTML, or CSV file: 5 MB. */
  textBytes: 5 * 1024 * 1024,
  /** Largest PDF or image: 20 MB. */
  binaryBytes: 20 * 1024 * 1024,
  /** Versions kept per page. The oldest go first, never the newest. */
  versionsPerPage: 20,
  /** Pages one bot may share. */
  pagesPerBot: 200,
  /** Every version of every page of one bot together: 200 MB. */
  botBytes: 200 * 1024 * 1024,
  /** A Markdown page larger than this is not drawn in the reader: 1 MB. */
  readerMarkdownBytes: 1024 * 1024,
  /** Rows a CSV page shows in the reader. */
  csvRows: 1000,
  /** Columns a CSV page shows in the reader. */
  csvColumns: 50,
  /** Files one HTML page may load from its folder, the page included. */
  htmlFolderFiles: 50,
} as const;
