import type { Bot, NewBot, RpcParams } from "@kivobot/contracts";
import { useMemo } from "react";
import { call } from "../client/rpc";
import { useAppStore } from "../state/store";

/**
 * The daemon gives the summary 60 seconds, starting the engine included, and up to 5 more to
 * close it. The page waits well past that, so it never gives up while the daemon still switches.
 */
const SWITCH_TIMEOUT_MS = 120_000;

/** Primary bot first, then the most recent activity first. */
export function rosterOrder(a: Bot, b: Bot): number {
  if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
  const at = (bot: Bot) => bot.lastActivityAt ?? bot.createdAt;
  return at(b).localeCompare(at(a)) || a.createdAt.localeCompare(b.createdAt);
}

export function useBots() {
  const byId = useAppStore((s) => s.bots);
  const bots = useMemo(() => Object.values(byId).sort(rosterOrder), [byId]);
  return {
    bots,
    byId,
    create: (input: NewBot & { isPrimary?: boolean }) => call("bots.create", input),
    update: (params: RpcParams<"bots.update">) => call("bots.update", params),
    remove: (id: string) => call("bots.delete", { id }),
    resetConversation: (id: string) => call("bots.resetConversation", { id }),
    setConnection: (id: string, connectionId: string) =>
      call("bots.setConnection", { id, connectionId }),
    /**
     * "Switch this bot" from the model picker (T33): the current engine writes a summary
     * first, which can take up to a minute, so this call waits longer than most.
     */
    switchWithSummary: (
      id: string,
      connectionId: string,
      choice: { model: string | null; effort: string | null },
    ) =>
      call(
        "bots.setConnection",
        { id, connectionId, model: choice.model, effort: choice.effort, carrySummary: true },
        { timeoutMs: SWITCH_TIMEOUT_MS },
      ),
  };
}

export function useBot(id: string | null): Bot | null {
  return useAppStore((s) => (id === null ? null : (s.bots[id] ?? null)));
}
