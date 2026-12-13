import type { AppInfo, AppToolEffect, AppToolInfo, AppToolLevel, Bot } from "@kivobot/contracts";

// The rules for a bot's use of an app tool (master plan 4.17 and 7.7). Pure functions: no
// store, no gateway. The bot tools in `@kivobot/bot-tools` read them before every call.

/** Why a call is refused. The bot reads `reason`; the code is for tests and the audit log. */
export type RefusalCode =
  /** The app is not in the bot's `allowedAppIds`. */
  | "not_allowed"
  /** The app is in the closed group. */
  | "not_available"
  /** The user has not connected the app. */
  | "not_connected"
  /** The sign-in expired or was revoked. */
  | "needs_reconnect"
  /** The app has no tool with that name. */
  | "unknown_tool"
  /** The user set the tool to Blocked. */
  | "blocked";

export type AppDecision =
  | { kind: "allow" }
  /** Ask first: a card. `canAlwaysAllow` is false for a tool that sends. */
  | { kind: "ask"; canAlwaysAllow: boolean }
  | { kind: "refuse"; code: RefusalCode; reason: string };

/** The part of a tool the policy reads. */
export type PolicyTool = Pick<AppToolInfo, "name" | "title" | "level" | "alwaysAsk">;

/** True when the bot may use the app. `allowedAppIds` null means every connected app. */
export function mayUseApp(bot: Pick<Bot, "allowedAppIds">, appId: string): boolean {
  return bot.allowedAppIds === null || bot.allowedAppIds.includes(appId);
}

/**
 * The app-level checks, before any tool is looked at: the bot's list, the closed group, and
 * the connection. null means the app may be used. A bot that may not use an app learns only
 * that, and nothing about its state or tools.
 */
export function appAccess(
  bot: Pick<Bot, "allowedAppIds">,
  app: Pick<AppInfo, "id" | "name" | "availability" | "state" | "reason">,
): Extract<AppDecision, { kind: "refuse" }> | null {
  if (!mayUseApp(bot, app.id)) {
    return refuse(
      "not_allowed",
      `You may not use ${app.name}. The user switches apps on or off for each bot in its details. Tell the user if you need it.`,
    );
  }
  if (app.availability !== "available") {
    return refuse(
      "not_available",
      `${app.name} cannot be connected in this version.${app.reason ? ` ${app.reason}` : ""}`,
    );
  }
  switch (app.state) {
    case "not_connected":
    case "connecting":
      return refuse(
        "not_connected",
        `${app.name} is not connected. Call apps_request_connect to ask the user to connect it.`,
      );
    case "needs_reconnect":
      return refuse(
        "needs_reconnect",
        `${app.name} needs the user to sign in again. Call apps_request_connect to ask them.`,
      );
    default:
      // `connected`, or `error`: the gateway tries again on use, and a failure says why.
      return null;
  }
}

/**
 * What to do with one call: allow it, ask first, or refuse it with a reason the bot can act
 * on. `tool` is null when the app has no tool with that name. `args` is not read in this
 * version: the level belongs to the tool, whatever the arguments.
 */
export function decide(
  bot: Pick<Bot, "allowedAppIds">,
  app: Pick<AppInfo, "id" | "name" | "availability" | "state" | "reason">,
  tool: PolicyTool | null,
  _args?: Record<string, unknown>,
): AppDecision {
  const refused = appAccess(bot, app);
  if (refused) return refused;
  if (!tool) {
    return refuse(
      "unknown_tool",
      `${app.name} has no tool by that name. Call apps_find_tools to find the right one.`,
    );
  }
  if (tool.level === "blocked") {
    return refuse(
      "blocked",
      `The user set ${tool.title || tool.name} in ${app.name} to Blocked. Do not try it again. Tell the user if you need it.`,
    );
  }
  // Sending mail or a message always asks, whatever level is stored (master plan 7.7).
  if (tool.alwaysAsk) return { kind: "ask", canAlwaysAllow: false };
  if (tool.level === "always_allow") return { kind: "allow" };
  return { kind: "ask", canAlwaysAllow: true };
}

/** The level a tool starts at: a tool that reads, Always allow; every other, Ask first. */
export function defaultLevel(tool: { effect: AppToolEffect; alwaysAsk?: boolean }): AppToolLevel {
  if (tool.alwaysAsk) return "ask_first";
  return tool.effect === "read" ? "always_allow" : "ask_first";
}

/** False for a tool that sends: its card offers no Always allow, and none is stored. */
export function canAlwaysAllow(tool: Pick<AppToolInfo, "alwaysAsk">): boolean {
  return !tool.alwaysAsk;
}

/**
 * Checks a level before it is stored for a tool. Returns the refusal, or null when the
 * level may be stored. Always allow is refused for a tool that sends.
 */
export function levelRefusal(
  tool: Pick<AppToolInfo, "alwaysAsk">,
  level: AppToolLevel,
): string | null {
  if (level === "always_allow" && !canAlwaysAllow(tool)) {
    return "Sending mail or a message always asks first. It cannot be set to Always allow.";
  }
  return null;
}

function refuse(code: RefusalCode, reason: string): Extract<AppDecision, { kind: "refuse" }> {
  return { kind: "refuse", code, reason };
}
