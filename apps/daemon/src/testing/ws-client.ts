import type {
  AppEvent,
  LiveEvent,
  RpcError,
  RpcMethod,
  RpcParams,
  RpcResult,
  ServerFrame,
} from "@kivobot/contracts";

// A WebSocket client for the daemon's integration tests. It speaks the protocol of master
// plan 6.2 and keeps every frame it receives.

export class RpcError_ extends Error {
  constructor(readonly error: RpcError) {
    super(`${error.code}: ${error.message}`);
  }
}

export class TestClient {
  readonly events: Array<{ seq: number; e: AppEvent }> = [];
  readonly live: LiveEvent[] = [];
  hello: { protocol: number; lastSeq: number } | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  private constructor(private readonly ws: WebSocket) {}

  static async connect(
    origin: string,
    cookie: string,
    headers: Record<string, string> = {},
  ): Promise<TestClient> {
    const url = `${origin.replace("http", "ws")}/ws`;
    const ws = new WebSocket(url, {
      headers: { origin, cookie, ...headers },
    } as unknown as string[]);
    const client = new TestClient(ws);
    ws.addEventListener("message", (msg) =>
      client.onFrame(JSON.parse(String(msg.data)) as ServerFrame),
    );
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener("error", () => reject(new Error("WebSocket refused")), { once: true });
    });
    await client.until(() => client.hello !== null);
    return client;
  }

  request<M extends RpcMethod>(m: M, p: RpcParams<M>): Promise<RpcResult<M>> {
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ t: "req", id, m, p }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    });
  }

  /** Raw frame, for malformed requests. */
  sendRaw(text: string): void {
    this.ws.send(text);
  }

  async until(check: () => boolean, ms = 5_000): Promise<void> {
    const start = Date.now();
    while (!check()) {
      if (Date.now() - start > ms) throw new Error("timed out waiting");
      await Bun.sleep(5);
    }
  }

  close(): void {
    this.ws.close();
  }

  private onFrame(frame: ServerFrame): void {
    if (frame.t === "hello") this.hello = { protocol: frame.protocol, lastSeq: frame.lastSeq };
    else if (frame.t === "evt") this.events.push({ seq: frame.seq, e: frame.e });
    else if (frame.t === "live") this.live.push(frame.e);
    else {
      const waiter = this.pending.get(frame.id);
      if (!waiter) return;
      this.pending.delete(frame.id);
      if (frame.ok) waiter.resolve(frame.r);
      else waiter.reject(new RpcError_(frame.e));
    }
  }
}

/** Trades a launch address's key for the session cookie. */
export async function signIn(launchUrl: string): Promise<string> {
  const url = new URL(launchUrl);
  const key = url.hash.replace("#k=", "");
  const res = await fetch(`${url.origin}/auth/exchange`, {
    method: "POST",
    headers: { origin: url.origin, "content-type": "application/json" },
    body: JSON.stringify({ key }),
  });
  if (res.status !== 200) throw new Error(`sign-in refused: ${res.status}`);
  const cookie = res.headers.get("set-cookie") ?? "";
  return cookie.split(";")[0] ?? "";
}
