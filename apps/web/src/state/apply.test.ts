import { describe, expect, test } from "bun:test";
import type { AppEvent, Item } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { clientIdFor } from "../hooks/send";
import { inMainChat, shouldLoadHistory } from "../hooks/useChat";
import { applyEvent, applyHistory, applyLive, applySnapshot } from "./apply";
import { useAppStore } from "./store";
import { type AppState, type ChatState, emptyChat, emptyState } from "./types";

const bot = examples.bot;

function ready(): AppState {
  return applySnapshot(emptyState(), {
    settings: examples.settings,
    bots: [bot],
    connections: [examples.connection],
    approvals: [],
    questions: [],
    groups: [],
    lastSeq: 10,
  });
}

function message(id: string, at: string, extra: Partial<Item> = {}): Item {
  return { ...examples.items.bot_message, id, createdAt: at, updatedAt: at, ...extra } as Item;
}

const added = (item: Item): AppEvent => ({ type: "item.added", item });

describe("stored events", () => {
  test("apply once, in seq order, and skip a seq already applied", () => {
    let s = ready();
    s = applyEvent(s, 11, { type: "notice", level: "info", text: "a" });
    s = applyEvent(s, 11, { type: "notice", level: "info", text: "again" });
    s = applyEvent(s, 9, { type: "notice", level: "info", text: "old" });
    expect(s.notices.map((n) => n.text)).toEqual(["a"]);
    expect(s.lastSeq).toBe(11);
  });

  test("keep a chat in createdAt order, so a moved queued message sorts after the reply", () => {
    let s = ready();
    const user = message("01K1TEM000000000000000000A", "2026-11-23T09:00:01.000Z", {
      kind: "user_message",
      queued: true,
      text: "next",
    } as Partial<Item>);
    s = applyEvent(s, 11, added(message("01K1TEM000000000000000000B", "2026-11-23T09:00:00.000Z")));
    s = applyEvent(s, 12, added(user));
    s = applyEvent(s, 13, added(message("01K1TEM000000000000000000C", "2026-11-23T09:00:02.000Z")));
    expect(s.chats[bot.id]?.ids).toEqual([
      "01K1TEM000000000000000000B",
      "01K1TEM000000000000000000A",
      "01K1TEM000000000000000000C",
    ]);
    s = applyEvent(s, 14, {
      type: "item.updated",
      item: { ...user, queued: false, createdAt: "2026-11-23T09:00:03.000Z" } as Item,
    });
    expect(s.chats[bot.id]?.ids.at(-1)).toBe("01K1TEM000000000000000000A");
  });

  test("chat.cleared hides the rows, brings the chat back to load again, and forgets deleted rows", () => {
    let s = ready();
    s = applyHistory(
      s,
      bot.id,
      {
        items: [
          message("a", "2026-11-23T09:00:00.000Z"),
          message("b", "2026-11-23T09:00:01.000Z"),
          message("c", "2026-11-23T09:00:02.000Z"),
        ],
        hasMore: true,
      },
      false,
    );
    const upTo = "2026-11-23T09:00:01.000Z";
    const clear = (phase: "hidden" | "restored" | "deleted"): AppEvent => ({
      type: "chat.cleared",
      botId: bot.id,
      upTo,
      phase,
    });
    const hidden = applyEvent(s, 11, clear("hidden"));
    expect(hidden.chats[bot.id]?.ids).toEqual(["c"]);
    expect(hidden.chats[bot.id]?.hasMore).toBe(false);
    expect(hidden.items.a).toBeDefined();
    const restored = applyEvent(hidden, 12, clear("restored"));
    expect(restored.chats[bot.id]).toEqual(emptyChat());
    const deleted = applyEvent(hidden, 12, clear("deleted"));
    expect(deleted.chats[bot.id]?.ids).toEqual(["c"]);
    expect(Object.keys(deleted.items).sort()).toEqual(["c"]);
    // A page that never opened the chat has nothing to do.
    expect(applyEvent(ready(), 11, clear("restored")).chats[bot.id]).toBeUndefined();
  });

  test("bot.deleted removes the bot with its chat, items, runs, cards, and routines", () => {
    const other = { ...bot, id: "01KB0T000000000000RESEARCH", name: "Researcher" };
    let s = ready();
    s = applyEvent(s, 11, { type: "bot.updated", bot: other });
    s = applyEvent(s, 12, added(message("01K1TEM000000000000000000B", "2026-11-23T09:00:00.000Z")));
    s = applyEvent(s, 13, { type: "run.updated", run: examples.run });
    s = applyEvent(s, 14, { type: "approval.updated", approval: examples.approval });
    s = applyEvent(s, 15, { type: "question.updated", question: examples.question });
    s = applyEvent(s, 16, { type: "routine.updated", routine: examples.routine });
    const theirs = { ...examples.run, id: "01KRVN0000000000000000000Z", botId: other.id };
    s = applyEvent(s, 17, { type: "run.updated", run: theirs });
    s = applyEvent(s, 18, { type: "bot.deleted", botId: bot.id });
    expect(s.bots[bot.id]).toBeUndefined();
    expect(s.chats[bot.id]).toBeUndefined();
    expect(Object.keys(s.items)).toEqual([]);
    expect(Object.keys(s.runs)).toEqual([theirs.id]);
    expect(s.approvals).toEqual({});
    expect(s.questions).toEqual({});
    expect(s.routines).toEqual({});
    expect(s.bots[other.id]).toBeDefined();
  });
});

describe("live events", () => {
  test("a delta appends to the item, and one for an unknown item is dropped", () => {
    let s = ready();
    s = applyEvent(
      s,
      11,
      added(
        message("01K1TEM000000000000000000B", "2026-11-23T09:00:00.000Z", {
          text: "Hel",
          streaming: true,
        } as Partial<Item>),
      ),
    );
    s = applyLive(s, { type: "item.delta", itemId: "01K1TEM000000000000000000B", append: "lo" });
    s = applyLive(s, { type: "item.delta", itemId: "nope", append: "x" });
    expect((s.items["01K1TEM000000000000000000B"] as { text: string }).text).toBe("Hello");
  });

  test("bot.activity changes the shown state without a stored event", () => {
    let s = ready();
    s = applyLive(s, {
      type: "bot.activity",
      botId: bot.id,
      state: "working",
      activity: "Run bun test",
    });
    expect(s.bots[bot.id]?.status).toMatchObject({ state: "working", activity: "Run bun test" });
    expect(s.lastSeq).toBe(10);
  });
});

describe("history and catch-up", () => {
  test("a history page replaces older copies, then later deltas continue from it", () => {
    let s = ready();
    const id = "01K1TEM000000000000000000B";
    s = applyEvent(
      s,
      11,
      added(
        message(id, "2026-11-23T09:00:00.000Z", { text: "", streaming: true } as Partial<Item>),
      ),
    );
    s = applyHistory(
      s,
      bot.id,
      {
        items: [
          message(id, "2026-11-23T09:00:00.000Z", {
            text: "Hello wor",
            streaming: true,
          } as Partial<Item>),
        ],
        hasMore: false,
      },
      false,
    );
    s = applyLive(s, { type: "item.delta", itemId: id, append: "ld" });
    expect((s.items[id] as { text: string }).text).toBe("Hello world");
    expect(s.chats[bot.id]).toMatchObject({ loaded: true, hasMore: false, ids: [id] });
  });

  test("an older page goes in front and sets hasMore", () => {
    let s = ready();
    s = applyHistory(
      s,
      bot.id,
      { items: [message("01K1TEM000000000000000000C", "2026-11-23T09:00:05.000Z")], hasMore: true },
      false,
    );
    s = applyHistory(
      s,
      bot.id,
      {
        items: [message("01K1TEM000000000000000000A", "2026-11-23T09:00:01.000Z")],
        hasMore: false,
      },
      true,
    );
    expect(s.chats[bot.id]?.ids).toEqual([
      "01K1TEM000000000000000000A",
      "01K1TEM000000000000000000C",
    ]);
    expect(s.chats[bot.id]?.hasMore).toBe(false);
  });

  test("the main chat leaves out a helper's items except its cards", () => {
    expect(inMainChat({ ...examples.items.bot_message, fromHelper: true })).toBe(false);
    expect(inMainChat({ ...examples.items.approval, fromHelper: true })).toBe(true);
    expect(inMainChat({ ...examples.items.question, fromHelper: true })).toBe(true);
    expect(inMainChat(examples.items.bot_message)).toBe(true);
  });
});

describe("review round 2", () => {
  const chat = (patch: Partial<ChatState> = {}): ChatState => ({ ...emptyChat(), ...patch });
  const base = { botId: "b1", ready: true, connection: "open" };

  test("a chat whose history failed does not load again by itself", () => {
    expect(shouldLoadHistory({ ...base, chat: chat() })).toBe(true);
    expect(shouldLoadHistory({ ...base, chat: chat({ error: "boom" }) })).toBe(false);
    expect(shouldLoadHistory({ ...base, chat: chat({ loading: true }) })).toBe(false);
    expect(shouldLoadHistory({ ...base, connection: "offline", chat: chat() })).toBe(false);
  });

  test("a full resync clears the error so the chat loads once more", () => {
    useAppStore.setState(emptyState());
    useAppStore.getState().chatPatch("b1", { loaded: true, error: "boom" });
    useAppStore.getState().staleChats();
    const after = useAppStore.getState().chats.b1 ?? emptyChat();
    expect(after).toMatchObject({ loaded: false, error: null });
    expect(shouldLoadHistory({ ...base, chat: after })).toBe(true);
  });

  test("a retried draft keeps its client id; a changed draft gets a new one", () => {
    let n = 0;
    const make = () => `id-${++n}`;
    const first = clientIdFor(null, "hello", make);
    const pending = { text: "hello", clientId: first };
    expect(clientIdFor(pending, "hello", make)).toBe(first);
    expect(clientIdFor(pending, "hello again", make)).toBe("id-2");
  });
});
