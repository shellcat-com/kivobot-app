import { exportChat, handoffOf } from "@kivobot/core/handoff";
import { toRun } from "@kivobot/core/ports";
import { handlers as bots } from "./bots";
import { type HandlerMap, RpcFailure } from "./types";

// chat.handOff and chat.export (master plan 4.18).

export const handlers: HandlerMap = {
  "chat.handOff": async (params, ctx) => {
    if (!ctx.store.bots.get(params.fromBotId)) {
      throw new RpcFailure("not_found", "The bot to hand off from was not found.");
    }
    let toBotId = params.toBotId;
    if (params.newBot) {
      // "New bot…" in the dialog: the bot is made the way bots.create makes it, folders included.
      const create = bots["bots.create"];
      if (!create) throw new RpcFailure("internal", "Bots cannot be created right now.");
      toBotId = (await create(params.newBot, ctx)).id;
    }
    if (!toBotId) throw new RpcFailure("invalid", "Pick a bot to hand off to.");
    const run = handoffOf(ctx.runtime).service.handOff({
      fromBotId: params.fromBotId,
      toBotId,
      note: params.note,
      include: params.include,
      // T41: from a group chat.
      ...(params.fromGroupId ? { fromGroupId: params.fromGroupId } : {}),
    });
    return toRun(run);
  },
  "chat.export": (params, ctx) => ({
    markdown: exportChat(ctx.store, params.botId, params.part, ctx.runtime.settings().timeZone),
  }),
};
