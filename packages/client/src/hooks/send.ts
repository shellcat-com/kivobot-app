import { clientId } from "../client/rpc";

/**
 * A message on its way to the daemon. Its client id stays with the draft until the daemon
 * acknowledges the send, so a retry after a timeout sends the same id and the daemon makes
 * one message, not two (`chat.send` is idempotent on `clientId`).
 */
export interface PendingSend {
  text: string;
  clientId: string;
  /** Where it went: null for the bot, or an "Ask once" target's key (T33). */
  target?: string | null;
}

/**
 * The pending id when this is the same message to the same place, otherwise a new one. A
 * retry that now goes elsewhere (the "Ask once" chip was set, changed, or removed) is a new
 * message, so the daemon never answers it with the earlier one.
 */
export function clientIdFor(
  pending: PendingSend | null,
  text: string,
  make: () => string = clientId,
  target: string | null = null,
): string {
  return pending !== null && pending.text === text && (pending.target ?? null) === target
    ? pending.clientId
    : make();
}
