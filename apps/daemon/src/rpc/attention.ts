import { attentionOf } from "@kivobot/core/attention";
import type { HandlerMap } from "./types";

// bots.snooze, bots.wake, bots.setPaused: snooze and pause for one bot (master plan 4.19).

export const handlers: HandlerMap = {
  "bots.snooze": (params, ctx) =>
    attentionOf(ctx.runtime).service.snooze(params.id, Date.parse(params.until)),
  "bots.wake": (params, ctx) => attentionOf(ctx.runtime).service.wake(params.id, "user"),
  "bots.setPaused": (params, ctx) =>
    attentionOf(ctx.runtime).service.setPaused(params.id, params.paused),
};
