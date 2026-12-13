import { afterEach, describe, expect, test } from "bun:test";
import { examples } from "@kivobot/contracts/examples";
import { useAppStore } from "../state/store";
import { emptyState } from "../state/types";
import { KivoSocket, type SocketStatus } from "./socket";
import { startSync } from "./sync";

// A small daemon stand-in on a real WebSocket. `refuse` makes it reject the upgrade.
function fakeDaemon(options: { refuse?: boolean; failFirstSnapshot?: boolean } = {}) {
  let connections = 0;
  let snapshots = 0;
  const server = Bun.serve<{ n: number }, never>({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req, srv) {
      if (options.refuse) return new Response("no", { status: 401 });
      connections++;
      return srv.upgrade(req, { data: { n: connections } })
        ? undefined
        : new Response("bad", { status: 400 });
    },
    websocket: {
      open(ws) {
        ws.send(JSON.stringify({ t: "hello", protocol: 1, lastSeq: 0 }));
      },
      message(ws, raw) {
        const req = JSON.parse(String(raw)) as { id: number; m: string };
        if (req.m === "app.snapshot") {
          snapshots++;
          if (options.failFirstSnapshot && snapshots === 1) {
            ws.send(
              JSON.stringify({
                t: "res",
                id: req.id,
                ok: false,
                e: { code: "internal", message: "boom" },
              }),
            );
            return;
          }
          const r = {
            settings: examples.settings,
            bots: [],
            connections: [],
            approvals: [],
            questions: [],
            groups: [],
            lastSeq: 0,
          };
          ws.send(JSON.stringify({ t: "res", id: req.id, ok: true, r }));
        } else if (req.m === "app.subscribe") {
          ws.send(
            JSON.stringify({ t: "res", id: req.id, ok: true, r: { replayed: 0, lastSeq: 0 } }),
          );
        }
      },
    },
  });
  return {
    url: `ws://127.0.0.1:${server.port}/ws`,
    connections: () => connections,
    snapshots: () => snapshots,
    stop: () => server.stop(true),
  };
}

async function until(check: () => boolean, ms = 5_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("timed out");
    await Bun.sleep(10);
  }
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  useAppStore.setState(emptyState());
});

describe("KivoSocket", () => {
  test("reconnect drops the connection and a new one opens", async () => {
    const daemon = fakeDaemon();
    const statuses: SocketStatus[] = [];
    let hellos = 0;
    const socket = new KivoSocket(daemon.url, {
      hello: () => hellos++,
      event() {},
      live() {},
      status: (s) => statuses.push(s),
    });
    socket.connect();
    await until(() => hellos === 1);
    socket.reconnect();
    await until(() => hellos === 2);
    expect(daemon.connections()).toBe(2);
    socket.close();
    daemon.stop();
  });

  test("a request in flight when the connection closes fails with a handled error", async () => {
    const daemon = fakeDaemon();
    let hellos = 0;
    const socket = new KivoSocket(daemon.url, {
      hello: () => hellos++,
      event() {},
      live() {},
      status() {},
    });
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      socket.connect();
      await until(() => hellos === 1);
      // The stand-in never answers these. One caller waits, one sends and moves on.
      const waited = socket.request("chat.markRead", { botId: examples.ids.bot });
      void socket.request("chat.markRead", { botId: examples.ids.bot });
      socket.reconnect();
      await expect(waited).rejects.toThrow("The connection to KivoBot closed.");
      await Bun.sleep(50);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      socket.close();
      daemon.stop();
    }
  });

  test("close() during the health check after a refused connection stops all retries", async () => {
    const daemon = fakeDaemon({ refuse: true });
    let socket: KivoSocket | null = null;
    let healthChecks = 0;
    globalThis.fetch = (async () => {
      healthChecks++;
      // The page closes the socket while this check is still out.
      socket?.close();
      await Bun.sleep(20);
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const statuses: SocketStatus[] = [];
    socket = new KivoSocket(daemon.url, {
      hello() {},
      event() {},
      live() {},
      status: (s) => statuses.push(s),
    });
    socket.connect();
    await until(() => healthChecks === 1);
    // The first retry would come after 500 ms. Wait past it.
    await Bun.sleep(900);
    expect(healthChecks).toBe(1);
    expect(statuses).toEqual(["connecting"]);
    daemon.stop();
  });
});

describe("startSync", () => {
  test("a failed sync reconnects and tries again instead of stopping for good", async () => {
    const daemon = fakeDaemon({ failFirstSnapshot: true });
    const socket = startSync({ url: daemon.url });
    await until(() => useAppStore.getState().ready, 6_000);
    expect(daemon.snapshots()).toBe(2);
    expect(daemon.connections()).toBe(2);
    expect(useAppStore.getState().connection).toBe("open");
    socket.close();
    daemon.stop();
  });
});
