import { type UpdateService, updatesOf } from "../updates";
import { type HandlerMap, type RpcContext, RpcFailure } from "./types";

// updates.*: the Updates dialog (M2, T51, ADR 0024). `updates.start` is the only way an
// update runs, and only the page's Update and Update all buttons call it.

function serviceOf(ctx: RpcContext): UpdateService {
  const service = updatesOf(ctx.runtime);
  if (!service) throw new RpcFailure("not_implemented", "This is not available yet.");
  return service;
}

export const handlers: HandlerMap = {
  "updates.list": (_params, ctx) => serviceOf(ctx).list(),
  "updates.check": (_params, ctx) => serviceOf(ctx).check(),
  "updates.start": (p, ctx) => serviceOf(ctx).begin(p.ids, p.stopRunning),
  "updates.cancel": (p, ctx) => {
    serviceOf(ctx).cancel(p.jobId);
    return { ok: true };
  },
};
