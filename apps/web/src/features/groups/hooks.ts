import type { Group, Item, RpcParams } from "@kivobot/contracts";
import { useCallback, useEffect, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { call, clientId } from "../../client/rpc";
import { inMainChat, shouldLoadHistory, useAppStore } from "../../hooks";
import { emptyChat, groupChatKey } from "../../state/types";

// Reading group chats from the page's store, and the actions on them (M2, T41). A group's
// chat lives in `chats` under `group:<id>`, so live items land there by themselves.

const PAGE = 100;
const EMPTY = emptyChat();

export function useGroups(): { groups: Group[]; byId: Record<string, Group> } {
  const byId = useAppStore((s) => s.groups);
  const groups = useMemo(() => Object.values(byId), [byId]);
  return { groups, byId };
}

export function useGroup(id: string | null): Group | null {
  return useAppStore((s) => (id === null ? null : (s.groups[id] ?? null)));
}

export const groupActions = {
  create: (params: RpcParams<"groups.create">) => call("groups.create", params),
  update: (params: RpcParams<"groups.update">) => call("groups.update", params),
  remove: (id: string) => call("groups.delete", { id }),
  stop: (groupId: string) => call("groups.stop", { groupId }),
  markRead: (groupId: string, read = true) => call("groups.markRead", { groupId, read }),
  exportAll: (groupId: string) => call("groups.export", { groupId, part: "all" }),
  /** The chat as Markdown and JSON in a zip (T46), for the page to save. */
  exportZip: (groupId: string) => call("data.exportGroup", { groupId }),
};

/**
 * One group's chat: its items oldest first, loading, and send. The newest page loads when
 * the chat is first shown, and again after a full resync, as a bot's chat does.
 */
export function useGroupChat(groupId: string) {
  const key = groupChatKey(groupId);
  const chat = useAppStore((s) => s.chats[key]) ?? EMPTY;
  const connection = useAppStore((s) => s.connection);
  const ready = useAppStore((s) => s.ready);
  const items = useAppStore(
    useShallow((s) => {
      const out: Item[] = [];
      for (const id of s.chats[key]?.ids ?? EMPTY.ids) {
        const item = s.items[id];
        if (item !== undefined && inMainChat(item)) out.push(item);
      }
      return out;
    }),
  );

  const load = useCallback(
    async (before?: string) => {
      const { chatPatch, history } = useAppStore.getState();
      chatPatch(key, { loading: true, error: null });
      try {
        const page = await call("groups.history", {
          groupId,
          limit: PAGE,
          ...(before === undefined ? {} : { before }),
        });
        history(key, page, before !== undefined);
      } catch (error) {
        chatPatch(key, {
          loading: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
    [groupId, key],
  );

  const needsLoad = shouldLoadHistory({ botId: key, ready, connection, chat });
  useEffect(() => {
    if (needsLoad) void load();
  }, [needsLoad, load]);

  const firstId = chat.ids[0];
  const actions = useMemo(
    () => ({
      loadOlder: () => (firstId === undefined ? Promise.resolve() : load(firstId)),
      retry: () => load(),
      /** Pass the draft's `clientId` so a retry cannot send twice. */
      send: (text: string, options: { clientId?: string; mentions?: string[] } = {}) =>
        call("chat.send", {
          groupId,
          text,
          clientId: options.clientId ?? clientId(),
          ...(options.mentions?.length ? { mentions: options.mentions } : {}),
        }),
      stop: () => call("groups.stop", { groupId }),
      markRead: (read = true) => call("groups.markRead", { groupId, read }),
    }),
    [groupId, firstId, load],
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
