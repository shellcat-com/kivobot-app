// Avatar names, copied from master plan 6.1. They are defined here, not imported from
// @kivobot/contracts, so the UI package stands alone. The lead keeps the two in step.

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
export type AvatarShape = (typeof AVATAR_SHAPES)[number];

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
export type AvatarColor = (typeof AVATAR_COLORS)[number];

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
export type BotState = (typeof BOT_STATES)[number];

export const AVATAR_SIZES = [24, 32, 40, 64, 96] as const;
export type AvatarSize = (typeof AVATAR_SIZES)[number];

/** The state in words, used for the accessible name "{name}, {state}". */
export const BOT_STATE_WORDS: Record<BotState, string> = {
  idle: "idle",
  thinking: "thinking",
  working: "working",
  waiting_approval: "waiting for your approval",
  waiting_user: "waiting for you",
  blocked: "blocked",
  done: "done",
  error: "error",
  offline: "offline",
};

export const AVATAR_SHAPE_NAMES: Record<AvatarShape, string> = {
  crane: "Crane",
  fox: "Fox",
  boat: "Boat",
  kite: "Kite",
  fan: "Fan",
  leaf: "Leaf",
  shell: "Shell",
  whale: "Whale",
  swan: "Swan",
  peak: "Peak",
  gem: "Gem",
  star: "Star",
};

export const AVATAR_COLOR_NAMES: Record<AvatarColor, string> = {
  ember: "Ember",
  amber: "Amber",
  lime: "Lime",
  mint: "Mint",
  teal: "Teal",
  sky: "Sky",
  indigo: "Indigo",
  violet: "Violet",
  rose: "Rose",
  slate: "Slate",
};
