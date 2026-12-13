import { CoreError } from "@kivobot/core/errors";
import { spendingOf } from "@kivobot/core/spending";
import { changesOf } from "../changes";
import { checkpointsOf } from "../checkpoints";
import { type HandlerMap, type RpcContext, RpcFailure } from "./types";

// Undo and spending limits (M2, T39): checkpoints.* for a bot's files, changes.* for
// KivoBot actions, and limits.respond for the `limit_reached` card.

function checkpoints(ctx: RpcContext) {
  const service = checkpointsOf(ctx.runtime);
  if (!service) throw new RpcFailure("not_implemented", "Undo for files is not available.");
  return service;
}

/** A CoreError becomes the RPC error of the same code. */
async function guard<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof CoreError) throw new RpcFailure(error.code, error.message);
    throw error;
  }
}

export const handlers: HandlerMap = {
  "checkpoints.list": (params, ctx) => {
    if (!ctx.store.bots.get(params.botId))
      throw new RpcFailure("not_found", "That bot was not found.");
    return { checkpoints: checkpoints(ctx).list(params.botId) };
  },
  "checkpoints.preview": (params, ctx) => guard(() => checkpoints(ctx).preview(params.id)),
  "checkpoints.restore": (params, ctx) =>
    guard(() => checkpoints(ctx).restore(params.id, params.include ?? [])),
  "changes.recent": (_params, ctx) => ({
    changes: changesOf(ctx.runtime, ctx.config.dataDir).recent(),
  }),
  "changes.undo": (params, ctx) =>
    guard(() => changesOf(ctx.runtime, ctx.config.dataDir).undo(params.id)),
  "limits.respond": (params, ctx) =>
    guard(() => spendingOf(ctx.runtime).guard.respond(params.itemId, params.response)),
};
