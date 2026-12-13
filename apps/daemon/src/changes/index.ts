import type { RpcMethod } from "@kivobot/contracts";
import type { Runtime } from "@kivobot/core";
import { connectionsOf } from "../rpc/connections";
import type { Handler, RpcContext } from "../rpc/types";
import { BOT_FIELDS, type BotField, ChangeLog, pick, routineFields, same } from "./log";

// Undo for KivoBot actions (M2, T39). `recordChanges` wraps the handlers of the actions that
// get Undo: it reads what is there before, lets the handler run, and stores the change.

export { BOT_FIELDS, ChangeLog, type ChangeRecord, type ProviderPort } from "./log";

const logs = new WeakMap<Runtime, ChangeLog>();

/** The change log of a runtime, kept in its data folder. */
export function changesOf(runtime: Runtime, dataDir: string): ChangeLog {
  let log = logs.get(runtime);
  if (!log) {
    log = new ChangeLog(runtime, dataDir, () => connectionsOf(runtime));
    logs.set(runtime, log);
  }
  return log;
}

const FIELD_WORDS: Record<BotField, string> = {
  name: "name",
  avatar: "look",
  job: "job",
  instructions: "instructions",
  canAskTeam: "team setting",
  allowedAppIds: "apps",
  helpersAllowed: "helpers",
  helperConnectionIds: "helpers",
  permissionMode: "mode",
  workspacePath: "workspace folder",
  loadProjectInstructions: "project instructions setting",
};

type Wrap = (handler: Handler<RpcMethod>) => Handler<RpcMethod>;

/** A handler that also records the change it made. A failed recording never fails the call. */
function recording<M extends RpcMethod>(
  method: M,
  wrap: (
    handler: Handler<M>,
  ) => (params: Parameters<Handler<M>>[0], ctx: RpcContext, log: ChangeLog) => Promise<unknown>,
): [M, Wrap] {
  return [
    method,
    (handler) => async (params, ctx) => {
      const log = changesOf(ctx.runtime, ctx.config.dataDir);
      return (await wrap(handler as unknown as Handler<M>)(
        params as Parameters<Handler<M>>[0],
        ctx,
        log,
      )) as never;
    },
  ];
}

function safely(ctx: RpcContext, fn: () => void): void {
  try {
    fn();
  } catch (error) {
    ctx.runtime.log.warn("changes.record_failed", { message: String(error) });
  }
}

const WRAPPERS = new Map<RpcMethod, Wrap>([
  recording("bots.update", (handler) => async (params, ctx, log) => {
    const before = ctx.runtime.store.bots.get(params.id);
    const result = await handler(params, ctx);
    const fields = BOT_FIELDS.filter((f) => (params as Record<string, unknown>)[f] !== undefined);
    if (!before || fields.length === 0) return result;
    safely(ctx, () => {
      const after = ctx.runtime.store.bots.get(params.id);
      if (!after) return;
      const was = pick(before, fields);
      const now = pick(after, fields);
      const changed = fields.filter((f) => !same(was[f], now[f]));
      if (changed.length === 0) return;
      const words = [...new Set(changed.map((f) => FIELD_WORDS[f]))];
      const title =
        changed.length === 1 && changed[0] === "name"
          ? `Renamed ${before.name} to ${after.name}`
          : words.length === 1
            ? `Changed ${after.name}'s ${words[0]}`
            : `Changed ${after.name}'s settings`;
      log.record("bot_settings", after.id, title, {
        kind: "bot_settings",
        before: pick(before, changed),
        after: pick(after, changed),
      });
    });
    return result;
  }),

  recording("memory.set", (handler) => async (params, ctx, log) => {
    const botId = params.scope === "bot" ? (params.botId ?? null) : null;
    let before: string | null = null;
    safely(ctx, () => {
      before = log.memoryNow(params.scope, botId);
    });
    const result = await handler(params, ctx);
    if (before === params.content) return result;
    safely(ctx, () => {
      const bot = botId ? ctx.runtime.store.bots.get(botId) : null;
      const title = bot ? `Edited ${bot.name}'s memory` : "Edited the memory every bot shares";
      log.record("memory", botId, title, {
        kind: "memory",
        scope: params.scope,
        before,
        after: params.content,
      });
    });
    return result;
  }),

  recording("routines.create", (handler) => async (params, ctx, log) => {
    const routine = await handler(params, ctx);
    safely(ctx, () => {
      const bot = ctx.runtime.store.bots.get(routine.botId);
      log.record(
        "routine_created",
        routine.botId,
        `Made the routine "${routine.name}"${bot ? ` for ${bot.name}` : ""}`,
        { kind: "routine_created", routineId: routine.id, after: routineFields(routine) },
      );
    });
    return routine;
  }),

  recording("routines.update", (handler) => async (params, ctx, log) => {
    const before = ctx.runtime.store.routines.get(params.id);
    const routine = await handler(params, ctx);
    if (!before) return routine;
    safely(ctx, () => {
      const was = routineFields(before);
      const now = routineFields(routine);
      if (same(was, now)) return;
      const onlySwitch = same({ ...was, enabled: now.enabled }, now);
      const title = onlySwitch
        ? `Turned ${now.enabled ? "on" : "off"} the routine "${routine.name}"`
        : `Changed the routine "${routine.name}"`;
      log.record("routine_changed", routine.botId, title, {
        kind: "routine_changed",
        routineId: routine.id,
        before: was,
        after: now,
      });
    });
    return routine;
  }),

  recording("routines.delete", (handler) => async (params, ctx, log) => {
    const before = ctx.runtime.store.routines.get(params.id);
    const result = await handler(params, ctx);
    if (!before) return result;
    safely(ctx, () => {
      const { createdAt: _c, updatedAt: _u, ...routine } = before;
      log.record("routine_deleted", before.botId, `Deleted the routine "${before.name}"`, {
        kind: "routine_deleted",
        routine,
      });
    });
    return result;
  }),

  recording("connections.remove", (handler) => async (params, ctx, log) => {
    const before = ctx.runtime.store.connections.get(params.connectionId);
    const result = await handler(params, ctx);
    if (!before) return result;
    safely(ctx, () => {
      log.record(
        "connection_removed",
        null,
        `Removed ${before.displayName ?? before.label} from Providers`,
        { kind: "connection_removed", connection: before },
      );
    });
    return result;
  }),
]);

/** Wraps the handlers of the actions that get Undo. Others pass through. */
export function recordChanges(
  handlers: Map<RpcMethod, Handler<RpcMethod>>,
): Map<RpcMethod, Handler<RpcMethod>> {
  const out = new Map(handlers);
  for (const [method, wrap] of WRAPPERS) {
    const handler = out.get(method);
    if (handler) out.set(method, wrap(handler));
  }
  return out;
}
