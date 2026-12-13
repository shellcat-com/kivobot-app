import {
  type AppEvent,
  type Bot,
  defaultSettings,
  type Group,
  type Item,
  type LiveEvent,
  type RpcMethod,
  type RpcResult,
  type Settings,
} from "@kivobot/contracts";
import { type Handler, RpcFailure } from "../rpc";
import type { OutboundFilter } from "../ws/protocol";
import type { PhoneAccess } from "./devices";

// What a phone may do and hear over the WebSocket (T54).
//
// "full" is what the Mac's own page can do, with one exception: a provider's sign-in
// terminal stays on the Mac. A phone cannot open one, type into one, or hear its output.
//
// "cards" answers approval, question, spending-limit, and workflow review cards, and
// nothing else. Both directions are allow-lists. A method that is not named here is
// refused. A snapshot, a history page, and every event are built from named fields, so a
// field or an event added later stays on the Mac until someone adds it here.

/** The methods a cards phone may call. Three of them answer with less (see `cardsHandlers`). */
export const CARDS_METHODS: ReadonlySet<RpcMethod> = new Set<RpcMethod>([
  "app.snapshot",
  "app.subscribe",
  "chat.history",
  "chat.markRead",
  "groups.history",
  "groups.markRead",
  "approvals.respond",
  "questions.answer",
  "limits.respond",
  "workflows.review",
  "themes.list",
]);

/**
 * The methods no phone may call: the sign-in terminal, opening a bot's file or showing it in
 * Finder (T49) or a page in the browser (T50), which acts on the Mac's screen, starting or
 * stopping an update of an agent program (T51), which runs an installer on the Mac, and
 * saving or testing the web search key (T52b), which lives in the Mac's Keychain. A phone
 * may still read the versions (`updates.list`, `updates.check`).
 */
export const MAC_ONLY_METHODS: ReadonlySet<RpcMethod> = new Set<RpcMethod>([
  "connections.signIn",
  "terminal.input",
  "terminal.resize",
  "terminal.close",
  "workspace.reveal",
  "pages.open",
  "updates.start",
  "updates.cancel",
  "webSearch.setKey",
  "webSearch.test",
]);

export const CARDS_ONLY_MESSAGE = "This phone can read and answer cards only.";
export const MAC_ONLY_MESSAGE = "Sign in to a provider on your Mac.";
export const MAC_ONLY_FILES_MESSAGE = "Open files on your Mac.";
export const MAC_ONLY_KEY_MESSAGE = "Add or test the web search key on your Mac.";
export const MAC_ONLY_UPDATES_MESSAGE = "Update programs on your Mac.";

/** What a full phone is told for a Mac-only method. The rest get `MAC_ONLY_MESSAGE`. */
const MAC_ONLY_MESSAGES: Partial<Record<RpcMethod, string>> = {
  "workspace.reveal": MAC_ONLY_FILES_MESSAGE,
  "pages.open": MAC_ONLY_FILES_MESSAGE,
  "updates.start": MAC_ONLY_UPDATES_MESSAGE,
  "updates.cancel": MAC_ONLY_UPDATES_MESSAGE,
  "webSearch.setKey": MAC_ONLY_KEY_MESSAGE,
  "webSearch.test": MAC_ONLY_KEY_MESSAGE,
};

/** The item kinds that are cards. */
const CARD_KINDS: ReadonlySet<Item["kind"]> = new Set<Item["kind"]>([
  "approval",
  "question",
  "limit_reached",
  "workflow_review",
]);

/** Stands in for an id a cards phone may not see. */
const HIDDEN_ID = "hidden";

/**
 * Sent in place of a stored event a cards phone may not see. The page counts seq numbers
 * and asks again when one is missing, so the number must still arrive. This one removes a
 * provider the phone never had, which changes nothing.
 */
const MARKER: AppEvent = { type: "connection.removed", connectionId: HIDDEN_ID };

/** A bot as a cards phone sees it: who it is and whether it needs the user. */
export function cardsBot(bot: Bot): Bot {
  return {
    id: bot.id,
    name: bot.name,
    slug: bot.slug,
    avatar: bot.avatar,
    isPrimary: bot.isPrimary,
    hidden: bot.hidden,
    pinned: bot.pinned,
    snoozedUntil: bot.snoozedUntil,
    paused: bot.paused,
    status: {
      state: bot.status.state,
      activity: null,
      preview: "",
      unread: bot.status.unread,
      needsYou: bot.status.needsYou,
    },
    createdAt: bot.createdAt,
    updatedAt: bot.updatedAt,
    lastActivityAt: bot.lastActivityAt,
    // The rest is not for a cards phone. These are fixed values, not the bot's own.
    job: null,
    instructions: null,
    canAskTeam: false,
    templateId: null,
    allowedAppIds: [],
    helpersAllowed: false,
    helperConnectionIds: [],
    connectionId: HIDDEN_ID,
    model: null,
    effort: null,
    permissionMode: "ask",
    workspacePath: "-",
    loadProjectInstructions: false,
  };
}

/** A group as a cards phone sees it: its name, its members, and whether it needs the user. */
export function cardsGroup(group: Group): Group {
  return {
    id: group.id,
    name: group.name,
    memberIds: group.memberIds,
    leadId: group.leadId,
    snoozedUntil: group.snoozedUntil,
    paused: group.paused,
    status: {
      preview: "",
      unread: group.status.unread,
      needsYou: group.status.needsYou,
      activeBotIds: group.status.activeBotIds,
    },
    formerMembers: group.formerMembers.map((m) => ({ id: m.id, name: m.name, avatar: m.avatar })),
    createdAt: group.createdAt,
    updatedAt: group.updatedAt,
    lastActivityAt: group.lastActivityAt,
  };
}

/** Settings for a cards phone: how the page looks and notifies. The rest are the defaults. */
export function cardsSettings(settings: Settings): Settings {
  return {
    ...defaultSettings({ timeZone: settings.timeZone, memoryGb: 8 }),
    appearance: settings.appearance,
    animateAvatars: settings.animateAvatars,
    notifications: settings.notifications,
    // The first-run pages are for the Mac.
    onboardingDone: true,
  };
}

export function cardsSnapshot(full: RpcResult<"app.snapshot">): RpcResult<"app.snapshot"> {
  return {
    settings: cardsSettings(full.settings),
    bots: full.bots.map(cardsBot),
    connections: [],
    approvals: full.approvals,
    questions: full.questions,
    groups: full.groups.map(cardsGroup),
    lastSeq: full.lastSeq,
  };
}

function isCard(item: Item): boolean {
  return CARD_KINDS.has(item.kind);
}

/** What a cards phone hears. Each case names what goes out; the default sends nothing. */
export const cardsFilter: OutboundFilter = {
  event(event) {
    switch (event.type) {
      case "bot.updated":
        return { type: "bot.updated", bot: cardsBot(event.bot) };
      case "group.updated":
        return { type: "group.updated", group: cardsGroup(event.group) };
      case "settings.updated":
        return { type: "settings.updated", settings: cardsSettings(event.settings) };
      case "item.added":
      case "item.updated":
        return isCard(event.item) ? event : MARKER;
      case "approval.updated":
      case "question.updated":
      case "bot.deleted":
      case "group.deleted":
      case "chat.cleared":
        return event;
      default:
        return MARKER;
    }
  },
  live(event) {
    if (event.type !== "bot.activity") return null;
    return { type: "bot.activity", botId: event.botId, state: event.state, activity: null };
  },
};

/**
 * What a full phone hears: everything but the sign-in terminal and the lines an update
 * prints (T51). An installer's output can name folders and accounts on the Mac.
 */
export const fullFilter: OutboundFilter = {
  event: (event) => event,
  live(event: LiveEvent) {
    if (event.type === "terminal.data" || event.type === "terminal.exit") return null;
    if (event.type === "updates.output") return null;
    return event;
  },
};

export function filterForAccess(access: PhoneAccess): OutboundFilter {
  return access === "full" ? fullFilter : cardsFilter;
}

function refuseWith(message: string): Handler<RpcMethod> {
  return () => {
    throw new RpcFailure("unauthorized", message);
  };
}

type History = RpcResult<"chat.history">;

/** A page of history with only its cards. */
function cardsOnly(page: History): History {
  return { items: page.items.filter(isCard), hasMore: page.hasMore };
}

function wrap<M extends RpcMethod>(
  handler: Handler<RpcMethod>,
  change: (result: RpcResult<M>) => RpcResult<M>,
): Handler<RpcMethod> {
  return async (params, ctx) => change((await handler(params, ctx)) as RpcResult<M>) as never;
}

/** The handlers a phone with this access gets. */
export function handlersForAccess(
  all: Map<RpcMethod, Handler<RpcMethod>>,
  access: PhoneAccess,
): Map<RpcMethod, Handler<RpcMethod>> {
  const out = new Map<RpcMethod, Handler<RpcMethod>>();
  const cardsOnlyRefusal = refuseWith(CARDS_ONLY_MESSAGE);
  for (const [method, handler] of all) {
    if (access === "full") {
      if (!MAC_ONLY_METHODS.has(method)) out.set(method, handler);
      else out.set(method, refuseWith(MAC_ONLY_MESSAGES[method] ?? MAC_ONLY_MESSAGE));
    } else if (!CARDS_METHODS.has(method)) {
      out.set(method, cardsOnlyRefusal);
    } else if (method === "app.snapshot") {
      out.set(method, wrap<"app.snapshot">(handler, cardsSnapshot));
    } else if (method === "chat.history" || method === "groups.history") {
      out.set(method, wrap<"chat.history">(handler, cardsOnly));
    } else {
      out.set(method, handler);
    }
  }
  return out;
}
