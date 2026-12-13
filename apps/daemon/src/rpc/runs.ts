import { toRun } from "@kivobot/core/ports";
import { listBoard } from "@kivobot/core/runs";
import { type HandlerMap, RpcFailure } from "./types";

// runs.*: one run with its items and helper runs, the team board list, run again, and stop.

export const handlers: HandlerMap = {
  "runs.get": (params, ctx) => {
    const record = ctx.store.runs.get(params.id);
    if (!record) throw new RpcFailure("not_found", "That run was not found.");
    return {
      run: toRun(record),
      items: ctx.store.items.listForRun(record.id),
      helperRuns: ctx.store.runs.listChildren(record.id).map(toRun),
    };
  },
  "runs.list": (params, ctx) => ({
    runs: listBoard(ctx.store, {
      limit: params.limit,
      now: ctx.runtime.clock.now(),
      timeZone: ctx.runtime.settings().timeZone,
      ...(params.since === undefined ? {} : { since: params.since }),
    }),
  }),
  "runs.runAgain": (params, ctx) => toRun(ctx.runtime.orchestrator.runAgain(params.id)),
  "runs.stop": (params, ctx) => {
    if (!ctx.store.runs.get(params.id))
      throw new RpcFailure("not_found", "That run was not found.");
    ctx.runtime.orchestrator.stopRun(params.id);
    return { ok: true };
  },
};
