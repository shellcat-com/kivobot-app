import type { AppEvent, Item, LiveEvent, RpcResult } from "@kivobot/contracts";
import { type AppState, type ChatState, chatKeyOf, emptyChat, groupChatKey } from "./types";

// Pure functions that turn what the daemon sends into the next state. The Zustand store
// calls them. They hold the protocol rules of master plan 6.3: stored events apply in seq
// order and each once, live deltas append to an item the page already holds.

export type Snapshot = RpcResult<"app.snapshot">;
export type HistoryPage = RpcResult<"chat.history">;

const byId = <T extends { id: string }>(list: T[]): Record<string, T> =>
  Object.fromEntries(list.map((x) => [x.id, x]));

/** Chat order: by createdAt, then by id (the same order the store uses). */
export function compareItems(a: Item, b: Item): number {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

function ordered(ids: Iterable<string>, items: Record<string, Item>): string[] {
  return [...new Set(ids)]
    .filter((id) => items[id] !== undefined)
    .sort((a, b) => compareItems(items[a] as Item, items[b] as Item));
}

/** A full snapshot replaces what the page held, except chats, which reload on demand. */
export function applySnapshot(state: AppState, snap: Snapshot): AppState {
  return {
    ...state,
    ready: true,
    lastSeq: snap.lastSeq,
    settings: snap.settings,
    bots: byId(snap.bots),
    groups: byId(snap.groups),
    connections: byId(snap.connections),
    approvals: byId(snap.approvals),
    questions: byId(snap.questions),
    runs: {},
    items: {},
    chats: {},
  };
}

/** Merges one page of history. Items in the page are newer than any event before it. */
export function applyHistory(
  state: AppState,
  botId: string,
  page: HistoryPage,
  older: boolean,
): AppState {
  const items = { ...state.items };
  for (const item of page.items) items[item.id] = item;
  const chat = state.chats[botId] ?? emptyChat();
  const next: ChatState = {
    ...chat,
    ids: ordered([...chat.ids, ...page.items.map((i) => i.id)], items),
    loaded: true,
    loading: false,
    hasMore: older ? page.hasMore : chat.loaded ? chat.hasMore || page.hasMore : page.hasMore,
    error: null,
  };
  return { ...state, items, chats: { ...state.chats, [botId]: next } };
}

/** The index where `item` belongs in `ids`, which is in chat order. Binary search. */
function insertAt(ids: string[], items: Record<string, Item>, item: Item): number {
  let lo = 0;
  let hi = ids.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const other = items[ids[mid] as string];
    if (other !== undefined && compareItems(other, item) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Adds or replaces one item. The chat keeps its order without a full sort: an item that keeps
 * its place leaves `ids` as it was (the same array, so views that read it do not re-render),
 * and a new or moved item is inserted at its sorted place.
 */
function putItem(state: AppState, item: Item): AppState {
  const prev = state.items[item.id];
  const items = { ...state.items, [item.id]: item };
  const key = chatKeyOf(item);
  const existing = state.chats[key];
  const chat = existing ?? emptyChat();
  let ids = chat.ids;
  const at = prev === undefined ? -1 : insertAt(ids, state.items, prev);
  const present = at >= 0 && ids[at] === item.id;
  if (!present || prev?.createdAt !== item.createdAt) {
    // A known item that the search did not find (its old place was out of order) is removed too.
    if (prev !== undefined) ids = ids.filter((id) => id !== item.id);
    const place = insertAt(ids, items, item);
    ids = [...ids.slice(0, place), item.id, ...ids.slice(place)];
  }
  if (existing !== undefined && ids === chat.ids) return { ...state, items };
  return { ...state, items, chats: { ...state.chats, [key]: { ...chat, ids } } };
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = record;
  return rest;
}

/**
 * A chat cleared in Settings, Data (T35), in this window or another: its rows up to `upTo`
 * leave the chat while Undo is open, and leave the page for good once deleted. After an Undo
 * the chat loads again the next time it shows.
 */
function clearedChat(
  state: AppState,
  botId: string,
  upTo: string,
  phase: "hidden" | "restored" | "deleted",
): AppState {
  const chat = state.chats[botId];
  if (phase === "restored") {
    return chat ? { ...state, chats: { ...state.chats, [botId]: emptyChat() } } : state;
  }
  const cut = Date.parse(upTo);
  const gone = (id: string) => {
    const item = state.items[id];
    return (
      item !== undefined &&
      item.botId === botId &&
      !item.groupId &&
      Date.parse(item.createdAt) <= cut
    );
  };
  const chats = chat
    ? {
        ...state.chats,
        [botId]: { ...chat, ids: chat.ids.filter((id) => !gone(id)), hasMore: false },
      }
    : state.chats;
  if (phase === "hidden") return { ...state, chats };
  const items = Object.fromEntries(Object.entries(state.items).filter(([id]) => !gone(id)));
  return { ...state, chats, items };
}

/** Applies one stored event. Returns the same state when the seq was already applied. */
export function applyEvent(state: AppState, seq: number, event: AppEvent): AppState {
  if (seq <= state.lastSeq) return state;
  const next = reduceEvent(state, event);
  return { ...next, lastSeq: seq };
}

function reduceEvent(state: AppState, event: AppEvent): AppState {
  switch (event.type) {
    case "bot.updated":
      return { ...state, bots: { ...state.bots, [event.bot.id]: event.bot } };
    case "bot.deleted": {
      // Everything that belongs to the bot goes with it, as the database's cascade does.
      const mine = <T extends { botId: string }>(record: Record<string, T>) =>
        Object.fromEntries(Object.entries(record).filter(([, x]) => x.botId !== event.botId));
      return {
        ...state,
        bots: without(state.bots, event.botId),
        chats: without(state.chats, event.botId),
        // Its messages in group chats stay, as they do in the database (T41).
        items: Object.fromEntries(
          Object.entries(state.items).filter(([, x]) => x.botId !== event.botId || x.groupId),
        ),
        runs: mine(state.runs),
        approvals: mine(state.approvals),
        questions: mine(state.questions),
        routines: mine(state.routines),
      };
    }
    case "item.added":
    case "item.updated":
      return putItem(state, event.item);
    case "run.updated":
      return { ...state, runs: { ...state.runs, [event.run.id]: event.run } };
    case "approval.updated":
      return { ...state, approvals: { ...state.approvals, [event.approval.id]: event.approval } };
    case "question.updated":
      return { ...state, questions: { ...state.questions, [event.question.id]: event.question } };
    case "routine.updated":
      return { ...state, routines: { ...state.routines, [event.routine.id]: event.routine } };
    case "routine.deleted":
      return { ...state, routines: without(state.routines, event.routineId) };
    case "connection.updated":
      return {
        ...state,
        connections: { ...state.connections, [event.connection.id]: event.connection },
      };
    case "connection.removed":
      return { ...state, connections: without(state.connections, event.connectionId) };
    case "app.updated":
      return { ...state, apps: { ...state.apps, [event.app.id]: event.app } };
    case "app.removed":
      return { ...state, apps: without(state.apps, event.appId) };
    case "share.updated":
      return {
        ...state,
        grants: event.ended
          ? without(state.grants, event.grant.id)
          : { ...state.grants, [event.grant.id]: event.grant },
      };
    case "memory.updated": {
      const key = event.scope === "user" ? "user" : `bot:${event.botId}`;
      return {
        ...state,
        memoryVersion: { ...state.memoryVersion, [key]: (state.memoryVersion[key] ?? 0) + 1 },
      };
    }
    case "settings.updated":
      return { ...state, settings: event.settings };
    case "theme.changed":
      return {
        ...state,
        customThemes: event.theme
          ? { ...state.customThemes, [event.id]: event.theme }
          : without(state.customThemes, event.id),
      };
    case "chat.cleared":
      return clearedChat(state, event.botId, event.upTo, event.phase);
    case "group.updated":
      return { ...state, groups: { ...state.groups, [event.group.id]: event.group } };
    case "group.deleted": {
      // The group's messages go with it, as they do in the database.
      const key = groupChatKey(event.groupId);
      const ids = new Set(state.chats[key]?.ids ?? []);
      return {
        ...state,
        groups: without(state.groups, event.groupId),
        chats: without(state.chats, key),
        items: Object.fromEntries(Object.entries(state.items).filter(([id]) => !ids.has(id))),
      };
    }
    case "notice": {
      const id = (state.notices.at(-1)?.id ?? 0) + 1;
      const notices = [...state.notices, { id, level: event.level, text: event.text }].slice(-20);
      return { ...state, notices };
    }
  }
}

/** Applies one live event. A delta for an item the page does not hold is dropped. */
export function applyLive(state: AppState, event: LiveEvent): AppState {
  switch (event.type) {
    case "item.delta": {
      const item = state.items[event.itemId];
      if (!item || (item.kind !== "bot_message" && item.kind !== "reasoning")) return state;
      return {
        ...state,
        items: { ...state.items, [item.id]: { ...item, text: item.text + event.append } },
      };
    }
    case "tool.output": {
      const item = state.items[event.itemId];
      if (item?.kind !== "tool_call") return state;
      return {
        ...state,
        items: {
          ...state.items,
          [item.id]: { ...item, output: (item.output ?? "") + event.append },
        },
      };
    }
    case "bot.activity": {
      const bot = state.bots[event.botId];
      if (!bot) return state;
      return {
        ...state,
        bots: {
          ...state.bots,
          [bot.id]: {
            ...bot,
            status: { ...bot.status, state: event.state, activity: event.activity },
          },
        },
      };
    }
    case "usage.updated":
      return { ...state, usage: event.summary, usageError: false };
    case "terminal.data":
    case "terminal.exit":
    case "change.recorded":
    case "skills.changed":
    case "workflow.updated":
    case "workflow.run":
    // The Screen tab listens for these itself (M2, T42).
    case "screen.updated":
    case "screen.frame":
    // The Updates dialog listens for these itself (M2, T51).
    case "updates.output":
    case "updates.changed":
      return state;
  }
}
