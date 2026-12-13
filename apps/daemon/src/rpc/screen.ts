import { ScreenError, type ScreenManager } from "@kivobot/screen";
import { screenOf } from "../screen";
import { type HandlerMap, type RpcContext, RpcFailure } from "./types";

// screen.* (M2, T42): the Screen tab. Status and the bot's switch, frames while the tab is
// visible, Take over and Give back, the user's input, and the sign-in window.

function managerOf(ctx: RpcContext, botId: string): ScreenManager {
  if (!ctx.store.bots.get(botId)) throw new RpcFailure("not_found", "That bot is gone.");
  const manager = screenOf(ctx.runtime);
  if (!manager) throw new RpcFailure("not_implemented", "The browser is not available yet.");
  return manager;
}

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ScreenError) throw new RpcFailure("conflict", error.message);
    throw error;
  }
}

/** One watcher key per connection, so a closed page stops its own frames. */
const connectionKeys = new WeakMap<AbortSignal, object>();

export const handlers: HandlerMap = {
  "screen.status": (p, ctx) => managerOf(ctx, p.botId).status(p.botId),
  "screen.update": (p, ctx) => {
    const manager = managerOf(ctx, p.botId);
    return guarded(() =>
      manager.update(p.botId, {
        ...(p.enabled === undefined ? {} : { enabled: p.enabled }),
        ...(p.forgetSite === undefined ? {} : { forgetSite: p.forgetSite }),
      }),
    );
  },
  "screen.watch": (p, ctx) => {
    const manager = managerOf(ctx, p.botId);
    const signal = ctx.signal;
    if (!signal) throw new RpcFailure("invalid", "Frames need a page connection.");
    let key = connectionKeys.get(signal);
    if (!key) {
      const fresh = {};
      key = fresh;
      connectionKeys.set(signal, fresh);
      signal.addEventListener("abort", () => manager.unwatchAll(fresh), { once: true });
    }
    manager.watch(p.botId, key, p.watching);
    return { ok: true };
  },
  "screen.control": (p, ctx) => {
    const manager = managerOf(ctx, p.botId);
    return guarded(() => manager.control(p.botId, p.control));
  },
  "screen.input": async (p, ctx) => {
    const manager = managerOf(ctx, p.botId);
    await guarded(() => manager.input(p.botId, p.input));
    return { ok: true };
  },
  "screen.openWindow": (p, ctx) => {
    const manager = managerOf(ctx, p.botId);
    return guarded(() => manager.openWindow(p.botId));
  },
  "screen.close": (p, ctx) => {
    const manager = managerOf(ctx, p.botId);
    return guarded(() => manager.close(p.botId));
  },
};
