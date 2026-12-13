import { MemoryLimitError, MemoryService } from "@kivobot/core/memory";
import { tildePath } from "../config";
import { type HandlerMap, type RpcContext, RpcFailure } from "./types";

// memory.*: the Memory tab reads and edits a bot's MEMORY.md and the shared USER.md
// (master plan 4.8). An edit emits `memory.updated` and is mentioned to the bot on its next
// turn. The service keeps no state of its own, so one is made per call.

function memoryOf(ctx: RpcContext): MemoryService {
  const { runtime, config } = ctx;
  return new MemoryService({
    dataDir: config.dataDir,
    store: runtime.store,
    hub: runtime.hub,
    clock: runtime.clock,
    settings: () => runtime.settings(),
    log: runtime.log,
  });
}

export const handlers: HandlerMap = {
  "memory.get": (params, ctx) => {
    const file = memoryOf(ctx).get(params.scope, params.botId ?? null);
    return { content: file.content, path: tildePath(file.path), updatedAt: file.updatedAt };
  },
  "memory.set": (params, ctx) => {
    try {
      const { updatedAt } = memoryOf(ctx).set(params.scope, params.botId ?? null, params.content, {
        kind: "user",
      });
      return { updatedAt };
    } catch (error) {
      if (error instanceof MemoryLimitError) throw new RpcFailure("invalid", error.message);
      throw error;
    }
  },
};
