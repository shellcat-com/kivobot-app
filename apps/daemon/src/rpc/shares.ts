import { sharesOf } from "@kivobot/core/shares";
import type { HandlerMap } from "./types";

// shares.*: the grants that let one bot read another bot's chat (master plan 4.18).

export const handlers: HandlerMap = {
  "shares.list": (params, ctx) => ({ grants: sharesOf(ctx.runtime).service.list(params.botId) }),
  "shares.revoke": (params, ctx) => {
    sharesOf(ctx.runtime).service.revoke(params.id);
    return { ok: true };
  },
};
