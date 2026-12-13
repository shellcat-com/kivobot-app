import { routinesOf } from "@kivobot/core/scheduler";
import type { HandlerMap } from "./types";

// routines.*: the Routines tab lists, creates, edits, deletes, and runs a bot's routines
// (master plan 4.10). `routinesOf` is the same service the bot's `routine_*` tools use, so a
// routine saved here is checked the same way. `CoreError` becomes the RPC error of the same
// code. The scheduler itself is started in `server.ts`.

export const handlers: HandlerMap = {
  "routines.list": (params, ctx) => ({
    routines: routinesOf(ctx.runtime).service.list(params.botId),
  }),
  "routines.create": (params, ctx) => {
    const { botId, ...fields } = params;
    return routinesOf(ctx.runtime).service.create(botId, fields);
  },
  "routines.update": (params, ctx) => {
    const { id, ...patch } = params;
    return routinesOf(ctx.runtime).service.update(id, patch);
  },
  "routines.delete": (params, ctx) => {
    routinesOf(ctx.runtime).service.delete(params.id);
    return { ok: true };
  },
  "routines.runNow": (params, ctx) => {
    routinesOf(ctx.runtime).service.runNow(params.id);
    return { ok: true };
  },
  "routines.history": (params, ctx) => ({
    runs: routinesOf(ctx.runtime).service.history(params.routineId),
  }),
};
