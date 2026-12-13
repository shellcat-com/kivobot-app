import type { ErrorCode, RpcMethod, RpcParams, RpcResult } from "@kivobot/contracts";
import type { Runtime } from "@kivobot/core";
import type { Store } from "@kivobot/store";
import type { DaemonConfig } from "../config";
import type { TokenIssuer } from "../tokens";

/** What a handler can reach. One context per WebSocket connection. */
export interface RpcContext {
  runtime: Runtime;
  store: Store;
  config: DaemonConfig;
  tokens: TokenIssuer;
  /** Aborts when this connection closes, for calls that wait on the user (T37 snapshots). */
  signal?: AbortSignal;
  /** Replays stored events to this connection and subscribes it (`app.subscribe`). */
  subscribe(sinceSeq: number): { replayed: number; lastSeq: number };
}

export type Handler<M extends RpcMethod> = (
  params: RpcParams<M>,
  ctx: RpcContext,
) => RpcResult<M> | Promise<RpcResult<M>>;

/** The handlers one file provides. A file may hold methods of more than one namespace. */
export type HandlerMap = { [M in RpcMethod]?: Handler<M> };

/** A refusal with a code from the RPC table and a message for the user. */
export class RpcFailure extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "RpcFailure";
  }
}

/** A handler for a method a later task builds. */
export function notImplemented<M extends RpcMethod>(): Handler<M> {
  return () => {
    throw new RpcFailure("not_implemented", "This is not available yet.");
  };
}
