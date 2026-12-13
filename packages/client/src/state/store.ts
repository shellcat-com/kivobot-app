import type { AppEvent, LiveEvent, Routine } from "@kivobot/contracts";
import { create } from "zustand";
import type { SocketStatus } from "../client/socket";
import {
  applyEvent,
  applyHistory,
  applyLive,
  applySnapshot,
  type HistoryPage,
  type Snapshot,
} from "./apply";
import { type AppState, type ChatState, emptyChat, emptyState } from "./types";

interface Actions {
  setConnection(status: SocketStatus): void;
  snapshot(snap: Snapshot): void;
  event(seq: number, event: AppEvent): void;
  live(event: LiveEvent): void;
  history(botId: string, page: HistoryPage, older: boolean): void;
  chatPatch(botId: string, patch: Partial<ChatState>): void;
  /** Marks every chat as stale, so the open one reloads after a resync. */
  staleChats(): void;
  dismissNotice(id: number): void;
  /** Routines from `routines.list`. Later events keep them current. */
  routinesLoaded(routines: Routine[]): void;
}

export type Store = AppState & Actions;

/** The page's one store. Views read it through the hooks in `src/hooks`. */
export const useAppStore = create<Store>()((set) => ({
  ...emptyState(),
  setConnection: (connection) => set({ connection }),
  snapshot: (snap) => set((s) => applySnapshot(s, snap)),
  event: (seq, event) => set((s) => applyEvent(s, seq, event)),
  live: (event) => set((s) => applyLive(s, event)),
  history: (botId, page, older) => set((s) => applyHistory(s, botId, page, older)),
  chatPatch: (botId, patch) =>
    set((s) => ({
      chats: { ...s.chats, [botId]: { ...(s.chats[botId] ?? emptyChat()), ...patch } },
    })),
  staleChats: () =>
    set((s) => ({
      chats: Object.fromEntries(
        Object.entries(s.chats).map(([id, c]) => [id, { ...c, loaded: false, error: null }]),
      ),
    })),
  dismissNotice: (id) => set((s) => ({ notices: s.notices.filter((n) => n.id !== id) })),
  routinesLoaded: (routines) =>
    set((s) => ({
      routines: { ...s.routines, ...Object.fromEntries(routines.map((r) => [r.id, r])) },
    })),
}));
