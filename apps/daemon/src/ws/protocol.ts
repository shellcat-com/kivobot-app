import type { RpcMethod } from "@kivobot/contracts";
import {
  type AppEvent,
  isRpcMethod,
  type LiveEvent,
  PROTOCOL_VERSION,
  RequestFrameSchema,
  rpcMethods,
  type ServerFrame,
} from "@kivobot/contracts";
import { CoreError } from "@kivobot/core";
import type { Logger } from "@kivobot/core/ports";
import type { ServerWebSocket } from "bun";
import type { Handler, RpcContext } from "../rpc";
import { RpcFailure } from "../rpc";

// The one WebSocket at /ws (master plan 6.2 and ADR 0007). Requests come in as `req`
// frames. Stored events go out as `evt` frames with their seq, live events as `live`.
// A connection hears events only after `app.subscribe`, which first replays what it missed.

/**
 * What one socket may hear (T54). The Mac's own page has none and hears everything. A
 * phone's socket has one: each event goes through it, and comes back whole, cut down, or
 * as null, which means it is not sent.
 */
export interface OutboundFilter {
  /**
   * A stored event. It always returns an event, never null: the page counts seq numbers,
   * so an event the socket may not see goes out as an empty marker in its place.
   */
  event(event: AppEvent): AppEvent;
  live(event: LiveEvent): LiveEvent | null;
}

export interface SocketData {
  id: number;
  subscribed: boolean;
  /** Left out for the Mac's own page. */
  filter?: OutboundFilter;
  /** True once the daemon dropped this socket. Nothing more is sent to it, replies too. */
  gone?: boolean;
}

export type Socket = ServerWebSocket<SocketData>;

export class SocketHub {
  private readonly sockets = new Set<Socket>();

  add(ws: Socket): void {
    this.sockets.add(ws);
  }

  remove(ws: Socket): void {
    this.sockets.delete(ws);
  }

  count(): number {
    return this.sockets.size;
  }

  event(seq: number, event: AppEvent): void {
    let whole: string | null = null;
    for (const ws of this.sockets) {
      if (!ws.data.subscribed || ws.data.gone) continue;
      const seen = ws.data.filter ? ws.data.filter.event(event) : event;
      if (seen === event) {
        whole ??= JSON.stringify({ t: "evt", seq, e: event } satisfies ServerFrame);
        ws.send(whole);
      } else {
        ws.send(JSON.stringify({ t: "evt", seq, e: seen } satisfies ServerFrame));
      }
    }
  }

  live(event: LiveEvent): void {
    let whole: string | null = null;
    for (const ws of this.sockets) {
      if (!ws.data.subscribed || ws.data.gone) continue;
      const seen = ws.data.filter ? ws.data.filter.live(event) : event;
      if (seen === null) continue;
      if (seen === event) {
        whole ??= JSON.stringify({ t: "live", e: event } satisfies ServerFrame);
        ws.send(whole);
      } else {
        ws.send(JSON.stringify({ t: "live", e: seen } satisfies ServerFrame));
      }
    }
  }

  closeAll(code = 1001, reason = "KivoBot is stopping"): void {
    for (const ws of this.sockets) ws.close(code, reason);
  }
}

/** Sends one frame, unless the daemon already dropped this socket. */
export function send(ws: Socket, frame: ServerFrame): void {
  if (ws.data.gone) return;
  ws.send(JSON.stringify(frame));
}

/** One stored event to one socket, through its filter: the replay of `app.subscribe`. */
export function sendEvent(ws: Socket, seq: number, event: AppEvent): void {
  send(ws, { t: "evt", seq, e: ws.data.filter ? ws.data.filter.event(event) : event });
}

/** One live event to one socket, through its filter. */
export function sendLive(ws: Socket, event: LiveEvent): void {
  const seen = ws.data.filter ? ws.data.filter.live(event) : event;
  if (seen !== null) send(ws, { t: "live", e: seen });
}

export function hello(ws: Socket, lastSeq: number): void {
  send(ws, { t: "hello", protocol: PROTOCOL_VERSION, lastSeq });
}

/** Handles one text frame from the client. */
export async function handleFrame(
  ws: Socket,
  raw: string,
  handlers: Map<RpcMethod, Handler<RpcMethod>>,
  ctx: RpcContext,
  log: Logger,
): Promise<void> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    log.warn("ws.bad_frame", { reason: "json" });
    return;
  }
  const frame = RequestFrameSchema.safeParse(json);
  if (!frame.success) {
    const id = (json as { id?: unknown })?.id;
    if (typeof id === "number" && Number.isInteger(id) && id >= 0) {
      send(ws, {
        t: "res",
        id,
        ok: false,
        e: { code: "invalid", message: "That request is not valid." },
      });
    }
    log.warn("ws.bad_frame", { reason: "shape" });
    return;
  }
  const { id, m, p } = frame.data;
  if (!isRpcMethod(m)) {
    send(ws, {
      t: "res",
      id,
      ok: false,
      e: { code: "invalid", message: `There is no method named ${m}.` },
    });
    return;
  }
  const spec = rpcMethods[m];
  const params = spec.params.safeParse(p ?? {});
  if (!params.success) {
    const issue = params.error.issues[0];
    const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    send(ws, {
      t: "res",
      id,
      ok: false,
      e: { code: "invalid", message: `${where}${issue?.message ?? "The request is not valid."}` },
    });
    return;
  }
  const handler = handlers.get(m);
  if (!handler) {
    send(ws, {
      t: "res",
      id,
      ok: false,
      e: { code: "not_implemented", message: "This is not available yet." },
    });
    return;
  }
  const started = performance.now();
  try {
    const result = await handler(params.data as never, ctx);
    const checked = spec.result.safeParse(result);
    if (!checked.success) {
      log.error("rpc.bad_result", {
        method: m,
        path: checked.error.issues[0]?.path.join(".") ?? "",
      });
      send(ws, {
        t: "res",
        id,
        ok: false,
        e: { code: "internal", message: "Something went wrong. The log has details." },
      });
      return;
    }
    send(ws, { t: "res", id, ok: true, r: checked.data });
  } catch (error) {
    if (error instanceof RpcFailure || error instanceof CoreError) {
      send(ws, { t: "res", id, ok: false, e: { code: error.code, message: error.message } });
      return;
    }
    log.error("rpc.failed", {
      method: m,
      message: error instanceof Error ? error.message : String(error),
    });
    send(ws, {
      t: "res",
      id,
      ok: false,
      e: { code: "internal", message: "Something went wrong. The log has details." },
    });
  } finally {
    const ms = Math.round(performance.now() - started);
    if (ms > 250) log.info("rpc.slow", { method: m, ms });
  }
}
