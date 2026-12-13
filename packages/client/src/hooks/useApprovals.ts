import type { AllowScope, ApprovalDecision, QuestionAnswers } from "@kivobot/contracts";
import { useMemo } from "react";
import { call } from "../client/rpc";
import { useAppStore } from "../state/store";

/**
 * Approval and question cards. `pendingApprovals` and `pendingQuestions` are the ones that
 * wait for the user, for one bot or for all. `approval(id)` and `question(id)` look up any card.
 */
export function useApprovals(botId?: string) {
  const approvals = useAppStore((s) => s.approvals);
  const questions = useAppStore((s) => s.questions);
  const pendingApprovals = useMemo(
    () =>
      Object.values(approvals).filter(
        (a) => a.status === "pending" && (botId === undefined || a.botId === botId),
      ),
    [approvals, botId],
  );
  const pendingQuestions = useMemo(
    () =>
      Object.values(questions).filter(
        (q) => q.status === "pending" && (botId === undefined || q.botId === botId),
      ),
    [questions, botId],
  );
  return {
    pendingApprovals,
    pendingQuestions,
    approval: (id: string) => approvals[id] ?? null,
    question: (id: string) => questions[id] ?? null,
    respond: (
      id: string,
      decision: ApprovalDecision,
      options: { scope?: AllowScope; message?: string } = {},
    ) => call("approvals.respond", { id, decision, ...options }),
    answer: (id: string, answers: QuestionAnswers) => call("questions.answer", { id, answers }),
  };
}
