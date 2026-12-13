import type {
  Appearance,
  NewBotDefaults,
  NotificationPrefs,
  Settings,
  SpendingLimits,
} from "./entities";

// The starting values the master plan names, in one place, so the store, the daemon, and the UI agree.

/**
 * Master plan 8.3 and 8.7: dark scheme, the Kivo theme, contrast 1, the 760 px chat column,
 * the system font at 14 px for the interface and the prompt, and the system monospace font
 * at 13 px for code. "system" means the system font stack. The UI shows it as "System".
 */
export const DEFAULT_APPEARANCE: Appearance = {
  colorScheme: "dark",
  lightThemeId: "kivo",
  darkThemeId: "kivo",
  contrast: 1,
  chatWidth: "comfortable",
  interfaceFont: "system",
  interfaceSize: 14,
  promptFont: "system",
  promptSize: 14,
  codeFont: "system",
  codeSize: 13,
  wordWrap: true,
};

/** M2, T35: a finished run stays quiet; a bot that needs you and a failed run notify. */
export const DEFAULT_NOTIFICATIONS: NotificationPrefs = {
  finished: false,
  needsYou: true,
  failed: true,
};

/** M2, T35: Ask first, the best ready provider and its default model, helpers allowed. */
export const DEFAULT_NEW_BOT: NewBotDefaults = {
  mode: "ask",
  connectionId: null,
  model: null,
  helpers: true,
};

/** M2, T39: no spending limits until the user sets one. */
export const DEFAULT_SPENDING_LIMITS: SpendingLimits = { dailyUsd: null, providers: {} };

/** Chat column widths in px for each `chatWidth` (master plan 8.7). */
export const CHAT_WIDTH_PX = { compact: 640, comfortable: 760, wide: 920 } as const;

/**
 * The cap on bots working at once: the machine's memory in GB divided by 8, rounded down,
 * between 1 and 4 (master plan 4.5).
 */
export function defaultMaxConcurrentRuns(memoryGb: number): number {
  return Math.min(4, Math.max(1, Math.floor(memoryGb / 8)));
}

/** Settings for a new install. The caller supplies what depends on the machine. */
export function defaultSettings(machine: { timeZone: string; memoryGb: number }): Settings {
  return {
    userName: "",
    timeZone: machine.timeZone,
    appearance: { ...DEFAULT_APPEARANCE },
    providerCheckSeconds: 300,
    maxConcurrentRuns: defaultMaxConcurrentRuns(machine.memoryGb),
    keepAwake: true,
    idleEngineSeconds: 120,
    runTimeoutMinutes: 30,
    routineTimeoutMinutes: 15,
    defaultPermissionMode: "ask",
    onboardingDone: false,
    paused: false,
    backgroundCardMinutes: 30,
    animateAvatars: true,
    oauthClientFileUrl: null,
    maxHelpersPerBot: 3,
    fullAutoAllowed: false,
    notifications: { ...DEFAULT_NOTIFICATIONS },
    shortcuts: {},
    newBotDefaults: { ...DEFAULT_NEW_BOT },
    spendingLimits: { ...DEFAULT_SPENDING_LIMITS, providers: {} },
    screen: false,
    webSearch: { provider: "basic" },
    updates: { dailyCheck: true },
  };
}
