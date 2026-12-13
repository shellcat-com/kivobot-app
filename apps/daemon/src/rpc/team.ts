import { listExchanges } from "@kivobot/core/team";
import type { HandlerMap } from "./types";

// team.log: who asked whom, newest first (master plan 4.9).

export const handlers: HandlerMap = {
  "team.log": (params, ctx) => ({ exchanges: listExchanges(ctx.runtime.store, params.botId) }),
};
