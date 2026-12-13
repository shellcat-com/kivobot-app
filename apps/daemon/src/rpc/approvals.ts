import type { HandlerMap } from "./types";

// approvals.respond: Allow once, Always allow (a rule for this chat or for the bot), or Deny.

export const handlers: HandlerMap = {
  "approvals.respond": (params, ctx) =>
    ctx.runtime.orchestrator.respondApproval(
      params.id,
      params.decision,
      params.message,
      params.scope,
    ),
};
