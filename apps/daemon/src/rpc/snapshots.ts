import { attachmentsOf, SnapshotBusyError, SnapshotUnsupportedError } from "../attachments";
import { type HandlerMap, RpcFailure } from "./types";

// snapshots.capture (T37): the user picks a window and the picture joins the bot's draft.

export const handlers: HandlerMap = {
  "snapshots.capture": async (params, ctx) => {
    if (!ctx.store.bots.get(params.botId)) throw new RpcFailure("not_found", "That bot is gone.");
    const services = attachmentsOf(ctx.runtime);
    if (!services) throw new RpcFailure("not_implemented", "Snapshots are not available yet.");
    try {
      return await services.snapshots.capture(params.botId, ctx.signal);
    } catch (error) {
      if (error instanceof SnapshotBusyError) throw new RpcFailure("conflict", error.message);
      if (error instanceof SnapshotUnsupportedError) {
        throw new RpcFailure("not_implemented", error.message);
      }
      throw error;
    }
  },
};
