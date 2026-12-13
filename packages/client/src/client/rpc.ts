import type { RpcMethod, RpcParams, RpcResult } from "@kivobot/contracts";
import type { KivoSocket } from "./socket";

// One socket for the page. Views reach the daemon through the hooks, which call `call`.

let socket: KivoSocket | null = null;

export function setSocket(next: KivoSocket | null): void {
  socket = next;
}

export function call<M extends RpcMethod>(
  method: M,
  params: RpcParams<M>,
  options: { timeoutMs?: number } = {},
): Promise<RpcResult<M>> {
  if (!socket) return Promise.reject(new Error("KivoBot is not connected yet."));
  return socket.request(method, params, options);
}

/** A client id for `chat.send`, so a retried send makes one message. */
export function clientId(): string {
  return crypto.randomUUID();
}
