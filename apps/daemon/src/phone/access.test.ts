import { describe, expect, test } from "bun:test";
import {
  APP_EVENT_TYPES,
  type AppEvent,
  AppEventSchema,
  type Bot,
  ITEM_KINDS,
  type Item,
  LIVE_EVENT_TYPES,
  type LiveEvent,
  LiveEventSchema,
  RPC_METHODS,
  type RpcMethod,
  rpcMethods,
} from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { type Handler, type RpcContext, RpcFailure } from "../rpc";
import {
  CARDS_METHODS,
  cardsFilter,
  cardsSnapshot,
  fullFilter,
  handlersForAccess,
  MAC_ONLY_METHODS,
} from "./access";

// What a phone may hear and call (T54). The private values below must never reach a cards
// phone, in a snapshot, a history page, or an event.

const PRIVATE = "PRIVATE-";
const bot: Bot = {
  ...examples.bot,
  job: `${PRIVATE}job`,
  instructions: `${PRIVATE}instructions`,
  workspacePath: `/Users/${PRIVATE}path`,
  model: `${PRIVATE}model`,
  connectionId: `${PRIVATE}connection`,
  allowedAppIds: [`${PRIVATE}app`],
  status: {
    state: "working",
    activity: `${PRIVATE}activity`,
    preview: `${PRIVATE}preview`,
    unread: 2,
    needsYou: true,
  },
};

const snapshot = {
  settings: {
    ...examples.settings,
    userName: `${PRIVATE}name`,
    oauthClientFileUrl: `https://${PRIVATE.toLowerCase()}host.example/client.json`,
    fullAutoAllowed: true,
  },
  bots: [bot],
  connections: [{ ...examples.connection, binaryPath: `/opt/${PRIVATE}bin` }],
  approvals: [examples.approval],
  questions: [examples.question],
  groups: [{ ...examples.group, status: { ...examples.group.status, preview: `${PRIVATE}said` } }],
  lastSeq: 7,
};

const CARD_KINDS = ["approval", "question", "limit_reached", "workflow_review"];
const allItems = ITEM_KINDS.map((kind) => examples.items[kind] as Item);

function hasPrivate(value: unknown): boolean {
  return JSON.stringify(value).toLowerCase().includes(PRIVATE.toLowerCase());
}

describe("what a cards phone gets in a snapshot", () => {
  const cards = cardsSnapshot(rpcMethods["app.snapshot"].result.parse(snapshot));

  test("it is a valid snapshot with nothing private in it", () => {
    expect(rpcMethods["app.snapshot"].result.safeParse(cards).success).toBe(true);
    expect(hasPrivate(snapshot)).toBe(true);
    expect(hasPrivate(cards)).toBe(false);
    expect(cards.connections).toEqual([]);
    expect(cards.lastSeq).toBe(7);
  });

  test("a bot keeps its name, avatar, and whether it needs the user", () => {
    expect(cards.bots[0]).toMatchObject({
      id: bot.id,
      name: bot.name,
      avatar: bot.avatar,
      instructions: null,
      job: null,
      status: { state: "working", activity: null, preview: "", unread: 2, needsYou: true },
    });
  });

  test("the waiting cards are whole, so they can be answered", () => {
    expect(cards.approvals).toEqual([examples.approval]);
    expect(cards.questions).toEqual([examples.question]);
  });

  test("settings are the defaults, apart from the look and the notification switches", () => {
    expect(cards.settings.userName).toBe("");
    expect(cards.settings.fullAutoAllowed).toBe(false);
    expect(cards.settings.oauthClientFileUrl).toBeNull();
    expect(cards.settings.appearance).toEqual(snapshot.settings.appearance);
    expect(cards.settings.onboardingDone).toBe(true);
  });
});

describe("what a cards phone hears", () => {
  const stored = APP_EVENT_TYPES.map((type) => examples.appEvents[type] as AppEvent);
  const live = LIVE_EVENT_TYPES.map((type) => examples.liveEvents[type] as LiveEvent);

  test("every stored event still arrives as a valid event, so no seq is missing", () => {
    for (const event of stored) {
      expect(AppEventSchema.safeParse(cardsFilter.event(event)).success).toBe(true);
    }
  });

  test("only the named event types keep their own type", () => {
    const kept = stored
      .filter((event) => event.type !== "item.added" && event.type !== "item.updated")
      .filter((event) => cardsFilter.event(event).type === event.type)
      .map((event) => event.type)
      .sort();
    expect(kept).toEqual([
      "approval.updated",
      "bot.deleted",
      "bot.updated",
      "chat.cleared",
      // The marker itself: a removed provider.
      "connection.removed",
      "group.deleted",
      "group.updated",
      "question.updated",
      "settings.updated",
    ]);
    const marker = cardsFilter.event(examples.appEvents["run.updated"]);
    expect(marker).toEqual({ type: "connection.removed", connectionId: "hidden" });
    expect(cardsFilter.event(examples.appEvents["connection.removed"])).toEqual(marker);
  });

  test("of the items, only cards pass", () => {
    for (const item of allItems) {
      for (const type of ["item.added", "item.updated"] as const) {
        const out = cardsFilter.event({ type, item });
        if (CARD_KINDS.includes(item.kind)) expect(out).toEqual({ type, item });
        else expect(out.type).toBe("connection.removed");
      }
    }
  });

  test("nothing private is in any event that goes out", () => {
    const events: AppEvent[] = [
      { type: "bot.updated", bot },
      { type: "settings.updated", settings: snapshot.settings },
      { type: "group.updated", group: snapshot.groups[0] as never },
      { type: "connection.updated", connection: snapshot.connections[0] as never },
      { type: "notice", level: "info", text: `${PRIVATE}notice` },
      {
        type: "item.added",
        item: { ...(examples.items.bot_message as Item), text: `${PRIVATE}message` } as Item,
      },
      {
        type: "item.updated",
        item: { ...(examples.items.tool_call as Item), output: `${PRIVATE}output` } as Item,
      },
    ];
    for (const event of events) {
      expect(hasPrivate(event)).toBe(true);
      expect(hasPrivate(cardsFilter.event(event))).toBe(false);
    }
  });

  test("of the live events, only a bot's state, without what it is doing", () => {
    for (const event of live) {
      const out = cardsFilter.live(event);
      if (event.type === "bot.activity") {
        expect(out).toEqual({
          type: "bot.activity",
          botId: event.botId,
          state: event.state,
          activity: null,
        });
      } else {
        expect({ type: event.type, out }).toEqual({ type: event.type, out: null });
      }
    }
    const busy: LiveEvent = {
      type: "bot.activity",
      botId: bot.id,
      state: "working",
      activity: `${PRIVATE}doing`,
    };
    expect(hasPrivate(cardsFilter.live(busy))).toBe(false);
  });
});

describe("what a full phone hears", () => {
  test("everything but the sign-in terminal and an update's output", () => {
    for (const type of APP_EVENT_TYPES) {
      const event = examples.appEvents[type] as AppEvent;
      expect(fullFilter.event(event)).toBe(event);
    }
    const macOnly = ["terminal.data", "terminal.exit", "updates.output"];
    for (const type of LIVE_EVENT_TYPES) {
      const event = examples.liveEvents[type] as LiveEvent;
      const out = fullFilter.live(event);
      if (macOnly.includes(type)) expect(out).toBeNull();
      else expect(out).toBe(event);
    }
    // The rows and their versions still reach a phone; the installer's lines do not.
    expect(fullFilter.live(examples.liveEvents["updates.changed"])).not.toBeNull();
    expect(fullFilter.live(examples.liveEvents["updates.output"])).toBeNull();
    // A bot's own browser is the user's to watch from their phone.
    expect(fullFilter.live(examples.liveEvents["screen.frame"])).not.toBeNull();
    expect(LiveEventSchema.safeParse(examples.liveEvents["terminal.data"]).success).toBe(true);
  });
});

describe("what a phone may call", () => {
  const ctx = {} as RpcContext;
  const all = new Map<RpcMethod, Handler<RpcMethod>>(
    RPC_METHODS.map((m) => [m, (() => ({ called: m })) as unknown as Handler<RpcMethod>]),
  );
  all.set("app.snapshot", (() => snapshot) as unknown as Handler<RpcMethod>);
  all.set("chat.history", (() => ({ items: allItems, hasMore: true })) as never);
  all.set("groups.history", (() => ({ items: allItems, hasMore: false })) as never);

  async function refusal(handler: Handler<RpcMethod> | undefined): Promise<string | null> {
    try {
      await handler?.({} as never, ctx);
      return null;
    } catch (error) {
      return error instanceof RpcFailure ? `${error.code}: ${error.message}` : String(error);
    }
  }

  test("a cards phone: the named methods and no others", async () => {
    const cards = handlersForAccess(all, "cards");
    expect([...CARDS_METHODS].sort()).toEqual([
      "app.snapshot",
      "app.subscribe",
      "approvals.respond",
      "chat.history",
      "chat.markRead",
      "groups.history",
      "groups.markRead",
      "limits.respond",
      "questions.answer",
      "themes.list",
      "workflows.review",
    ]);
    for (const method of RPC_METHODS) {
      const said = await refusal(cards.get(method));
      if (CARDS_METHODS.has(method)) expect({ method, said }).toEqual({ method, said: null });
      else {
        expect({ method, said }).toEqual({
          method,
          said: "unauthorized: This phone can read and answer cards only.",
        });
      }
    }
  });

  test("a cards phone's snapshot and history are cut down by the handler", async () => {
    const cards = handlersForAccess(all, "cards");
    expect(hasPrivate(await cards.get("app.snapshot")?.({} as never, ctx))).toBe(false);
    for (const method of ["chat.history", "groups.history"] as const) {
      const page = (await cards.get(method)?.({} as never, ctx)) as { items: Item[] };
      expect(page.items.map((i): string => i.kind).sort()).toEqual([...CARD_KINDS].sort());
    }
  });

  test("a full phone: everything but the sign-in terminal", async () => {
    const full = handlersForAccess(all, "full");
    expect([...MAC_ONLY_METHODS].sort()).toEqual([
      "connections.signIn",
      "pages.open",
      "terminal.close",
      "terminal.input",
      "terminal.resize",
      "updates.cancel",
      "updates.start",
      "webSearch.setKey",
      "webSearch.test",
      "workspace.reveal",
    ]);
    for (const method of RPC_METHODS) {
      const said = await refusal(full.get(method));
      expect({ method, said }).toEqual({
        method,
        said: !MAC_ONLY_METHODS.has(method)
          ? null
          : method === "workspace.reveal" || method === "pages.open"
            ? "unauthorized: Open files on your Mac."
            : method === "webSearch.setKey" || method === "webSearch.test"
              ? "unauthorized: Add or test the web search key on your Mac."
              : method === "updates.start" || method === "updates.cancel"
                ? "unauthorized: Update programs on your Mac."
                : "unauthorized: Sign in to a provider on your Mac.",
      });
    }
    // A phone may read the versions. It never starts or stops an update (T51).
    expect(MAC_ONLY_METHODS.has("updates.list")).toBe(false);
    expect(MAC_ONLY_METHODS.has("updates.check")).toBe(false);
    for (const access of ["full", "cards"] as const) {
      for (const method of ["updates.start", "updates.cancel"] as const) {
        expect(await refusal(handlersForAccess(all, access).get(method))).toStartWith(
          "unauthorized: ",
        );
      }
    }
    // No phone opens a bot's file or shows it in Finder: not with full access, not with cards.
    for (const method of ["workspace.reveal", "pages.open"] as const) {
      expect(await refusal(handlersForAccess(all, "cards").get(method))).toBe(
        "unauthorized: This phone can read and answer cards only.",
      );
    }
    expect(await full.get("app.snapshot")?.({} as never, ctx)).toBe(snapshot as never);
  });
});
