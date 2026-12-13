import { billingLabelFor } from "@kivobot/connections";
import type { Runtime } from "@kivobot/core";
import { attachHelpers, detachHelpers, type HelperService } from "@kivobot/core/helpers";
import { toRun } from "@kivobot/core/ports";
import { connectionsOf } from "./connections";
import { type HandlerMap, RpcFailure } from "./types";

// helpers.review: a second opinion on one bot message (master plan 4.20), and the daemon's
// wiring of the helper service. `startHelpers(runtime)` attaches the service with T10's model
// lists and billing labels; the bot's helper tools reach the same service through
// `helpersOf(runtime)`.

/**
 * Attaches the helper service to the daemon's runtime. Call it after `attachConnections` and
 * before `runtime.start()`. The same service every time.
 */
export function startHelpers(runtime: Runtime): HelperService {
  return attachHelpers(runtime, {
    models: {
      list: (connectionId) => requireConnections(runtime).listModels(connectionId),
      shortList: (connectionId, search) =>
        requireConnections(runtime).shortModelList(connectionId, search),
      billing: (connection, model) => billingLabelFor(connection, model),
    },
  });
}

/** Detaches the helper service when the daemon stops. */
export function stopHelpers(runtime: Runtime): void {
  detachHelpers(runtime);
}

function requireConnections(runtime: Runtime) {
  const service = connectionsOf(runtime);
  if (!service) throw new RpcFailure("not_implemented", "Model lists are not available yet.");
  return service;
}

export const handlers: HandlerMap = {
  "helpers.review": async (params, ctx) =>
    toRun(
      await startHelpers(ctx.runtime).review(
        params.itemId,
        params.connectionId,
        params.model,
        params.effort,
      ),
    ),
};
