import type { HandlerMap } from "./types";

// rules.*: the permission rules that Always allow saved (master plan 4.6).

export const handlers: HandlerMap = {
  "rules.list": (params, ctx) => ({ rules: ctx.runtime.orchestrator.listRules(params.botId) }),
  "rules.delete": (params, ctx) => {
    ctx.runtime.orchestrator.deleteRule(params.id);
    return { ok: true };
  },
};
