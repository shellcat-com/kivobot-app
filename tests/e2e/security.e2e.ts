import { request } from "node:http";
import { expect, test } from "./support/fixtures";
import { DAEMON_ORIGIN, DAEMON_PORT } from "./support/ports";

// Local access rules of master plan 7.1, tried against a running daemon: the WebSocket with
// no cookie, a wrong Origin, or a wrong Host; /mcp with no token; a used one-time key.
// Each refused case has a matching allowed case, so a refusal for some other reason would
// show up as a failure.

interface Reply {
  status: number;
}

/** Sends a raw HTTP request to the daemon, with full control of Host and Origin. */
function raw(
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({
      host: "127.0.0.1",
      port: DAEMON_PORT,
      path,
      method: options.method ?? "GET",
      headers: { host: `127.0.0.1:${DAEMON_PORT}`, ...options.headers },
      setHost: false,
    });
    req.on("upgrade", (res, socket) => {
      socket.destroy();
      resolve({ status: res.statusCode ?? 0 });
    });
    req.on("response", (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0 });
    });
    req.on("error", reject);
    req.end(options.body);
  });
}

function upgradeHeaders(extra: Record<string, string>): Record<string, string> {
  return {
    connection: "Upgrade",
    upgrade: "websocket",
    "sec-websocket-version": "13",
    "sec-websocket-key": Buffer.from("kivobot-e2e-key!").toString("base64"),
    ...extra,
  };
}

async function exchange(key: string): Promise<{ status: number; cookie: string }> {
  const res = await fetch(`${DAEMON_ORIGIN}/auth/exchange`, {
    method: "POST",
    headers: { origin: DAEMON_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ key }),
  });
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  return { status: res.status, cookie };
}

test.describe("security", () => {
  test("a one-time key works once", async ({ daemon }) => {
    const first = await exchange(daemon.launchKey);
    expect(first.status).toBe(200);
    expect(first.cookie).toMatch(/^kivobot_session=.+/);
    const second = await exchange(daemon.launchKey);
    expect(second.status).toBe(401);
    expect(second.cookie).toBe("");
  });

  test("the key exchange refuses another site's Origin", async ({ daemon }) => {
    const res = await raw("/auth/exchange", {
      method: "POST",
      headers: { origin: "http://evil.example", "content-type": "application/json" },
      body: JSON.stringify({ key: daemon.launchKey }),
    });
    expect(res.status).toBe(403);
    // The key was not used up by the refused request.
    expect((await exchange(daemon.launchKey)).status).toBe(200);
  });

  test("the WebSocket needs the cookie, the daemon's Origin, and a local Host", async ({
    daemon,
  }) => {
    const { cookie } = await exchange(daemon.launchKey);
    const good = { cookie, origin: DAEMON_ORIGIN };

    // Allowed: all three are right.
    expect((await raw("/ws", { headers: upgradeHeaders(good) })).status).toBe(101);
    // The other accepted host name.
    expect(
      (
        await raw("/ws", {
          headers: upgradeHeaders({ ...good, host: `localhost:${DAEMON_PORT}` }),
        })
      ).status,
    ).toBe(101);

    // No cookie.
    expect((await raw("/ws", { headers: upgradeHeaders({ origin: DAEMON_ORIGIN }) })).status).toBe(
      401,
    );
    // A cookie the daemon never issued.
    expect(
      (
        await raw("/ws", {
          headers: upgradeHeaders({ ...good, cookie: "kivobot_session=not-a-real-session" }),
        })
      ).status,
    ).toBe(401);
    // Wrong Origin, and no Origin.
    expect(
      (await raw("/ws", { headers: upgradeHeaders({ ...good, origin: "http://evil.example" }) }))
        .status,
    ).toBe(403);
    expect((await raw("/ws", { headers: upgradeHeaders({ cookie }) })).status).toBe(403);
    // Wrong Host, as in a DNS rebinding attack.
    expect(
      (
        await raw("/ws", {
          headers: upgradeHeaders({ ...good, host: `evil.example:${DAEMON_PORT}` }),
        })
      ).status,
    ).toBe(403);
  });

  test("every request needs a local Host", async ({ daemon }) => {
    expect(daemon.launchUrl).not.toBe("");
    expect((await raw("/healthz")).status).toBe(200);
    expect((await raw("/healthz", { headers: { host: "evil.example" } })).status).toBe(403);
    expect(
      (await raw("/healthz", { headers: { host: `evil.example:${DAEMON_PORT}` } })).status,
    ).toBe(403);
  });

  test("/mcp needs a bot session token", async ({ daemon }) => {
    expect(daemon.launchUrl).not.toBe("");
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const headers = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    expect((await raw("/mcp", { method: "POST", headers, body })).status).toBe(401);
    expect(
      (
        await raw("/mcp", {
          method: "POST",
          headers: { ...headers, authorization: "Bearer not-a-real-token" },
          body,
        })
      ).status,
    ).toBe(401);
  });

  test("no CORS headers are sent", async ({ daemon }) => {
    expect(daemon.launchUrl).not.toBe("");
    const res = await fetch(`${DAEMON_ORIGIN}/healthz`, {
      headers: { origin: "http://evil.example" },
    });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});
