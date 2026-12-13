import type { AppInfo, AppToolInfo, AppToolLevel } from "@kivobot/contracts";
import { makeNote } from "../runs";
import type { Runtime } from "../runtime";
import { cardDetail } from "./labels";
import { levelRefusal } from "./policy";

// What the app tools need from the daemon and the store: the gateway, seen through a port so
// core does not import `@kivobot/app-gateway`, the audit log, the Connect note, and what an
// "Always allow" answer does to a tool's level.

/** One tool as the gateway lists it. `inputSchema` is null when the app cannot be reached. */
export interface PortTool extends AppToolInfo {
  inputSchema: Record<string, unknown> | null;
}

/** What one call returned. The gateway has already cleaned it of the app's secrets. */
export interface PortResult {
  isError: boolean;
  text: string;
  structuredContent: Record<string, unknown> | null;
}

/** The part of `AppGateway` (T19) the app tools use. */
export interface AppsPort {
  list(): AppInfo[];
  tools(appId: string): Promise<PortTool[]>;
  call(
    appId: string,
    tool: string,
    args: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ): Promise<PortResult>;
  setToolLevel(appId: string, tool: string, level: AppToolLevel): Promise<unknown>;
  /** Optional (T44): one plain line for a call's approval card, or null to use the arguments. */
  describeCall?(appId: string, tool: string, args: Record<string, unknown>): Promise<string | null>;
}

const ports = new WeakMap<Runtime, AppsPort>();

/** Makes the gateway reachable from the app tools of this runtime. The daemon calls it. */
export function attachAppsPort(runtime: Runtime, port: AppsPort): void {
  ports.set(runtime, port);
}

/** The gateway for this runtime, or null when none is attached. */
export function appsPortOf(runtime: Runtime): AppsPort | null {
  return ports.get(runtime) ?? null;
}

/** How a call was decided, for the audit log. */
export type CallDecision =
  /** The tool is at Always allow. */
  | "allowed"
  /** An "In this chat" rule allowed it without a card. */
  | "allowed_by_rule"
  | "allowed_once"
  | "allowed_always"
  | "allowed_in_chat"
  | "denied"
  /** The card ended without an answer: cancelled or expired. */
  | "not_answered"
  /** The policy refused it. `code` says why. */
  | "refused";

/**
 * One audit entry for a call of a tool that changes something: the bot, the app, the
 * tool, and the decision. Never the arguments or the result.
 */
export function auditAppCall(
  runtime: Runtime,
  entry: { botId: string; appId: string; tool: string; decision: CallDecision; code?: string },
): void {
  const at = new Date(runtime.clock.now()).toISOString();
  const detail: Record<string, unknown> = {
    appId: entry.appId,
    tool: entry.tool,
    decision: entry.decision,
  };
  if (entry.code) detail.code = entry.code;
  runtime.hub.commit(() =>
    runtime.store.auditLog.append({ at, action: "app.call", botId: entry.botId, detail }),
  );
}

/**
 * Adds an `app_connect` note to the bot's chat. The UI shows it as a Connect card and reads
 * `ref` as the app id. Returns the note's id.
 */
export function addConnectNote(
  runtime: Runtime,
  input: {
    botId: string;
    runId: string | null;
    sessionId: string | null;
    app: Pick<AppInfo, "id" | "name" | "state">;
    reason?: string;
  },
): string {
  const { store, hub, orchestrator } = runtime;
  const bot = store.bots.get(input.botId);
  const who = bot?.name ?? "A bot";
  const verb = input.app.state === "needs_reconnect" ? "sign in to" : "connect";
  const reason = input.reason ? ` ${input.reason}` : "";
  const text = `${who} asks you to ${verb} ${input.app.name}.${reason}`;
  return hub.commit((emit) => {
    const note = makeNote(
      "app_connect",
      text.slice(0, 2_000),
      { botId: input.botId, runId: input.runId, sessionId: input.sessionId },
      orchestrator.itemTime(input.botId),
      input.app.id,
    );
    store.items.insert(note);
    emit({ type: "item.added", item: note });
    return note.id;
  });
}

/** What an "Always allow" answer did. */
export type AlwaysAllowResult =
  /** The tool's level is now Always allow, for every bot. */
  | { kind: "level_set" }
  /** The user picked "In this chat": the broker's rule for this chat stays. */
  | { kind: "in_chat" }
  /** Nothing is stored: the tool sends, or the level could not be set. */
  | { kind: "refused"; reason: string };

/**
 * After the user picked "Always allow" on an app card. The broker has already saved a rule
 * for the card's detail, for this chat or for the bot.
 * - "In this chat": the chat rule is what allows it until the conversation is reset.
 * - "Always for this bot": the tool's level becomes Always allow, and the bot rule is
 *   removed, so the level on the Apps screen is the one switch for the tool.
 * A tool that sends never gets Always allow, and no rule is kept for it. When the level
 * cannot be set, the bot rule is removed as well: the answer counts once.
 */
export async function applyAlwaysAllow(
  runtime: Runtime,
  port: AppsPort,
  input: { botId: string; appId: string; tool: Pick<AppToolInfo, "name" | "alwaysAsk"> },
): Promise<AlwaysAllowResult> {
  const detail = cardDetail(input.appId, input.tool.name);
  const rules = runtime.store.permissionRules
    .list(input.botId)
    .filter((r) => r.effect === "allow" && r.toolKind === "mcp" && r.prefix === detail);
  const refused = levelRefusal(input.tool, "always_allow");
  if (refused) {
    for (const rule of rules) runtime.broker.deleteRule(rule.id);
    return { kind: "refused", reason: refused };
  }
  const botRule = rules.find((r) => r.scope === "bot");
  if (!botRule) return { kind: "in_chat" };
  try {
    await port.setToolLevel(input.appId, input.tool.name, "always_allow");
  } catch (error) {
    // The rule goes too: left alone, it would answer later Ask first cards for this bot.
    runtime.broker.deleteRule(botRule.id);
    const message = error instanceof Error ? error.message : String(error);
    runtime.log.warn("apps.level_not_set", { appId: input.appId, tool: input.tool.name });
    return { kind: "refused", reason: message };
  }
  runtime.broker.deleteRule(botRule.id);
  return { kind: "level_set" };
}

/**
 * Removes the bot rule an "Always allow" answer saved for this tool, when the call it was
 * for is refused after the wait. The "In this chat" rule stays.
 */
export function dropBotRule(
  runtime: Runtime,
  input: { botId: string; appId: string; tool: string },
): void {
  const detail = cardDetail(input.appId, input.tool);
  for (const rule of runtime.store.permissionRules.list(input.botId)) {
    if (rule.scope === "bot" && rule.toolKind === "mcp" && rule.prefix === detail) {
      runtime.broker.deleteRule(rule.id);
    }
  }
}
