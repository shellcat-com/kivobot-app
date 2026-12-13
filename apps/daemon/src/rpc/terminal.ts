import { serviceOf } from "./connections";
import type { HandlerMap } from "./types";

// terminal.*: the sign-in terminal. `connections.signIn` opens it. The bytes typed here go to
// the engine's sign-in command and are never logged or stored (master plan 7.2).

export const handlers: HandlerMap = {
  "terminal.input": (p, ctx) => {
    serviceOf(ctx).terminals.input(p.terminalId, p.data);
    return { ok: true };
  },
  "terminal.resize": (p, ctx) => {
    serviceOf(ctx).terminals.resize(p.terminalId, p.cols, p.rows);
    return { ok: true };
  },
  "terminal.close": async (p, ctx) => {
    await serviceOf(ctx).terminals.close(p.terminalId);
    return { ok: true };
  },
};
