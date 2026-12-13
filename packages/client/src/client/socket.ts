import type {
  AppEvent,
  HelloFrame,
  LiveEvent,
  RpcError,
  RpcMethod,
  RpcParams,
  RpcResult,
  ServerFrame,
} from "@kivobot/contracts";

// The WebSocket to the daemon (master plan 6.2). It reconnects by itself. When a
// connection closes before the daemon said hello, it asks /healthz whether the daemon is
// up: if it is, the client has no valid session and needs a new launch link or pairing.

export type SocketStatus = "connecting" | "open" | "offline" | "signed_out";

export class RequestError extends Error {
  constructor(readonly error: RpcError) {
    super(error.message);
    this.name = "RequestError";
  }
}

export interface SocketHandlers {
  hello(frame: HelloFrame): void;
  event(seq: number, event: AppEvent): void;
  live(event: LiveEvent): void;
  status(status: SocketStatus): void;
}

/** Platform hooks so browsers and React Native share the same socket engine. */
export interface SocketOptions {
  /** URL checked when the socket closes before hello. Defaults to "/healthz". */
  healthzUrl?: string;
  /** Custom fetch for healthz checks (for example, pinned TLS on mobile). */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  /** Custom WebSocket factory (for example, to attach Bearer headers in React Native). */
  createWebSocket?: (url: string) => WebSocket;
}

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_BACKOFF_MS = 8_000;

export class KivoSocket {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
      promise: Promise<unknown>;
    }
  >();
  private backoff = 500;
  private stopped = false;
  private retry: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly url: string,
    private readonly handlers: SocketHandlers,
    private readonly options: SocketOptions = {},
  ) {}

  connect(): void {
    this.stopped = false;
    this.open();
  }

  /** Stops for good: no reconnect after this. */
  close(): void {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.ws?.close();
  }

  /**
   * Drops the current connection and lets the usual reconnect open a new one. Used when
   * syncing on a fresh connection fails. Does nothing after `close()`.
   */
  reconnect(): void {
    if (this.stopped) return;
    this.ws?.close();
  }

  /** `timeoutMs` is for the few calls that wait on an engine, such as a switch with a summary. */
  request<M extends RpcMethod>(
    method: M,
    params: RpcParams<M>,
    options: { timeoutMs?: number } = {},
  ): Promise<RpcResult<M>> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(
        new RequestError({ code: "internal", message: "Not connected to KivoBot. Reconnecting." }),
      );
    }
    const id = this.nextId++;
    let resolve!: (value: unknown) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<RpcResult<M>>((res, rej) => {
      resolve = res as (value: unknown) => void;
      reject = rej;
    });
    const timer = setTimeout(() => {
      this.pending.delete(id);
      reject(new RequestError({ code: "internal", message: "KivoBot did not answer in time." }));
    }, options.timeoutMs ?? REQUEST_TIMEOUT_MS);
    this.pending.set(id, { resolve, reject, timer, promise });
    ws.send(JSON.stringify({ t: "req", id, m: method, p: params }));
    return promise;
  }

  private open(): void {
    this.handlers.status("connecting");
    let greeted = false;
    const ws = this.options.createWebSocket
      ? this.options.createWebSocket(this.url)
      : new WebSocket(this.url);
    this.ws = ws;
    ws.onmessage = (message) => {
      let frame: ServerFrame;
      try {
        frame = JSON.parse(String(message.data)) as ServerFrame;
      } catch {
        return;
      }
      if (frame.t === "hello") {
        greeted = true;
        this.backoff = 500;
        this.handlers.status("open");
        this.handlers.hello(frame);
      } else if (frame.t === "evt") {
        this.handlers.event(frame.seq, frame.e);
      } else if (frame.t === "live") {
        this.handlers.live(frame.e);
      } else {
        const waiter = this.pending.get(frame.id);
        if (!waiter) return;
        this.pending.delete(frame.id);
        clearTimeout(waiter.timer);
        if (frame.ok) waiter.resolve(frame.r);
        else waiter.reject(new RequestError(frame.e));
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      for (const [id, waiter] of this.pending) {
        clearTimeout(waiter.timer);
        // A caller that waits still gets this error. One that sent and moved on does not
        // wait, and a closed connection is not its bug: the banner already says so. Mark the
        // error as handled, so the runtime does not log an unhandled rejection.
        waiter.promise.catch(() => {});
        waiter.reject(
          new RequestError({ code: "internal", message: "The connection to KivoBot closed." }),
        );
        this.pending.delete(id);
      }
      if (this.stopped) return;
      void this.afterClose(greeted);
    };
  }

  private async afterClose(greeted: boolean): Promise<void> {
    let signedOut = false;
    if (!greeted) {
      try {
        const doFetch = this.options.fetch ?? fetch;
        const res = await doFetch(this.options.healthzUrl ?? "/healthz", { cache: "no-store" });
        signedOut = res.ok;
      } catch {
        signedOut = false;
      }
    }
    // `close()` may have run while /healthz was being asked.
    if (this.stopped) return;
    this.handlers.status(signedOut ? "signed_out" : "offline");
    const wait = signedOut ? 5_000 : this.backoff;
    this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
    this.retry = setTimeout(() => {
      this.retry = null;
      if (!this.stopped) this.open();
    }, wait);
  }
}
