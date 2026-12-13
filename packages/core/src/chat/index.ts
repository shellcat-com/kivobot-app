import type { Item } from "@kivobot/contracts";
import { notFound } from "../errors";
import type { Emit } from "../events";
import { type CoreStore, toApproval, toQuestion } from "../ports";

/**
 * One page of a bot's chat, oldest first. A helper's items are left out, except its
 * approval and question cards (master plan 6.1 and 6.2).
 */
export function chatHistory(
  store: CoreStore,
  query: { botId: string; before?: string; limit: number },
): { items: Item[]; hasMore: boolean } {
  if (!store.bots.get(query.botId)) throw notFound("That bot");
  return store.items.history(query.botId, {
    limit: query.limit,
    mainChatOnly: true,
    ...(query.before === undefined ? {} : { before: query.before }),
  });
}

/**
 * Sends the decided approval and question cards of one history page again, as
 * `approval.updated` and `question.updated`. The snapshot holds only the cards that still
 * wait, so after a reload the page has an answered card's item and not its record. Without
 * the record the chat cannot say what was decided. Returns how many it sent.
 */
export function resendDecidedCards(store: CoreStore, emit: Emit, items: readonly Item[]): number {
  let sent = 0;
  for (const item of items) {
    if (item.kind === "approval") {
      const record = store.approvals.get(item.approvalId);
      if (!record || record.status === "pending") continue;
      emit({ type: "approval.updated", approval: toApproval(record) });
      sent++;
    } else if (item.kind === "question") {
      const record = store.questions.get(item.questionId);
      if (!record || record.status === "pending") continue;
      emit({ type: "question.updated", question: toQuestion(record) });
      sent++;
    }
  }
  return sent;
}
