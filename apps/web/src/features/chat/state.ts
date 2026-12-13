import type { Approval, Question, Run } from "@kivobot/contracts";
import { useShallow } from "zustand/react/shallow";
import { call } from "../../client/rpc";
import { useAppStore } from "../../hooks";

// Narrow selectors for the chat. Each reads one record, so a change elsewhere does not
// redraw a card. The T01 hooks (`useApprovals`, `useRun`) read whole maps; these sit beside
// them inside this feature, as the packet allows.

export function useApproval(id: string): Approval | null {
  return useAppStore((s) => s.approvals[id] ?? null);
}

export function useQuestion(id: string): Question | null {
  return useAppStore((s) => s.questions[id] ?? null);
}

export function useRunRecord(id: string | null): Run | null {
  return useAppStore((s) => (id === null ? null : (s.runs[id] ?? null)));
}

export type PendingCard = Approval | Question;

export function isQuestion(card: PendingCard): card is Question {
  return "questions" in card;
}

/**
 * The cards that wait for the user in one chat, oldest first. Ids are ULIDs, so they sort by
 * time. The records themselves are returned, so the list compares equal while nothing changes.
 */
export function usePendingCards(botId: string): PendingCard[] {
  return useAppStore(
    useShallow((s) => {
      const out: PendingCard[] = [];
      // A card of a group run waits in the group (T41); the bot's chat links to it.
      for (const a of Object.values(s.approvals))
        if (a.botId === botId && a.status === "pending" && !a.groupId) out.push(a);
      for (const q of Object.values(s.questions))
        if (q.botId === botId && q.status === "pending" && !q.groupId) out.push(q);
      return out.sort((a, b) => a.id.localeCompare(b.id));
    }),
  );
}

/** The cards that wait for the user in one group chat, oldest first (T41). */
export function useGroupPendingCards(groupId: string): PendingCard[] {
  return useAppStore(
    useShallow((s) => {
      const out: PendingCard[] = [];
      for (const a of Object.values(s.approvals))
        if (a.groupId === groupId && a.status === "pending") out.push(a);
      for (const q of Object.values(s.questions))
        if (q.groupId === groupId && q.status === "pending") out.push(q);
      return out.sort((a, b) => a.id.localeCompare(b.id));
    }),
  );
}

/** Queues the same request once more (a `card_expired` note, a failed run). */
export function runAgain(runId: string) {
  return call("runs.runAgain", { id: runId });
}

/** Removes a queued message: its run is cancelled before it starts. */
export function removeQueued(runId: string) {
  return call("runs.stop", { id: runId });
}
