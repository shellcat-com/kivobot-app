import type { Bot } from "@kivobot/contracts";
import { create } from "zustand";

// The "Back from snooze" mark (master plan 4.19). The daemon ends a snooze by itself when its
// time comes, when the bot needs the user, or when a run fails. This page notices a bot whose
// `snoozedUntil` went from a time to null without the user waking it here, and marks its row
// until the user opens that bot or snoozes it again.

interface Woken {
  ids: Record<string, true>;
  /** Wakes this page asked for (Wake now, Undo): those get no mark. */
  userWakes: Record<string, true>;
  mark(id: string): void;
  clear(id: string): void;
  expectUserWake(id: string): void;
  forgetUserWake(id: string): void;
}

export const useWoken = create<Woken>()((set) => ({
  ids: {},
  userWakes: {},
  mark: (id) => set((s) => ({ ids: { ...s.ids, [id]: true } })),
  clear: (id) =>
    set((s) => {
      if (!s.ids[id]) return s;
      const { [id]: _gone, ...ids } = s.ids;
      return { ids };
    }),
  expectUserWake: (id) => set((s) => ({ userWakes: { ...s.userWakes, [id]: true } })),
  forgetUserWake: (id) =>
    set((s) => {
      if (!s.userWakes[id]) return s;
      const { [id]: _gone, ...userWakes } = s.userWakes;
      return { userWakes };
    }),
}));

/**
 * Runs a wake the user asked for, so it gets no mark. The daemon sends the bot's new state
 * before it answers the call, so by the time `work` settles the wake has been seen. If it
 * failed or changed nothing, the expectation is dropped here: left behind, it would hide the
 * next real "Back from snooze" mark.
 */
export async function asUserWake<T>(id: string, work: () => Promise<T>): Promise<T> {
  useWoken.getState().expectUserWake(id);
  try {
    return await work();
  } finally {
    useWoken.getState().forgetUserWake(id);
  }
}

/** Ids of bots that woke between two snapshots of the bot map. */
export function wokenBetween(before: Record<string, Bot>, after: Record<string, Bot>): string[] {
  const out: string[] = [];
  for (const [id, bot] of Object.entries(after)) {
    const was = before[id];
    if (was && was.snoozedUntil !== null && bot.snoozedUntil === null) out.push(id);
  }
  return out;
}

/** Applies one change of the bot map: marks bots that woke by themselves. */
export function noteWakes(before: Record<string, Bot>, after: Record<string, Bot>): void {
  const state = useWoken.getState();
  for (const id of wokenBetween(before, after)) {
    if (state.userWakes[id]) {
      useWoken.setState((s) => {
        const { [id]: _done, ...userWakes } = s.userWakes;
        return { userWakes };
      });
    } else {
      state.mark(id);
    }
  }
  // A bot snoozed again loses the mark.
  for (const [id, bot] of Object.entries(after)) {
    if (bot.snoozedUntil !== null && state.ids[id]) state.clear(id);
  }
}

export function useIsWoken(id: string): boolean {
  return useWoken((s) => s.ids[id] === true);
}
