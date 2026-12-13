// @kivobot/core/approvals: the approval broker (master plan 4.6). The run lifecycle
// (`@kivobot/core/runs`) drives it. Tools reach cards through the orchestrator's
// `openToolApproval` and `openToolQuestion`.

export {
  ApprovalBroker,
  type ApprovalSpec,
  type BrokerDeps,
  type CardKind,
  type CardOutcome,
  type OpenCard,
  type QuestionSpec,
} from "./broker";
