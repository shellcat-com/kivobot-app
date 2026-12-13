import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot, ServerFrame } from "@kivobot/contracts";
import type { SnapshotPorts } from "../attachments/snapshot";
import { configFromEnv } from "../config";
import { type Daemon, type StartOptions, startDaemon } from "../server";
import { signIn, TestClient } from "../testing/ws-client";
import { DEVICES_KEY } from "./devices";
import { PHONE_LIMITS } from "./limits";
import { NETWORKS_KEY, type NetworkId, type NetworkProbe, type RouterLookup } from "./network";
import { NOTIFY_LIMITS } from "./notify";
import {
  MAX_LOOKUP_FAILURES,
  PAIR_GRACE_MS,
  PHONE_ACCESS_CHANGED_CODE,
  PHONE_CLOSE_CODE,
  PHONE_COOKIE,
  PHONE_ENABLED_KEY,
  type PhoneAlert,
  type PhoneStatus,
} from "./service";

// Phone access (T54) against a real daemon. The phone listener runs in test mode: it binds
// 127.0.0.1 only, on a free port. No local network or public address is ever bound here.

const logged: string[] = [];
const log = {
  info: (event: string, data?: unknown) =>
    void logged.push(`${event} ${JSON.stringify(data ?? {})}`),
  warn: (event: string, data?: unknown) =>
    void logged.push(`${event} ${JSON.stringify(data ?? {})}`),
  error: (event: string, data?: unknown) =>
    void logged.push(`${event} ${JSON.stringify(data ?? {})}`),
};

function clock() {
  let now = Date.now();
  return {
    now: () => now,
    advance(ms: number) {
      now += ms;
    },
  };
}

/** A fake screencapture that waits until the test lets it go, or its caller is called off. */
class WaitingCapture implements SnapshotPorts {
  platform = "darwin";
  waiting = false;
  aborted = 0;
  hasScreenAccess = () => true;
  requestScreenAccess = () => {};
  run = async (_argv: string[], _timeoutMs: number, signal?: AbortSignal) => {
    this.waiting = true;
    await new Promise<void>((resolve) => {
      signal?.addEventListener("abort", () => {
        this.aborted++;
        resolve();
      });
    });
    this.waiting = false;
    return { code: 1, stderr: "", timedOut: false };
  };
  now = () => new Date();
}

async function start(
  dir: string,
  phone: StartOptions["phone"],
  more: Partial<StartOptions> = {},
): Promise<Daemon> {
  const config = configFromEnv({
    KIVOBOT_DEV: "1",
    KIVOBOT_PORT: "0",
    KIVOBOT_DATA_DIR: dir,
    KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
    KIVOBOT_WEB_DIR: join(dir, "no-web"),
    KIVOBOT_MOCK_DELAY_SCALE: "0.05",
  });
  // No test sends a real notification: the command is recorded, never run.
  return startDaemon(config, {
    log,
    connectionCatalog: [],
    phone: { notify: recordNotify, ...phone },
    ...more,
  });
}

/** Every notification command the daemon would have run, as its argument list. */
const notified: string[][] = [];
async function recordNotify(argv: string[]): Promise<number> {
  notified.push(argv);
  return 0;
}

/** The fixed part of the command: the program and the script. The words follow it. */
const OSASCRIPT = [
  "/usr/bin/osascript",
  "-e",
  "on run argv",
  "-e",
  "display notification (item 1 of argv) with title (item 2 of argv)",
  "-e",
  "end run",
];

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** An HTTPS request to the phone listener, with full control of Host and Origin. */
function phoneRequest(
  port: number,
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({
      host: "127.0.0.1",
      port,
      path,
      method: options.method ?? "GET",
      headers: {
        host: `127.0.0.1:${port}`,
        ...(options.body !== undefined
          ? { "content-length": String(Buffer.byteLength(options.body)) }
          : {}),
        ...options.headers,
      },
      setHost: false,
      rejectUnauthorized: false,
    });
    req.on("upgrade", (res, socket) => {
      socket.destroy();
      resolve({ status: res.statusCode ?? 0, headers: res.headers, body: "" });
    });
    req.on("response", (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end(options.body);
  });
}

const upgradeHeaders = {
  connection: "Upgrade",
  upgrade: "websocket",
  "sec-websocket-version": "13",
  "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
};

/** Asks the Mac's own listener to manage phone access, as Settings → Phone does. */
async function manage(
  daemon: Daemon,
  cookie: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: PhoneStatus & { ok?: boolean; problem?: string } }> {
  const res = await fetch(`${daemon.origin}/phone/manage${path}`, {
    method,
    headers: { origin: daemon.origin, cookie, "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, json: (await res.json()) as never };
}

function phoneOrigin(port: number): string {
  return `https://127.0.0.1:${port}`;
}

async function pair(port: number, code: string, name = "Test phone") {
  const body = JSON.stringify({ code, name });
  const res = await phoneRequest(port, "/phone/pair", {
    method: "POST",
    headers: { origin: phoneOrigin(port), "content-type": "application/json" },
    body,
  });
  const setCookie = res.headers["set-cookie"];
  const raw = Array.isArray(setCookie) ? (setCookie[0] ?? "") : (setCookie ?? "");
  return { ...res, setCookie: raw, cookie: raw.split(";")[0] ?? "" };
}

/** A phone's WebSocket. Keeps every frame and the close code. */
async function phoneSocket(port: number, cookie: string) {
  const frames: ServerFrame[] = [];
  let closeCode: number | null = null;
  const ws = new WebSocket(`wss://127.0.0.1:${port}/ws`, {
    headers: { origin: phoneOrigin(port), cookie },
    tls: { rejectUnauthorized: false },
  } as unknown as string[]);
  ws.addEventListener("message", (m) => frames.push(JSON.parse(String(m.data)) as ServerFrame));
  ws.addEventListener("close", (e) => {
    closeCode = e.code;
  });
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error("refused")), { once: true });
  });
  let nextId = 1;
  return {
    ws,
    frames,
    closed: () => closeCode,
    async request(m: string, p: unknown) {
      const id = nextId++;
      ws.send(JSON.stringify({ t: "req", id, m, p }));
      return until(() => frames.find((f) => f.t === "res" && f.id === id));
    },
  };
}

/** An upload to the phone listener, as the phone's page sends it. */
function phoneUpload(port: number, cookie: string, botId: string, name = "a.png") {
  const form = new FormData();
  form.set("botId", botId);
  form.set("file", new Blob([PNG], { type: "image/png" }), name);
  return fetch(`https://127.0.0.1:${port}/attachments/upload`, {
    method: "POST",
    headers: { cookie, origin: phoneOrigin(port) },
    body: form,
    tls: { rejectUnauthorized: false },
  } as RequestInit);
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

/** A request that sends its headers and then nothing: it stays open on the listener. */
function hangingPair(port: number) {
  const req = request({
    host: "127.0.0.1",
    port,
    path: "/phone/pair",
    method: "POST",
    headers: {
      host: `127.0.0.1:${port}`,
      origin: phoneOrigin(port),
      "content-type": "application/json",
      "content-length": "30",
    },
    setHost: false,
    rejectUnauthorized: false,
    agent: false,
  });
  req.on("error", () => {});
  req.flushHeaders();
  return req;
}

async function until<T>(read: () => T | undefined | null | false, ms = 5000): Promise<T> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = read();
    if (value) return value;
    await Bun.sleep(10);
  }
  throw new Error("timed out");
}

describe("phone access", () => {
  let dir: string;
  let daemon: Daemon;
  let desk: string;
  let mac: TestClient;
  let bot: Bot;
  const c = clock();
  const capture = new WaitingCapture();

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "kivobot-phone-"));
    daemon = await start(dir, { port: 0, testLoopback: true, now: c.now }, { snapshots: capture });
    desk = await signIn(daemon.launchUrl());
    mac = await TestClient.connect(daemon.origin, desk);
    const snap = await mac.request("app.snapshot", {});
    await mac.request("app.subscribe", { sinceSeq: snap.lastSeq });
    const made = await mac.request("bots.create", {
      name: "Scout",
      avatar: { shape: "kite", color: "sky" },
      connectionId: "mock-a",
    });
    bot = await mac.request("bots.update", { id: made.id, instructions: "PRIVATE-instructions" });
  });
  afterAll(async () => {
    mac.close();
    await daemon.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  /** Turns phone access on and waits out the 10 seconds in which no code is made. */
  async function turnOn(): Promise<number> {
    const on = await manage(daemon, desk, "POST", "/enabled", { on: true });
    expect(on.json.state).toBe("on");
    c.advance(PAIR_GRACE_MS);
    return on.json.port ?? 0;
  }

  async function newCode(): Promise<string> {
    const res = await manage(daemon, desk, "POST", "/code");
    expect(res.status).toBe(200);
    return res.json.code ?? "";
  }

  test("off by default: no listener, no certificate yet", async () => {
    const status = await manage(daemon, desk, "GET", "/status");
    expect(status.json).toMatchObject({ enabled: false, state: "off", url: null, port: null });
    expect(status.json.fingerprint).toBeNull();
    expect((await manage(daemon, desk, "POST", "/code")).status).toBe(409);
  });

  test("the manage routes need the Mac page's session and Origin", async () => {
    expect((await fetch(`${daemon.origin}/phone/manage/status`)).status).toBe(401);
    expect((await fetch(`${daemon.origin}/phone/manage/alerts`)).status).toBe(401);
    for (const path of ["/network/allow", "/alerts/x/dismiss"]) {
      const res = await fetch(`${daemon.origin}/phone/manage${path}`, {
        method: "POST",
        headers: { cookie: desk },
      });
      expect({ path, status: res.status }).toEqual({ path, status: 401 });
    }
    const noOrigin = await fetch(`${daemon.origin}/phone/manage/enabled`, {
      method: "POST",
      headers: { cookie: desk, "content-type": "application/json" },
      body: JSON.stringify({ on: true }),
    });
    expect(noOrigin.status).toBe(401);
    const wrongOrigin = await fetch(`${daemon.origin}/phone/manage/enabled`, {
      method: "POST",
      headers: { cookie: desk, origin: "https://evil.example", "content-type": "application/json" },
      body: JSON.stringify({ on: true }),
    });
    expect(wrongOrigin.status).toBe(401);
    expect(daemon.phone.status().enabled).toBe(false);
  });

  test("turned on, it listens on 127.0.0.1 over HTTPS with the install's certificate", async () => {
    const port = await turnOn();
    const status = daemon.phone.status();
    expect(status.address).toBe("127.0.0.1");
    expect(status.url).toBe(`https://127.0.0.1:${port}/`);
    expect(status.fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect(port).not.toBe(daemon.port);
    const health = await phoneRequest(port, "/healthz");
    expect(health.status).toBe(200);
    const info = await phoneRequest(port, "/phone/info");
    expect(JSON.parse(info.body)).toEqual({
      paired: false,
      device: null,
      fingerprint: status.fingerprint,
    });
    expect(info.headers["cache-control"]).toBe("no-store");
    expect(info.headers["strict-transport-security"]).toBeUndefined();
  });

  test("turning on sends the Mac's notification at once, from the daemon, with no page asking", async () => {
    await manage(daemon, desk, "POST", "/enabled", { on: false });
    c.advance(NOTIFY_LIMITS.windowMs);
    const before = notified.length;
    const from = logged.length;
    const on = await manage(daemon, desk, "POST", "/enabled", { on: true });
    expect(on.json.state).toBe("on");
    // Sent before the answer: nothing polled, and no page asked for alerts.
    expect(notified.slice(before)).toEqual([
      [
        ...OSASCRIPT,
        "Phone access was turned on. Not you? Turn it off in Settings → Phone.",
        "KivoBot phone access",
      ],
    ]);
    expect(logged.slice(from)).toContain('phone.notified {"kind":"turned_on"}');
    // The answer carries no alert, so the page that turned it on has no id to dismiss.
    expect("alerts" in on.json).toBe(false);
    expect(JSON.stringify(on.json)).not.toContain('"kind"');
    // Already on: turning it on again sends nothing more.
    await manage(daemon, desk, "POST", "/enabled", { on: true });
    expect(notified).toHaveLength(before + 1);
  });

  test("for 10 seconds after turning on, no pairing code is shown or works", async () => {
    // Turned on in the test before this one, and the clock has not moved.
    const port = daemon.phone.status().port ?? 0;
    const waiting = (await manage(daemon, desk, "GET", "/status")).json;
    expect(waiting).toMatchObject({ state: "on", code: null, codeExpiresAt: null });
    expect(Date.parse(waiting.pairingReadyAt ?? "")).toBe(c.now() + PAIR_GRACE_MS);
    const refused = await manage(daemon, desk, "POST", "/code");
    expect(refused.status).toBe(409);
    expect(refused.json.problem).toBe("unavailable");
    expect(daemon.phone.newCode()).toBeNull();
    // No code exists, so no guess can pair.
    expect((await pair(port, "12345678")).status).toBe(401);
    c.advance(PAIR_GRACE_MS - 1);
    expect((await manage(daemon, desk, "POST", "/code")).status).toBe(409);
    c.advance(1);
    const ready = await manage(daemon, desk, "POST", "/code");
    expect(ready.status).toBe(200);
    expect(ready.json.code).toMatch(/^\d{8}$/);
    expect(ready.json.pairingReadyAt).toBeNull();
    await manage(daemon, desk, "DELETE", "/code");
    // The wrong try above is older than the window for the tests that follow.
    c.advance(5 * 60 * 1000);
  });

  test("a phone that pairs is announced with its name as an argument, never as script", async () => {
    const port = daemon.phone.status().port ?? 0;
    const before = notified.length;
    const name = 'x" & (do shell script "id") & "';
    const paired = await pair(port, await newCode(), name);
    expect(paired.status).toBe(200);
    const stored = daemon.phone.status().devices.at(-1);
    expect(stored?.name).toBe(name);
    const argv = notified.at(-1) ?? [];
    expect(notified).toHaveLength(before + 1);
    // The script is the same fixed text as for any notice: the name is not in it.
    expect(argv.slice(0, OSASCRIPT.length)).toEqual(OSASCRIPT);
    expect(argv.slice(OSASCRIPT.length)).toEqual([
      `A phone was paired: ${name}. Not you? Revoke it in Settings → Phone.`,
      "KivoBot phone access",
    ]);
    // The pair answer on the phone listener carries no alert either.
    expect(JSON.parse(paired.body)).toEqual({ ok: true, device: { name, access: "full" } });
    await manage(daemon, desk, "POST", `/devices/${stored?.id}/revoke`);
  });

  test("the Host must be the listener's own, on every request", async () => {
    const port = daemon.phone.status().port ?? 0;
    for (const host of [
      `evil.example:${port}`,
      `localhost:${port}`,
      `127.0.0.1:${daemon.port}`,
      "127.0.0.1",
    ]) {
      expect((await phoneRequest(port, "/healthz", { headers: { host } })).status).toBe(403);
      expect((await phoneRequest(port, "/", { headers: { host } })).status).toBe(403);
    }
  });

  test("only the phone routes and the web app are served", async () => {
    const port = daemon.phone.status().port ?? 0;
    for (const path of [
      "/mcp",
      "/auth/exchange",
      "/phone/manage/status",
      "/phone/manage/alerts",
      "/phone/manage/network/allow",
      "/apps/calendar/privacy-settings",
      "/attachments/screen-settings",
      "/.well-known/oauth-client",
    ]) {
      const get = await phoneRequest(port, path);
      expect({ path, status: get.status }).toEqual({ path, status: 404 });
      const post = await phoneRequest(port, path, {
        method: "POST",
        headers: { origin: phoneOrigin(port), "content-type": "application/json" },
        body: "{}",
      });
      expect({ path, status: post.status }).toEqual({ path, status: 404 });
    }
  });

  test("pairing needs the listener's own Origin", async () => {
    const port = daemon.phone.status().port ?? 0;
    const code = await newCode();
    const body = JSON.stringify({ code, name: "x" });
    for (const origin of [
      undefined,
      "https://evil.example",
      `http://127.0.0.1:${port}`,
      daemon.origin,
    ]) {
      const res = await phoneRequest(port, "/phone/pair", {
        method: "POST",
        headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
        body,
      });
      expect({ origin, status: res.status }).toEqual({ origin, status: 403 });
    }
    // Those refusals did not use up the code or count as wrong tries.
    expect(daemon.phone.status().code).toBe(code);
    await manage(daemon, desk, "DELETE", "/code");
  });

  test("a paired phone gets a Secure, HttpOnly, SameSite=Strict cookie; the code works once", async () => {
    const port = daemon.phone.status().port ?? 0;
    const code = await newCode();
    const paired = await pair(port, code, "  Alex's\nphone ");
    expect(paired.status).toBe(200);
    expect(JSON.parse(paired.body)).toEqual({
      ok: true,
      device: { name: "Alex's phone", access: "full" },
    });
    const attrs = paired.setCookie.split(";").map((p) => p.trim());
    expect(attrs[0]?.startsWith(`${PHONE_COOKIE}=`)).toBe(true);
    expect(PHONE_COOKIE.startsWith("__Host-")).toBe(true);
    expect(attrs).toContain("Secure");
    expect(attrs).toContain("HttpOnly");
    expect(attrs).toContain("SameSite=Strict");
    expect(attrs).toContain("Path=/");
    expect(attrs.some((a) => /^domain=/i.test(a))).toBe(false);
    expect(attrs.some((a) => /^Max-Age=\d+$/.test(a))).toBe(true);
    // The token is long and random, and only its hash is stored.
    const token = (attrs[0] ?? "").slice(PHONE_COOKIE.length + 1);
    expect(token.length).toBeGreaterThanOrEqual(43);
    expect(daemon.store.meta.get(DEVICES_KEY) ?? "").not.toContain(token);
    // The same code a second time does nothing.
    const again = await pair(port, code);
    expect(again.status).toBe(401);
    expect(JSON.parse(again.body)).toEqual({ ok: false, problem: "wrong" });
    // The device shows on the Mac with when it paired.
    const devices = (await manage(daemon, desk, "GET", "/status")).json.devices;
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ name: "Alex's phone", access: "full", online: false });
    // The phone now reads as paired.
    const info = await phoneRequest(port, "/phone/info", { headers: { cookie: paired.cookie } });
    expect(JSON.parse(info.body)).toMatchObject({
      paired: true,
      device: { name: "Alex's phone" },
    });
  });

  test("the code is never logged", async () => {
    const port = daemon.phone.status().port ?? 0;
    const code = await newCode();
    await pair(port, code === "00000000" ? "11111111" : "00000000");
    const paired = await pair(port, code);
    expect(paired.status).toBe(200);
    const text = logged.join("\n");
    expect(text).toContain("phone.paired");
    expect(text).not.toContain(code);
    expect(text).not.toContain(paired.cookie.split("=")[1] ?? "?");
    const id = daemon.phone.status().devices.at(-1)?.id ?? "";
    await manage(daemon, desk, "POST", `/devices/${id}/revoke`);
  });

  test("a code ends after 5 minutes", async () => {
    const port = daemon.phone.status().port ?? 0;
    const code = await newCode();
    c.advance(5 * 60 * 1000);
    const res = await pair(port, code);
    expect(res.status).toBe(401);
    expect(JSON.parse(res.body)).toEqual({ ok: false, problem: "wrong" });
    expect(daemon.phone.status().code).toBeNull();
  });

  test("a wrong code and no code at all get the same answer", async () => {
    const port = daemon.phone.status().port ?? 0;
    c.advance(5 * 60 * 1000);
    expect(daemon.phone.status().code).toBeNull();
    const none = await pair(port, "12345678");
    const code = await newCode();
    const wrong = await pair(port, code === "00000000" ? "11111111" : "00000000");
    expect({ status: none.status, body: none.body }).toEqual({
      status: wrong.status,
      body: wrong.body,
    });
    expect(JSON.parse(wrong.body)).toEqual({ ok: false, problem: "wrong" });
    await manage(daemon, desk, "DELETE", "/code");
  });

  test("five wrong tries lock the address that sent them for 15 minutes; the code lives on", async () => {
    const port = daemon.phone.status().port ?? 0;
    // Earlier wrong tries from this address are older than the window now.
    c.advance(5 * 60 * 1000);
    const code = await newCode();
    const wrong = code === "00000000" ? "11111111" : "00000000";
    for (let i = 0; i < 4; i++) {
      const res = await pair(port, wrong);
      expect(res.status).toBe(401);
      expect(JSON.parse(res.body)).toEqual({ ok: false, problem: "wrong" });
    }
    const locked = await pair(port, wrong);
    expect(locked.status).toBe(429);
    expect(JSON.parse(locked.body).problem).toBe("locked");
    // This address is refused even with the right code.
    expect((await pair(port, code)).status).toBe(429);
    // The lock is this address's alone: the code is still shown on the Mac for a phone at
    // another address, and the Mac can make a new one. (pairing.test.ts pairs from one.)
    const status = (await manage(daemon, desk, "GET", "/status")).json;
    expect(status.code).toBe(code);
    expect((await manage(daemon, desk, "POST", "/code")).status).toBe(200);
    c.advance(15 * 60 * 1000);
    const paired = await pair(port, await newCode(), "After the lock");
    expect(paired.status).toBe(200);
    const id = daemon.phone.status().devices.find((d) => d.name === "After the lock")?.id ?? "";
    await manage(daemon, desk, "POST", `/devices/${id}/revoke`);
  });

  test("the WebSocket needs the listener's Host and Origin and a paired phone's cookie", async () => {
    const port = daemon.phone.status().port ?? 0;
    const paired = await pair(port, await newCode());
    const ws = (headers: Record<string, string>) =>
      phoneRequest(port, "/ws", { headers: { ...upgradeHeaders, ...headers } });
    const origin = phoneOrigin(port);
    expect((await ws({ origin })).status).toBe(401);
    // The Mac page's own session cookie does not work here.
    expect((await ws({ origin, cookie: desk })).status).toBe(401);
    expect((await ws({ origin, cookie: `${PHONE_COOKIE}=made-up` })).status).toBe(401);
    expect((await ws({ cookie: paired.cookie })).status).toBe(403);
    expect((await ws({ origin: "https://evil.example", cookie: paired.cookie })).status).toBe(403);
    expect((await ws({ origin: daemon.origin, cookie: paired.cookie })).status).toBe(403);
    expect((await ws({ origin, cookie: paired.cookie, host: `evil.example:${port}` })).status).toBe(
      403,
    );
    // The same request with everything right opens.
    const phone = await phoneSocket(port, paired.cookie);
    await until(() => phone.frames.find((f) => f.t === "hello"));
    phone.ws.close();
    // And the phone's cookie does not work on the Mac's listener.
    const onMac = await fetch(`${daemon.origin}/ws`, {
      headers: { ...upgradeHeaders, origin: daemon.origin, cookie: paired.cookie },
    });
    expect(onMac.status).toBe(401);
  });

  test("a paired phone uses the app over the socket; revoke closes its socket at once", async () => {
    const port = daemon.phone.status().port ?? 0;
    const paired = await pair(port, await newCode(), "Revoke me");
    const phone = await phoneSocket(port, paired.cookie);
    await until(() => phone.frames.find((f) => f.t === "hello"));
    const snap = await phone.request("app.snapshot", {});
    expect(snap).toMatchObject({ t: "res", ok: true });
    const id = daemon.phone.status().devices.find((d) => d.name === "Revoke me")?.id ?? "";
    expect(daemon.phone.status().devices.find((d) => d.id === id)?.online).toBe(true);
    const revoked = await manage(daemon, desk, "POST", `/devices/${id}/revoke`);
    expect(revoked.status).toBe(200);
    expect(revoked.json.devices.some((d) => d.id === id)).toBe(false);
    expect(await until(() => phone.closed())).toBe(PHONE_CLOSE_CODE);
    const again = await phoneRequest(port, "/ws", {
      headers: { ...upgradeHeaders, origin: phoneOrigin(port), cookie: paired.cookie },
    });
    expect(again.status).toBe(401);
    const info = await phoneRequest(port, "/phone/info", { headers: { cookie: paired.cookie } });
    expect(JSON.parse(info.body).paired).toBe(false);
  });

  test("a phone limited to cards can read and answer, not send or change settings", async () => {
    const port = daemon.phone.status().port ?? 0;
    const paired = await pair(port, await newCode(), "Cards only");
    const id = daemon.phone.status().devices.find((d) => d.name === "Cards only")?.id ?? "";
    const set = await manage(daemon, desk, "POST", `/devices/${id}/access`, { access: "cards" });
    expect(set.status).toBe(200);
    expect(
      (await manage(daemon, desk, "POST", `/devices/${id}/access`, { access: "admin" })).status,
    ).toBe(400);
    const phone = await phoneSocket(port, paired.cookie);
    const snap = (await phone.request("app.snapshot", {})) as {
      ok: true;
      r: { bots: Bot[]; connections: unknown[]; lastSeq: number; settings: { userName: string } };
    };
    expect(snap.ok).toBe(true);
    // The snapshot is the cards one: who the bots are, and nothing about how they are set up.
    expect(snap.r.connections).toEqual([]);
    const scout = snap.r.bots.find((b) => b.id === bot.id);
    expect(scout).toMatchObject({ name: "Scout", instructions: null, workspacePath: "-" });
    expect(JSON.stringify(snap.r)).not.toContain("PRIVATE-");
    // Valid params each time, so the refusal is the access rule and not the params check.
    for (const [m, p] of [
      ["app.setSettings", {}],
      ["app.stopAll", {}],
      ["connections.refresh", {}],
      ["connections.list", {}],
      ["diagnostics.export", { includeChats: true }],
      ["data.paths", {}],
      ["usage.summary", {}],
      ["apps.list", {}],
      ["skills.list", {}],
      ["rules.list", { botId: bot.id }],
      ["chat.send", { botId: bot.id, text: "hello", clientId: "c1" }],
    ] as const) {
      const res = await phone.request(m, p);
      expect({ m, res }).toMatchObject({
        m,
        res: {
          ok: false,
          e: { code: "unauthorized", message: "This phone can read and answer cards only." },
        },
      });
    }
    // Answering a card reaches its handler, which finds no such question.
    const answer = await phone.request("questions.answer", { id: "nope", answers: {} });
    expect(answer).toMatchObject({ ok: false, e: { code: "not_found" } });

    // What it hears. One stored event it may not see, then live events of every sort.
    expect(await phone.request("app.subscribe", { sinceSeq: snap.r.lastSeq })).toMatchObject({
      ok: true,
    });
    const before = phone.frames.length;
    const seq = daemon.runtime.hub.lastSeq() + 1;
    daemon.runtime.hub.commit((emit) => {
      emit({ type: "notice", level: "info", text: "PRIVATE-notice" });
    });
    daemon.runtime.hub.live({ type: "terminal.data", terminalId: "t1", data: "PRIVATE-sign-in" });
    daemon.runtime.hub.live({
      type: "screen.frame",
      botId: bot.id,
      data: "PRIVATE-frame",
      width: 2,
      height: 2,
    });
    daemon.runtime.hub.live({ type: "item.delta", itemId: "i1", append: "PRIVATE-reply" });
    daemon.runtime.hub.live({
      type: "bot.activity",
      botId: bot.id,
      state: "working",
      activity: "PRIVATE-activity",
    });
    await until(() => phone.frames.find((f) => f.t === "live" && f.e.type === "bot.activity"));
    const heard = phone.frames.slice(before);
    // The stored event still arrived under its seq, as the empty marker.
    expect(heard.find((f) => f.t === "evt" && f.seq === seq)).toEqual({
      t: "evt",
      seq,
      e: { type: "connection.removed", connectionId: "hidden" },
    });
    expect(heard.filter((f) => f.t === "live")).toEqual([
      { t: "live", e: { type: "bot.activity", botId: bot.id, state: "working", activity: null } },
    ]);
    expect(JSON.stringify(phone.frames)).not.toContain("PRIVATE-");
    // The Mac's own page heard all of it.
    await mac.until(() => mac.live.some((e) => e.type === "bot.activity"));
    expect(mac.live.map((e) => e.type)).toEqual(
      expect.arrayContaining(["terminal.data", "screen.frame", "item.delta", "bot.activity"]),
    );
    expect(mac.events.find((e) => e.seq === seq)?.e).toMatchObject({ type: "notice" });

    // Chat files are not cards: it may not read, add, or remove one.
    const file = await fetch(`${daemon.origin}/attachments/upload`, {
      method: "POST",
      headers: { cookie: desk, origin: daemon.origin },
      body: (() => {
        const form = new FormData();
        form.set("botId", bot.id);
        form.set("file", new Blob([PNG], { type: "image/png" }), "mac.png");
        return form;
      })(),
    });
    const { attachment } = (await file.json()) as { attachment: { id: string } };
    const refusedUpload = await phoneUpload(port, paired.cookie, bot.id);
    expect(refusedUpload.status).toBe(403);
    expect(await refusedUpload.json()).toEqual({
      ok: false,
      problem: "unauthorized",
      message: "This phone can read and answer cards only.",
    });
    const path = `/attachments/${bot.id}/${attachment.id}`;
    const headers = { cookie: paired.cookie, origin: phoneOrigin(port) };
    expect((await phoneRequest(port, path, { headers })).status).toBe(403);
    expect((await phoneRequest(port, path, { method: "DELETE", headers })).status).toBe(403);
    // The file is still there for the Mac.
    expect((await fetch(`${daemon.origin}${path}`, { headers: { cookie: desk } })).status).toBe(
      200,
    );

    // Changed to full: its socket closes, since that socket was opened for cards.
    await manage(daemon, desk, "POST", `/devices/${id}/access`, { access: "full" });
    expect(await until(() => phone.closed())).toBe(PHONE_ACCESS_CHANGED_CODE);
    const full = await phoneSocket(port, paired.cookie);
    expect(await full.request("data.paths", {})).toMatchObject({ ok: true });
    expect((await phoneRequest(port, path, { headers })).status).toBe(200);
    full.ws.close();
    await manage(daemon, desk, "POST", `/devices/${id}/revoke`);
  });

  test("a full phone hears everything but the sign-in terminal, and cannot use one", async () => {
    const port = daemon.phone.status().port ?? 0;
    const paired = await pair(port, await newCode(), "Full phone");
    const id = daemon.phone.status().devices.find((d) => d.name === "Full phone")?.id ?? "";
    const phone = await phoneSocket(port, paired.cookie);
    const snap = (await phone.request("app.snapshot", {})) as {
      r: { bots: Bot[]; lastSeq: number };
    };
    expect(snap.r.bots.find((b) => b.id === bot.id)?.instructions).toBe("PRIVATE-instructions");
    await phone.request("app.subscribe", { sinceSeq: snap.r.lastSeq });
    daemon.runtime.hub.live({ type: "terminal.data", terminalId: "t1", data: "PRIVATE-sign-in" });
    daemon.runtime.hub.live({ type: "terminal.exit", terminalId: "t1", code: 0 });
    daemon.runtime.hub.live({
      type: "screen.frame",
      botId: bot.id,
      data: "frame",
      width: 2,
      height: 2,
    });
    await until(() => phone.frames.find((f) => f.t === "live" && f.e.type === "screen.frame"));
    expect(phone.frames.some((f) => f.t === "live" && f.e.type.startsWith("terminal."))).toBe(
      false,
    );
    expect(JSON.stringify(phone.frames)).not.toContain("PRIVATE-sign-in");
    for (const [m, p] of [
      ["connections.signIn", { connectionId: "mock-a" }],
      ["terminal.input", { terminalId: "t1", data: "x" }],
      ["terminal.resize", { terminalId: "t1", cols: 80, rows: 24 }],
      ["terminal.close", { terminalId: "t1" }],
    ] as const) {
      expect({ m, res: await phone.request(m, p) }).toMatchObject({
        m,
        res: {
          ok: false,
          e: { code: "unauthorized", message: "Sign in to a provider on your Mac." },
        },
      });
    }
    phone.ws.close();
    await manage(daemon, desk, "POST", `/devices/${id}/revoke`);
  });

  test("a full phone's uploads are counted: 30 a minute", async () => {
    const port = daemon.phone.status().port ?? 0;
    const paired = await pair(port, await newCode(), "Uploader");
    const id = daemon.phone.status().devices.find((d) => d.name === "Uploader")?.id ?? "";
    for (let i = 0; i < PHONE_LIMITS.uploads; i++) {
      const res = await phoneUpload(port, paired.cookie, bot.id, `n${i}.png`);
      expect({ i, status: res.status }).toEqual({ i, status: 200 });
      await res.arrayBuffer();
    }
    const over = await phoneUpload(port, paired.cookie, bot.id, "over.png");
    expect(over.status).toBe(429);
    expect(await over.json()).toMatchObject({ ok: false, problem: "rate" });
    // A minute later it may upload again.
    c.advance(PHONE_LIMITS.uploadWindowMs);
    expect((await phoneUpload(port, paired.cookie, bot.id, "later.png")).status).toBe(200);
    await manage(daemon, desk, "POST", `/devices/${id}/revoke`);
  });

  test("revoke calls off a request that is still running, and its reply is never sent", async () => {
    const port = daemon.phone.status().port ?? 0;
    const paired = await pair(port, await newCode(), "Busy phone");
    const id = daemon.phone.status().devices.find((d) => d.name === "Busy phone")?.id ?? "";
    const phone = await phoneSocket(port, paired.cookie);
    await until(() => phone.frames.find((f) => f.t === "hello"));
    // A capture waits for the user to pick a window.
    phone.ws.send(
      JSON.stringify({ t: "req", id: 99, m: "snapshots.capture", p: { botId: bot.id } }),
    );
    await until(() => capture.waiting);
    await manage(daemon, desk, "POST", `/devices/${id}/revoke`);
    await until(() => capture.aborted === 1);
    expect(await until(() => phone.closed())).toBe(PHONE_CLOSE_CODE);
    await until(() => !capture.waiting);
    await Bun.sleep(50);
    expect(phone.frames.some((f) => f.t === "res" && f.id === 99)).toBe(false);
  });

  test("turning on and pairing each leave an alert on the Mac until it is dismissed", async () => {
    const port = daemon.phone.status().port ?? 0;
    const alerts = async () =>
      (
        (await (
          await fetch(`${daemon.origin}/phone/manage/alerts`, { headers: { cookie: desk } })
        ).json()) as { alerts: PhoneAlert[] }
      ).alerts;
    // Turned on earlier in this file, and the first phone paired then is still paired.
    const start = await alerts();
    expect(start[0]).toMatchObject({ kind: "turned_on", name: null, deviceId: null });
    expect(start.some((a) => a.kind === "paired" && a.name === "Alex's phone")).toBe(true);
    // A phone that was revoked took its alert with it.
    expect(start.some((a) => a.name === "Revoke me")).toBe(false);
    const paired = await pair(port, await newCode(), "Alert me");
    expect(paired.status).toBe(200);
    const id = daemon.phone.status().devices.find((d) => d.name === "Alert me")?.id ?? "";
    const now = await alerts();
    expect(now).toHaveLength(start.length + 1);
    expect(now.at(-1)).toMatchObject({ kind: "paired", name: "Alert me", deviceId: id });
    // Only the alerts route carries them.
    expect("alerts" in daemon.phone.status()).toBe(false);
    // Dismissing one leaves the others, and takes back no notification: those were sent
    // when each thing happened.
    const sent = notified.length;
    expect(notified.at(-1)?.at(-2)).toContain("A phone was paired: Alert me.");
    const left = await manage(daemon, desk, "POST", `/alerts/${start[0]?.id}/dismiss`);
    expect(left.status).toBe(200);
    expect(notified).toHaveLength(sent);
    expect((await alerts()).map((a) => a.id)).toEqual(now.slice(1).map((a) => a.id));
    // Revoking the phone answers its alert.
    await manage(daemon, desk, "POST", `/devices/${id}/revoke`);
    expect((await alerts()).some((a) => a.deviceId === id)).toBe(false);
    // On again: a new alert. Off: it goes.
    await manage(daemon, desk, "POST", "/enabled", { on: false });
    await turnOn();
    expect((await alerts()).filter((a) => a.kind === "turned_on")).toHaveLength(1);
    await manage(daemon, desk, "POST", "/enabled", { on: false });
    expect((await alerts()).some((a) => a.kind === "turned_on")).toBe(false);
    await turnOn();
  });

  test("one address may hold 8 requests open without a paired phone's cookie", async () => {
    const port = daemon.phone.status().port ?? 0;
    const paired = await pair(port, await newCode(), "Not held back");
    const id = daemon.phone.status().devices.find((d) => d.name === "Not held back")?.id ?? "";
    const health = async () => (await phoneRequest(port, "/healthz")).status;
    const held = Array.from({ length: PHONE_LIMITS.openPerAddress }, () => hangingPair(port));
    try {
      let refused: Reply | null = null;
      for (let i = 0; i < 200 && refused === null; i++) {
        const res = await phoneRequest(port, "/healthz");
        if (res.status === 429) refused = res;
        else await Bun.sleep(10);
      }
      expect(refused?.status).toBe(429);
      expect(refused?.headers.connection).toBe("close");
      // A paired phone at the same address is not held back.
      const info = await phoneRequest(port, "/phone/info", { headers: { cookie: paired.cookie } });
      expect(info.status).toBe(200);
    } finally {
      for (const req of held) req.destroy();
    }
    // Once they close, the address is served again.
    let status = 0;
    for (let i = 0; i < 200 && status !== 200; i++) {
      status = await health();
      if (status !== 200) await Bun.sleep(10);
    }
    expect(status).toBe(200);
    await manage(daemon, desk, "POST", `/devices/${id}/revoke`);
  });

  test("a flood of refused requests writes 10 log lines and one count", async () => {
    const port = daemon.phone.status().port ?? 0;
    c.advance(PHONE_LIMITS.logWindowMs);
    daemon.phone.check();
    const from = logged.length;
    for (let i = 0; i < 40; i++) {
      const res = await phoneRequest(port, "/ws", {
        headers: { ...upgradeHeaders, origin: phoneOrigin(port) },
      });
      expect(res.status).toBe(401);
    }
    const lines = () => logged.slice(from).filter((l) => l.startsWith("phone."));
    expect(lines()).toHaveLength(PHONE_LIMITS.logLines);
    c.advance(PHONE_LIMITS.logWindowMs);
    daemon.phone.check();
    expect(lines().at(-1)).toBe(
      'phone.log_limited {"event":"phone.ws_refused","reason":"cookie","dropped":30}',
    );
    expect(lines()).toHaveLength(PHONE_LIMITS.logLines + 1);
  });

  test("turning phone access off closes the listener and every phone socket; phones stay paired", async () => {
    const port = daemon.phone.status().port ?? 0;
    const paired = await pair(port, await newCode(), "Stays paired");
    const phone = await phoneSocket(port, paired.cookie);
    const off = await manage(daemon, desk, "POST", "/enabled", { on: false });
    expect(off.json).toMatchObject({ enabled: false, state: "off", url: null, code: null });
    expect(await until(() => phone.closed())).toBe(PHONE_CLOSE_CODE);
    await expect(phoneRequest(port, "/healthz")).rejects.toThrow();
    expect(off.json.devices.some((d) => d.name === "Stays paired")).toBe(true);
  });
});

function iface(address: string, mac = "a4:83:e7:00:11:22") {
  return [
    {
      address,
      family: "IPv4" as const,
      internal: false,
      netmask: "255.255.255.0",
      mac,
      cidr: null,
    },
  ];
}

describe("the network phone access was turned on for", () => {
  // The listener is the test one on 127.0.0.1. Only the router's address changes, as it
  // does when the Mac joins another network.
  const HOME = "00:1b:2c:3d:4e:5f";
  const found = (mac: string): RouterLookup => ({ status: "found", mac });
  let router: RouterLookup = found(HOME);
  const network: NetworkProbe = { physical: () => new Set(), router: () => router };
  const c = clock();
  let dir: string;
  let daemon: Daemon;
  let desk: string;
  const networks = () => daemon.store.meta.get(NETWORKS_KEY) ?? "[]";
  /** The test network as the daemon stored it, with its router. */
  let home: NetworkId | null = null;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "kivobot-phone-"));
    daemon = await start(dir, { port: 0, testLoopback: true, network, now: c.now });
    desk = await signIn(daemon.launchUrl());
  });
  afterAll(async () => {
    await daemon.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  test("on another network the listener closes, and opens only when the user allows it there", async () => {
    const on = await manage(daemon, desk, "POST", "/enabled", { on: true });
    expect(on.json.state).toBe("on");
    const port = on.json.port ?? 0;
    c.advance(PAIR_GRACE_MS);
    const code = (await manage(daemon, desk, "POST", "/code")).json.code ?? "";
    const paired = await pair(port, code, "Roaming");
    const phone = await phoneSocket(port, paired.cookie);
    // The same network, checked again: nothing changes.
    expect(daemon.phone.check()).toMatchObject({ state: "on", port });

    // The Mac joins a network with another router.
    router = found("11:22:33:44:55:66");
    const paused = daemon.phone.check();
    expect(paused).toMatchObject({ enabled: true, state: "paused", url: null, port: null });
    expect(await until(() => phone.closed())).toBe(PHONE_CLOSE_CODE);
    await expect(phoneRequest(port, "/healthz")).rejects.toThrow();
    expect((await manage(daemon, desk, "POST", "/code")).status).toBe(409);
    expect((await manage(daemon, desk, "GET", "/status")).json.state).toBe("paused");
    // The phone is still paired.
    expect(paused.devices.map((d) => d.name)).toEqual(["Roaming"]);

    expect(paused.networkProblem).toBeNull();

    // "Allow on this network": the Mac says so itself, and no code is made for 10 seconds.
    const sent = notified.length;
    const allowed = await manage(daemon, desk, "POST", "/network/allow");
    expect(allowed.json.state).toBe("on");
    expect(notified.slice(sent)).toEqual([
      [
        ...OSASCRIPT,
        "Phone access was allowed on this network. Not you? Turn it off in Settings → Phone.",
        "KivoBot phone access",
      ],
    ]);
    expect(allowed.json.pairingReadyAt).not.toBeNull();
    expect((await manage(daemon, desk, "POST", "/code")).status).toBe(409);
    c.advance(PAIR_GRACE_MS);
    expect((await manage(daemon, desk, "POST", "/code")).status).toBe(200);
    // Allowed and open already: asking again does nothing and sends nothing.
    await manage(daemon, desk, "POST", "/network/allow");
    expect(notified).toHaveLength(sent + 1);
    const again = await phoneSocket(allowed.json.port ?? 0, paired.cookie);
    await until(() => again.frames.find((f) => f.t === "hello"));
    again.ws.close();

    // Back home: that network was allowed when phone access was turned on.
    router = found(HOME);
    expect(daemon.phone.check().state).toBe("on");
  });

  test("a router lookup that fails keeps an open listener open for two checks, then closes it", async () => {
    router = { status: "failed" };
    for (let i = 1; i < MAX_LOOKUP_FAILURES; i++) {
      expect(daemon.phone.check()).toMatchObject({ state: "on", networkProblem: null });
    }
    const closed = daemon.phone.check();
    expect(closed).toMatchObject({
      state: "paused",
      url: null,
      port: null,
      networkProblem: "unidentified",
    });
    // One good answer in between starts the count again.
    router = found(HOME);
    expect(daemon.phone.check().state).toBe("on");
    router = { status: "failed" };
    expect(daemon.phone.check().state).toBe("on");
    router = found(HOME);
    expect(daemon.phone.check().state).toBe("on");
    router = { status: "failed" };
    expect(daemon.phone.check().state).toBe("on");
  });

  test("after a failed lookup the listener never opens and no network is remembered", async () => {
    router = { status: "failed" };
    await daemon.stop();
    daemon = await start(dir, { port: 0, testLoopback: true, network, now: c.now });
    desk = await signIn(daemon.launchUrl());
    const before = networks();
    expect(daemon.phone.status()).toMatchObject({
      enabled: true,
      state: "paused",
      url: null,
      networkProblem: "unidentified",
    });
    // "Try again" while it still fails: nothing is allowed, remembered, or announced.
    const sent = notified.length;
    const tried = await manage(daemon, desk, "POST", "/network/allow");
    expect(tried.json).toMatchObject({
      state: "paused",
      url: null,
      networkProblem: "unidentified",
    });
    expect(networks()).toBe(before);
    expect(notified).toHaveLength(sent);
    expect((await manage(daemon, desk, "POST", "/code")).status).toBe(409);
    // Turned off and on while it fails: on, but closed, with nothing remembered.
    await manage(daemon, desk, "POST", "/enabled", { on: false });
    daemon.store.meta.set(NETWORKS_KEY, "[]");
    const on = await manage(daemon, desk, "POST", "/enabled", { on: true });
    expect(on.json).toMatchObject({
      enabled: true,
      state: "paused",
      url: null,
      port: null,
      networkProblem: "unidentified",
    });
    expect(networks()).toBe("[]");
    // The lookup works again: "Try again" allows the network and opens the listener.
    router = found(HOME);
    const ok = await manage(daemon, desk, "POST", "/network/allow");
    expect(ok.json).toMatchObject({ state: "on", networkProblem: null });
    const stored = JSON.parse(networks()) as NetworkId[];
    expect(stored).toHaveLength(1);
    expect(stored[0]?.gatewayMac).toBe(HOME);
    home = stored[0] ?? null;
  });

  test("a network with no router is never allowed, and is not the same as a failed lookup", async () => {
    await manage(daemon, desk, "POST", "/enabled", { on: false });
    daemon.store.meta.set(NETWORKS_KEY, "[]");
    router = { status: "none" };
    const on = await manage(daemon, desk, "POST", "/enabled", { on: true });
    expect(on.json).toMatchObject({ state: "paused", url: null, networkProblem: "no_router" });
    const tried = await manage(daemon, desk, "POST", "/network/allow");
    expect(tried.json).toMatchObject({ state: "paused", networkProblem: "no_router" });
    expect(networks()).toBe("[]");
    // A stored network without a router address, as an older build wrote it, matches nothing.
    expect(home).not.toBeNull();
    daemon.store.meta.set(NETWORKS_KEY, JSON.stringify([{ ...home, gatewayMac: null }]));
    expect(daemon.phone.check()).toMatchObject({ state: "paused", url: null });
    router = { status: "failed" };
    expect(daemon.phone.check()).toMatchObject({ state: "paused", networkProblem: "unidentified" });
    // A third network with a router: paused, as a network the user has not allowed.
    router = found("aa:aa:aa:aa:aa:01");
    expect(daemon.phone.check()).toMatchObject({ state: "paused", networkProblem: null });
    expect((await daemon.phone.setEnabled(false)).state).toBe("off");
  });
});

describe("binding rules in the daemon", () => {
  const en0Only: NetworkProbe = {
    physical: () => new Set(["en0"]),
    router: () => ({ status: "failed" }),
  };

  // A real-looking Mac: en0 on a private address, with whatever the router lookup says.
  // The lookup never names a network here, so nothing is bound.
  for (const [status, problem] of [
    ["failed", "unidentified"],
    ["none", "no_router"],
  ] as const) {
    test(`a Mac whose router lookup says "${status}" binds nothing and remembers nothing`, async () => {
      const dir = mkdtempSync(join(tmpdir(), "kivobot-phone-"));
      const daemon = await start(dir, {
        port: 0,
        testLoopback: false,
        interfaces: () => ({ en0: iface("192.168.1.20") }),
        network: { physical: () => new Set(["en0"]), router: () => ({ status }) },
      });
      try {
        const on = await daemon.phone.setEnabled(true);
        expect(on).toMatchObject({
          enabled: true,
          state: "paused",
          url: null,
          port: null,
          networkProblem: problem,
        });
        expect(daemon.phone.allowNetwork()).toMatchObject({ state: "paused", url: null });
        expect(daemon.store.meta.get(NETWORKS_KEY) ?? "[]").toBe("[]");
        expect(daemon.phone.newCode()).toBeNull();
      } finally {
        await daemon.stop();
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  // None of these binds anything: each ends in a state with no listener.
  test("a private address on an interface the system does not name as Wi-Fi or Ethernet is not used", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobot-phone-"));
    const daemon = await start(dir, {
      port: 0,
      testLoopback: false,
      // A VPN, a virtual machine's network, and names a list of bad names would miss.
      interfaces: () => ({
        utun3: iface("10.8.0.2"),
        bridge100: iface("192.168.64.1"),
        feth0: iface("10.7.0.1"),
        en9: iface("192.168.2.1"),
      }),
      network: en0Only,
    });
    try {
      expect(await daemon.phone.setEnabled(true)).toMatchObject({ state: "no_address", url: null });
    } finally {
      await daemon.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("when the system cannot say which interfaces are physical, nothing is used", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobot-phone-"));
    const daemon = await start(dir, {
      port: 0,
      testLoopback: false,
      interfaces: () => ({ en0: iface("192.168.1.20") }),
      network: { physical: () => null, router: () => ({ status: "failed" }) },
    });
    try {
      expect(await daemon.phone.setEnabled(true)).toMatchObject({ state: "no_address", url: null });
    } finally {
      await daemon.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("turned on for another network: paused, with nothing bound", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobot-phone-"));
    let daemon = await start(dir, { port: 0, testLoopback: true });
    // As a daemon leaves it: turned on, and allowed on the home network only.
    daemon.store.meta.set(PHONE_ENABLED_KEY, "1");
    daemon.store.meta.set(
      NETWORKS_KEY,
      JSON.stringify([
        { interface: "en0", subnet: "192.168.1.0/24", gatewayMac: "00:1b:2c:3d:4e:5f" },
      ]),
    );
    await daemon.stop();
    // The Mac wakes up in a café with the same subnet and another router.
    daemon = await start(dir, {
      port: 0,
      testLoopback: false,
      interfaces: () => ({ en0: iface("192.168.1.20") }),
      network: {
        physical: () => new Set(["en0"]),
        router: () => ({ status: "found", mac: "11:22:33:44:55:66" }),
      },
    });
    try {
      expect(daemon.phone.status()).toMatchObject({
        enabled: true,
        state: "paused",
        url: null,
        port: null,
      });
      expect(daemon.phone.newCode()).toBeNull();
      expect(daemon.phone.check().state).toBe("paused");
    } finally {
      await daemon.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("turned on with no network remembered: paused until the user allows one", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobot-phone-"));
    let daemon = await start(dir, { port: 0, testLoopback: true });
    daemon.store.meta.set(PHONE_ENABLED_KEY, "1");
    await daemon.stop();
    daemon = await start(dir, { port: 0, testLoopback: true });
    try {
      expect(daemon.phone.status()).toMatchObject({ enabled: true, state: "paused", url: null });
      expect(daemon.phone.allowNetwork()).toMatchObject({ state: "on" });
    } finally {
      await daemon.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a computer with only public addresses gets no listener", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobot-phone-"));
    const daemon = await start(dir, {
      port: 0,
      testLoopback: false,
      network: en0Only,
      interfaces: () => ({
        lo0: [
          {
            address: "127.0.0.1",
            family: "IPv4",
            internal: true,
            netmask: "255.0.0.0",
            mac: "",
            cidr: null,
          },
        ],
        en0: [
          {
            address: "203.0.113.5",
            family: "IPv4",
            internal: false,
            netmask: "255.255.255.0",
            mac: "",
            cidr: null,
          },
        ],
      }),
    });
    try {
      const status = await daemon.phone.setEnabled(true);
      expect(status).toMatchObject({ enabled: true, state: "no_address", url: null, port: null });
      expect(daemon.phone.newCode()).toBeNull();
    } finally {
      await daemon.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("test mode from the environment needs dev mode", async () => {
    const { phoneOptionsFromEnv } = await import("./service");
    expect(phoneOptionsFromEnv({ KIVOBOT_PHONE_TEST_LOOPBACK: "1" }, false).testLoopback).toBe(
      false,
    );
    expect(phoneOptionsFromEnv({ KIVOBOT_PHONE_TEST_LOOPBACK: "1" }, true).testLoopback).toBe(true);
    expect(phoneOptionsFromEnv({}, true).port).toBe(47150);
    expect(() => phoneOptionsFromEnv({ KIVOBOT_PHONE_PORT: "x" }, true)).toThrow();
  });

  test("turned on before, it listens again after a restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobot-phone-"));
    let daemon = await start(dir, { port: 0, testLoopback: true });
    try {
      const first = await daemon.phone.setEnabled(true);
      await daemon.stop();
      daemon = await start(dir, { port: 0, testLoopback: true });
      const status = daemon.phone.status();
      expect(status).toMatchObject({ enabled: true, state: "on" });
      expect(status.fingerprint).toBe(first.fingerprint);
    } finally {
      await daemon.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
