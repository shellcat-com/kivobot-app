import { workflowsOf } from "@kivobot/core/workflows";
import type { HandlerMap } from "./types";

// workflows.* (M2, T43): saved chains of bot steps and review steps. The service, its runs,
// and its review cards are in `@kivobot/core/workflows`; `server.ts` starts it. A schedule
// is a routine of the first step's bot. `CoreError` becomes the RPC error of the same code.

export const handlers: HandlerMap = {
  "workflows.list": (_params, ctx) => ({ workflows: workflowsOf(ctx.runtime).service.list() }),
  "workflows.save": (params, ctx) => workflowsOf(ctx.runtime).service.save(params),
  "workflows.delete": (params, ctx) => {
    workflowsOf(ctx.runtime).service.delete(params.id);
    return { ok: true };
  },
  "workflows.run": (params, ctx) => workflowsOf(ctx.runtime).service.run(params.id),
  "workflows.stop": (params, ctx) => workflowsOf(ctx.runtime).service.stop(params.id),
  "workflows.runs": (params, ctx) => ({
    runs: workflowsOf(ctx.runtime).service.runs({
      ...(params.workflowId === undefined ? {} : { workflowId: params.workflowId }),
      ...(params.limit === undefined ? {} : { limit: params.limit }),
    }),
  }),
  "workflows.review": (params, ctx) =>
    workflowsOf(ctx.runtime).service.review(params.itemId, params.response, params.note),
  "workflows.setSchedule": (params, ctx) =>
    workflowsOf(ctx.runtime).service.setSchedule(params.id, params.schedule, {
      ...(params.enabled === undefined ? {} : { enabled: params.enabled }),
      ...(params.missedPolicy === undefined ? {} : { missedPolicy: params.missedPolicy }),
    }),
};
