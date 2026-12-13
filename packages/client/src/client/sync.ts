import { PROTOCOL_VERSION } from "@kivobot/contracts";
import { useAppStore } from "../state/store";
import { emitLive } from "./live";
import { setSocket } from "./rpc";
import { KivoSocket, RequestError, type SocketOptions } from "./socket";

// Keeps the store in step with the daemon.
// First connect, or after `resync_required`: snapshot, then subscribe from its lastSeq.
// A reconnect: subscribe from the last seq the client applied. The daemon replays what was
// missed, then sends the exact text of any streaming reply, and the live deltas continue.

/** The browser page's own /ws address. */
function pageSocketUrl(): string {
  if (typeof window === "undefined" || !window.location) {
    throw new Error("startSync requires options.url outside a browser.");
  }
  const scheme = window.location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${window.location.host}/ws`;
}

export interface SyncOptions {
  url?: string;
  socketOptions?: SocketOptions;
  /** Called when the daemon's protocol version differs from PROTOCOL_VERSION. */
  onProtocolMismatch?: (expected: number, received: number) => void;
}

export function startSync(options: SyncOptions = {}): KivoSocket {
  const store = useAppStore.getState;
  let busy: Promise<void> | null = null;

  const fullSync = async () => {
    const snap = await socket.request("app.snapshot", {});
    store().staleChats();
    store().snapshot(snap);
    await socket.request("app.subscribe", { sinceSeq: snap.lastSeq });
  };

  const resubscribe = async () => {
    try {
      await socket.request("app.subscribe", { sinceSeq: store().lastSeq });
    } catch (error) {
      if (error instanceof RequestError && error.error.code === "resync_required") await fullSync();
      else throw error;
    }
  };

  // A sync that fails drops this connection and reconnects. It never stops the socket.
  const retry = () => socket.reconnect();

  const socket = new KivoSocket(
    options.url ?? pageSocketUrl(),
    {
      hello(frame) {
        if (frame.protocol !== PROTOCOL_VERSION) {
          if (options.onProtocolMismatch) {
            options.onProtocolMismatch(PROTOCOL_VERSION, frame.protocol);
          } else if (typeof window !== "undefined" && window.location) {
            window.location.reload();
          }
          return;
        }
        // A daemon whose log is behind the client has lost data or been replaced: start over.
        const behind = frame.lastSeq < store().lastSeq;
        const run = !store().ready || behind ? fullSync : resubscribe;
        busy = run()
          .catch(retry)
          .finally(() => {
            busy = null;
          });
      },
      event(seq, event) {
        const state = store();
        if (state.ready && seq > state.lastSeq + 1) {
          // A gap means a frame was lost. Ask again from what the client holds; the replay
          // brings this event too.
          if (!busy) {
            busy = resubscribe()
              .catch(retry)
              .finally(() => {
                busy = null;
              });
          }
          return;
        }
        state.event(seq, event);
      },
      live(event) {
        store().live(event);
        emitLive(event);
      },
      status(status) {
        store().setConnection(status);
      },
    },
    options.socketOptions,
  );
  setSocket(socket);
  socket.connect();
  return socket;
}
