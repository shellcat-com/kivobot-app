import type { Bot } from "@kivobot/contracts";
import { t } from "../../copy/en";
import { whenText } from "../menus/format";

// The roster's order (master plan 8.1): the primary bot as the hero, then bots with a card
// waiting under Needs you, then pinned bots, then the rest by last activity. Hidden bots
// sit in their own group. Snoozed bots leave the sections when the Snoozed group (T24) is
// there to hold them.

export interface RosterSections {
  primary: Bot | null;
  needsYou: Bot[];
  pinned: Bot[];
  rest: Bot[];
  hidden: Bot[];
  snoozed: Bot[];
}

const lastActive = (bot: Bot) => bot.lastActivityAt ?? bot.createdAt;
const byActivity = (a: Bot, b: Bot) =>
  lastActive(b).localeCompare(lastActive(a)) || a.createdAt.localeCompare(b.createdAt);

export function isSnoozed(bot: Bot, now = Date.now()): boolean {
  return bot.snoozedUntil !== null && new Date(bot.snoozedUntil).getTime() > now;
}

export function matchesQuery(bot: Bot, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return bot.name.toLowerCase().includes(q) || (bot.job ?? "").toLowerCase().includes(q);
}

export function rosterSections(
  bots: Bot[],
  options: { query?: string; snoozedGroup?: boolean; now?: number } = {},
): RosterSections {
  const now = options.now ?? Date.now();
  const query = options.query ?? "";
  const out: RosterSections = {
    primary: null,
    needsYou: [],
    pinned: [],
    rest: [],
    hidden: [],
    snoozed: [],
  };
  for (const bot of [...bots].sort(byActivity)) {
    if (!matchesQuery(bot, query)) continue;
    if (bot.hidden) out.hidden.push(bot);
    else if (bot.isPrimary && out.primary === null) out.primary = bot;
    else if (options.snoozedGroup && isSnoozed(bot, now) && !bot.status.needsYou)
      out.snoozed.push(bot);
    else if (bot.status.needsYou) out.needsYou.push(bot);
    else if (bot.pinned) out.pinned.push(bot);
    else out.rest.push(bot);
  }
  return out;
}

const SECTION_KEYS = ["needsYou", "pinned", "rest", "hidden", "snoozed"] as const;

/** A change the user made: it moves the bot at once, even while the order is held. */
function movedByUser(before: Bot, now: Bot): boolean {
  return (
    before.pinned !== now.pinned ||
    before.hidden !== now.hidden ||
    before.isPrimary !== now.isPrimary ||
    before.snoozedUntil !== now.snoozedUntil
  );
}

/**
 * The roster while the pointer or focus is on it (DESIGN.md: a list never moves an item under
 * the pointer or focus). Each bot keeps the section and place it had in `held`, with its live
 * data, so its state and line still update. A bot the user pinned, hid, snoozed, or woke
 * moves at once, a new bot joins the end of its section, and a deleted bot leaves. The live
 * order returns when the pointer and focus leave.
 */
export function holdSections(held: RosterSections, live: RosterSections): RosterSections {
  const liveById = new Map<string, Bot>();
  for (const key of SECTION_KEYS) for (const bot of live[key]) liveById.set(bot.id, bot);
  if (live.primary) liveById.set(live.primary.id, live.primary);
  const out: RosterSections = {
    primary: live.primary,
    needsYou: [],
    pinned: [],
    rest: [],
    hidden: [],
    snoozed: [],
  };
  const placed = new Set<string>(live.primary ? [live.primary.id] : []);
  for (const key of SECTION_KEYS) {
    for (const before of held[key]) {
      const now = liveById.get(before.id);
      if (!now || placed.has(now.id) || movedByUser(before, now)) continue;
      out[key].push(now);
      placed.add(now.id);
    }
  }
  for (const key of SECTION_KEYS) {
    for (const bot of live[key]) if (!placed.has(bot.id)) out[key].push(bot);
  }
  return out;
}

/** The order mod+1 to mod+9 follow: what the roster shows, top to bottom, without hidden bots. */
export function shortcutOrder(sections: RosterSections): Bot[] {
  return [
    ...(sections.primary ? [sections.primary] : []),
    ...sections.needsYou,
    ...sections.pinned,
    ...sections.rest,
  ];
}

/** The state in words, for a row's accessible name and the header. */
export function stateWords(bot: Bot): string {
  return t(`shell.state.${bot.status.state}`);
}

/** "Scout, working, 2 unread" and "Scout, idle, paused, snoozed" (master plan 10). */
export function rowLabel(bot: Bot, now = Date.now()): string {
  const parts = [bot.name, stateWords(bot).toLowerCase()];
  if (bot.status.activity && bot.status.state === "working") parts[1] += `: ${bot.status.activity}`;
  if (bot.paused) parts.push(t("shell.pausedWord"));
  if (isSnoozed(bot, now)) parts.push(t("shell.snoozedWord"));
  if (bot.status.unread > 0) parts.push(t("shell.unreadCount", { n: bot.status.unread }));
  if (bot.isPrimary) parts.push(t("shell.primaryBot"));
  return parts.join(", ");
}

/** The states that put a status in a row instead of the last message. */
const STATUS_STATES: readonly Bot["status"]["state"][] = [
  "thinking",
  "working",
  "waiting_approval",
  "waiting_user",
  "blocked",
];

export type RowStatusTone = "busy" | "needsYou";

/**
 * A row's status line, shown only while the bot works, waits, or needs the user: "Running
 * tests", "Needs you", "Waiting for memory". Null otherwise, and the row shows its last message.
 */
export function rowStatus(bot: Bot): { text: string; tone: RowStatusTone } | null {
  const { state, activity, needsYou } = bot.status;
  if (needsYou || state === "waiting_approval" || state === "waiting_user") {
    return { text: t("shell.state.waiting_user"), tone: "needsYou" };
  }
  if (state === "blocked") return { text: activity || stateWords(bot), tone: "needsYou" };
  if (STATUS_STATES.includes(state) || activity) {
    return { text: activity || stateWords(bot), tone: "busy" };
  }
  return null;
}

/** A row's one-line preview, like a chat app: the bot's last message, else its job. */
export function rowPreview(bot: Bot): string {
  const line = bot.status.preview.split("\n").find((l) => l.trim().length > 0) ?? "";
  return line.trim() || bot.job || "";
}

/** The one line under the name: the status while it works or waits, else the last message. */
export function rowLine(bot: Bot): string {
  return rowStatus(bot)?.text ?? rowPreview(bot);
}

export type HeroStatusKind =
  | "needsYou"
  | "paused"
  | "snoozed"
  | "blocked"
  | "workingOn"
  | "working"
  | "thinking"
  | "failed"
  | "offline"
  | "ready";

export interface HeroStatus {
  kind: HeroStatusKind;
  text: string;
  tone: "needsYou" | "busy" | "quiet";
}

/**
 * What the primary bot's card says under its name (T48): what the bot is doing, never its
 * last message. The first that applies, in this order: Needs you, Paused, Snoozed until a
 * time, what a blocked run waits for, Working on an activity, Working, Thinking, Last run
 * failed, Offline, Ready. A blocked run shows what it waits for alone ("Waiting for memory"),
 * in the Needs you tone with its mark.
 */
export function heroStatus(bot: Bot, now = Date.now()): HeroStatus {
  const { state, needsYou } = bot.status;
  const activity =
    (bot.status.activity ?? "")
      .split("\n")
      .find((l) => l.trim())
      ?.trim() ?? "";
  if (needsYou || state === "waiting_approval" || state === "waiting_user") {
    return { kind: "needsYou", text: t("shell.hero.needsYou"), tone: "needsYou" };
  }
  if (bot.paused) return { kind: "paused", text: t("shell.hero.paused"), tone: "quiet" };
  if (bot.snoozedUntil !== null && isSnoozed(bot, now)) {
    const when = whenText(new Date(bot.snoozedUntil), new Date(now));
    return { kind: "snoozed", text: t("shell.hero.snoozed", { when }), tone: "quiet" };
  }
  if (state === "blocked") {
    return { kind: "blocked", text: activity || t("shell.hero.blocked"), tone: "needsYou" };
  }
  if (state === "working") {
    return activity
      ? { kind: "workingOn", text: t("shell.hero.workingOn", { activity }), tone: "busy" }
      : { kind: "working", text: t("shell.hero.working"), tone: "busy" };
  }
  if (state === "thinking") {
    return { kind: "thinking", text: t("shell.hero.thinking"), tone: "busy" };
  }
  if (state === "error") return { kind: "failed", text: t("shell.hero.failed"), tone: "quiet" };
  if (state === "offline") {
    return { kind: "offline", text: t("shell.hero.offline"), tone: "quiet" };
  }
  return { kind: "ready", text: t("shell.hero.ready"), tone: "quiet" };
}

/**
 * The Kivo card's accessible name: the row's name, then the status the card shows, unless
 * the name already says it.
 */
export function heroLabel(bot: Bot, now = Date.now()): string {
  const label = rowLabel(bot, now);
  const { text } = heroStatus(bot, now);
  return label.toLowerCase().includes(text.toLowerCase()) ? label : `${label}, ${text}`;
}

/** "KivoBot", or "(2) KivoBot" while two bots need the user. */
export function documentTitle(needYou: number): string {
  return needYou > 0 ? t("shell.titleNeedsYou", { n: needYou }) : t("shell.appName");
}
