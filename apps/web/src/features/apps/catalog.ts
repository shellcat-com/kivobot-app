import type { AppInfo, AppToolInfo, AppToolLevel, Bot } from "@kivobot/contracts";
import { copy, t } from "../../copy/en";

// Pure rules for the Apps screens. Views call these and hold no logic of their own.

export type AppGroup = "connected" | "mac" | "online" | "notAvailable";
export const GROUP_ORDER: readonly AppGroup[] = ["connected", "mac", "online", "notAvailable"];

/** The button's four states (master plan 8.9), plus "Try again" for a first connect that failed. */
export type ButtonState = "connect" | "connecting" | "connected" | "reconnect" | "tryAgain";

export function buttonState(app: AppInfo): ButtonState {
  switch (app.state) {
    case "not_connected":
      return "connect";
    case "connecting":
      return "connecting";
    case "connected":
      return "connected";
    case "needs_reconnect":
      return "reconnect";
    case "error":
      return app.connectedAt === null ? "tryAgain" : "reconnect";
  }
}

/**
 * Connected, or on its way, or broken: the app has a sign-in the user can manage. A first
 * connect that failed never had one, so it does not count.
 */
export function isLinked(app: AppInfo): boolean {
  if (app.state === "error" && app.connectedAt === null) return false;
  return app.state !== "not_connected";
}

/** A broken connection: shown in the row, the bot's details, and the chat. */
export function isBroken(app: AppInfo): boolean {
  return app.state === "needs_reconnect" || app.state === "error";
}

export function isAvailable(app: AppInfo): boolean {
  return app.availability === "available";
}

/**
 * Apps that connect with a personal access token instead of a sign-in page. `AppInfo` has no
 * sign-in method, so the screens know this one by id (master plan 4.17: GitHub).
 */
const TOKEN_APPS = new Set(["github"]);

export function usesToken(app: AppInfo): boolean {
  return app.kind === "online" && TOKEN_APPS.has(app.id);
}

/**
 * The group a row sits in. `pinned` is the set of apps that were linked when the dialog
 * opened, so a row never jumps to another group under the pointer or the focus.
 */
export function groupOf(app: AppInfo, pinned: ReadonlySet<string>): AppGroup {
  if (!isAvailable(app)) return "notAvailable";
  if (pinned.has(app.id) || app.kind === "custom") return "connected";
  return app.kind === "mac" ? "mac" : "online";
}

/** The ids of the apps that are linked now. */
export function linkedIds(apps: readonly AppInfo[]): Set<string> {
  return new Set(apps.filter(isLinked).map((a) => a.id));
}

function words(text: string): string[] {
  return text.toLowerCase().split(/\s+/).filter(Boolean);
}

/** A category key from the gateway, such as "developer", as a chip label. */
export function categoryLabel(key: string): string {
  const known = (copy.apps.categories as Record<string, string>)[key];
  if (known && key !== "label" && key !== "all") return known;
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/** Search matches the name and the summary (and the category). Every word must match. */
export function matches(app: AppInfo, query: string): boolean {
  const hay = `${app.name} ${app.summary} ${categoryLabel(app.category)}`.toLowerCase();
  return words(query).every((w) => hay.includes(w));
}

export const ALL = "all";

/** The category chips after All: each category in the list, by label. */
export function categories(apps: readonly AppInfo[]): string[] {
  return [...new Set(apps.map((a) => a.category).filter(Boolean))].sort((a, b) =>
    categoryLabel(a).localeCompare(categoryLabel(b)),
  );
}

export function filterApps(apps: readonly AppInfo[], category: string, query: string): AppInfo[] {
  return apps.filter((a) => (category === ALL || a.category === category) && matches(a, query));
}

/** Rows by group, in group order, each by name. Empty groups are left out. */
export function groupApps(
  apps: readonly AppInfo[],
  pinned: ReadonlySet<string>,
): Array<{ group: AppGroup; apps: AppInfo[] }> {
  const by = new Map<AppGroup, AppInfo[]>();
  for (const app of apps) {
    const g = groupOf(app, pinned);
    by.set(g, [...(by.get(g) ?? []), app]);
  }
  return GROUP_ORDER.flatMap((group) => {
    const list = by.get(group);
    return list && list.length > 0
      ? [{ group, apps: [...list].sort((a, b) => a.name.localeCompare(b.name)) }]
      : [];
  });
}

/** Why an app sits in the closed group: the daemon's reason, or a line from its availability. */
export function unavailableReason(app: AppInfo): string {
  if (app.availability === "available") return "";
  return app.reason ?? t(`apps.reason.${app.availability}`, { name: app.name });
}

/** Sending mail or a message always asks first, and cannot be set to Always allow (7.7). */
export function alwaysAsks(tool: AppToolInfo): boolean {
  return tool.alwaysAsk;
}

/** Whether a tool may take a level. A tool that always asks never takes Always allow. */
export function levelAllowed(tool: AppToolInfo, level: AppToolLevel): boolean {
  return !(alwaysAsks(tool) && level === "always_allow");
}

/** Tools split into "Can read" and "Can change". A tool with no hint counts as a change. */
export function splitTools(tools: readonly AppToolInfo[]): {
  read: AppToolInfo[];
  change: AppToolInfo[];
} {
  const byTitle = (a: AppToolInfo, b: AppToolInfo) =>
    (a.title || a.name).localeCompare(b.title || b.name);
  return {
    read: tools.filter((x) => x.effect === "read").sort(byTitle),
    change: tools.filter((x) => x.effect !== "read").sort(byTitle),
  };
}

/** Whether a bot may use an app. `null` means every connected app (master plan 6.1). */
export function botMayUse(bot: Bot, appId: string): boolean {
  return bot.allowedAppIds === null || bot.allowedAppIds.includes(appId);
}

/**
 * The bot's next `allowedAppIds` after switching one app on or off. A bot on `null` (every
 * connected app) gets the list of linked apps written out first.
 */
export function nextAllowed(
  bot: Bot,
  appId: string,
  on: boolean,
  linked: readonly string[],
): string[] {
  const current = bot.allowedAppIds ?? [...linked];
  const next = on ? [...current, appId] : current.filter((id) => id !== appId);
  return [...new Set(next)].sort();
}

/** Bots that can use the app now. */
export function botsUsing(bots: readonly Bot[], appId: string): Bot[] {
  return bots.filter((b) => botMayUse(b, appId));
}

/** "Kivo", "Kivo and Scout", "Kivo, Scout, and Ada". */
export function nameList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

export interface AppText {
  description: string;
  examples: string[];
}

/** What the app does and three example requests, from copy. Unknown apps use their summary. */
export function appText(app: AppInfo): AppText {
  const entry = (copy.apps.catalog as Record<string, Record<string, string> | undefined>)[app.id];
  if (!entry) {
    return {
      description: app.summary,
      examples: [t("apps.fallback.example", { name: app.name })],
    };
  }
  return {
    description: entry.description ?? app.summary,
    examples: [entry.example1, entry.example2, entry.example3].filter(
      (x): x is string => typeof x === "string",
    ),
  };
}

/** The colour of an online app's letter tile. A fixed pick per id, so it never changes. */
export const TILE_COLORS = [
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
export type TileColor = (typeof TILE_COLORS)[number];

export function tileColor(id: string): TileColor {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TILE_COLORS[h % TILE_COLORS.length] as TileColor;
}

/** Names in a query string that look like they carry a credential. */
const CREDENTIAL_PARAM = /token|key|secret|passw|auth|signature|sig$|credential|session/i;

/** What is wrong with a custom connector's web address, or null when it can be sent. */
export type CustomUrlProblem = "invalid" | "credential" | "placeholder";

/**
 * A custom connector's web address: https, or plain http only for a server on this Mac, and
 * no credential in the user name, the password, or the query string. The same rule as the
 * gateway's `checkUrlShape` (packages/app-gateway/src/upstream/address.ts), checked here so a
 * credential in the address is refused before anything is sent.
 */
export function customUrlProblem(value: string): CustomUrlProblem | null {
  // A registry address can have a part to fill in, such as https://{tenant}.example.com.
  if (/[{}]/.test(value)) return "placeholder";
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return "invalid";
  }
  if (url.username || url.password) return "credential";
  for (const name of url.searchParams.keys()) {
    if (CREDENTIAL_PARAM.test(name.replace(/[-_]/g, ""))) return "credential";
  }
  if (url.protocol === "https:") return null;
  const onThisMac =
    url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
  return url.protocol === "http:" && onThisMac ? null : "invalid";
}

export function validCustomUrl(value: string): boolean {
  return customUrlProblem(value) === null;
}

/** A sign-in page's address when it is safe to open: https only. Otherwise null. */
export function safeSignInUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}
