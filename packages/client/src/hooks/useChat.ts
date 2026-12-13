import type { Item } from "@kivobot/contracts";
import { useCallback, useEffect, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { call, clientId } from "../client/rpc";
import { useAppStore } from "../state/store";
import { type ChatState, emptyChat } from "../state/types";

const PAGE = 100;
const EMPTY = emptyChat();

/** The main chat leaves out a helper's items, except its cards (master plan 6.1). */
export function inMainChat(item: Item): boolean {
  return !item.fromHelper || item.kind === "approval" || item.kind === "question";
}

/**
 * Whether the newest page should load now. Not after an error: a failing `chat.history`
 * would repeat without end. `retry()` or a full resync clears the error.
 */
export function shouldLoadHistory(input: {
  botId: string | null;
  ready: boolean;
  connection: string;
  chat: ChatState;
}): boolean {
  const { botId, ready, connection, chat } = input;
  return (
    botId !== null &&
    ready &&
    connection === "open" &&
    !chat.loaded &&
    !chat.loading &&
    chat.error === null
  );
}

/**
 * One bot's chat: its items oldest first, loading, and the actions on it. The newest page
 * loads when the chat is first shown, and again after a full resync.
 */
export function useChat(botId: string | null) {
  const chat = useAppStore((s) => (botId === null ? null : s.chats[botId])) ?? EMPTY;
  const connection = useAppStore((s) => s.connection);
  const ready = useAppStore((s) => s.ready);

  // Reads only this chat's items, compared one by one, so a delta in another chat does not
  // re-render this one.
  const items = useAppStore(
    useShallow((s) => {
      const ids = botId === null ? EMPTY.ids : (s.chats[botId]?.ids ?? EMPTY.ids);
      const out: Item[] = [];
      for (const id of ids) {
        const item = s.items[id];
        if (item !== undefined && inMainChat(item)) out.push(item);
      }
      return out;
    }),
  );

  const load = useCallback(
    async (before?: string) => {
      if (botId === null) return;
      const { chatPatch, history } = useAppStore.getState();
      chatPatch(botId, { loading: true, error: null });
      try {
        const page = await call("chat.history", {
          botId,
          limit: PAGE,
          ...(before === undefined ? {} : { before }),
        });
        history(botId, page, before !== undefined);
      } catch (error) {
        chatPatch(botId, {
          loading: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
    [botId],
  );

  const needsLoad = shouldLoadHistory({ botId, ready, connection, chat });
  useEffect(() => {
    if (needsLoad) void load();
  }, [needsLoad, load]);

  // The oldest item loaded, shown or not. A page of only a helper's items still moves it.
  const firstId = chat.ids[0];
  const actions = useMemo(
    () => ({
      loadOlder: () => (firstId === undefined ? Promise.resolve() : load(firstId)),
      /** Pass the draft's `clientId` (see `clientIdFor`) so a retry cannot send twice. */
      send: (
        text: string,
        options: {
          clientId?: string;
          sendNow?: boolean;
          mentions?: string[];
          /** "Ask once" (T33): a one-off helper on this model answers instead of the bot. */
          once?: { connectionId: string; model?: string; effort?: string; costAllowed?: boolean };
          /** Ids of uploaded attachments (T37). */
          attachments?: string[];
        } = {},
      ) => {
        if (botId === null) return Promise.reject(new Error("No bot is open."));
        const { clientId: id, ...rest } = options;
        return call("chat.send", { botId, text, clientId: id ?? clientId(), ...rest });
      },
      /** Loads the newest page again after an error. */
      retry: () => load(),
      stop: () =>
        botId === null ? Promise.resolve({ ok: true as const }) : call("chat.stop", { botId }),
      markRead: (read = true) =>
        botId === null
          ? Promise.resolve({ ok: true as const })
          : call("chat.markRead", { botId, read }),
    }),
    [botId, firstId, load],
  );

  return {
    items,
    loaded: chat.loaded,
    loading: chat.loading,
    hasMore: chat.hasMore,
    error: chat.error,
    ...actions,
  };
}
