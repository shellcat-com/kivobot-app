import { networkInterfaces } from "node:os";
import type { RpcMethod } from "@kivobot/contracts";
import type { Logger } from "@kivobot/core/ports";
import type { Server } from "bun";
import { Hono } from "hono";
import { UPLOAD_MAX_REQUEST_BYTES } from "../http/attachments";
import { readCookie } from "../http/auth";
import { staticResponse } from "../http/static";
import type { Handler } from "../rpc";
import { randomToken } from "../tokens";
import type { Socket, SocketData } from "../ws/protocol";
import { CARDS_ONLY_MESSAGE, filterForAccess, handlersForAccess } from "./access";
import {
  bindable,
  bindHost,
  candidateAddresses,
  type InterfaceTable,
  type LanAddress,
  sameAddress,
  urlHost,
} from "./addresses";
import { loadOrCreatePhoneCert, type PhoneCert } from "./cert";
import {
  cleanDeviceName,
  MAX_DEVICES,
  type MetaKeeper,
  PHONE_ACCESS,
  type PhoneAccess,
  type PhoneDevice,
  PhoneDevices,
} from "./devices";
import {
  limitedLogger,
  OpenRequests,
  PHONE_LIMITS,
  sourceKey,
  UploadBudget,
  type UploadRefusal,
} from "./limits";
import {
  allowed,
  loopbackProbe,
  NETWORKS_KEY,
  type NetworkId,
  type NetworkProbe,
  networkOf,
  type RouterLookup,
  readNetworks,
  systemProbe,
  withNetwork,
} from "./network";
import { type NotifyRun, phoneNotifier, systemNotifyRun } from "./notify";
import { Pairing } from "./pairing";

// Phone access (T54). Off by default. When the user turns it on in Settings, the daemon
// opens a second listener, over HTTPS, on this computer's local network address only (see
// addresses.ts). Nothing here opens a port on the router or talks to any outside service.
//
// It is turned on for the network the Mac is on at that moment (network.ts). On any other
// network the listener stays closed and the state is "paused" until the user allows it
// there.
//
// The listener serves the web app, the pairing routes, the WebSocket, app logos, and the
// chat attachment routes. Nothing else: no /auth, no /mcp, no Finder or System Settings
// routes, and none of the routes that manage phone access, which only the Mac's own page
// can reach (manage.ts).
//
// Every request must carry the listener's own Host (blocks DNS rebinding). Every request
// that is not a GET must carry its own Origin. The WebSocket needs both and a paired
// phone's cookie. A phone's cookie never works on the Mac's listener, and the Mac's
// session cookie never works here: each listener reads only its own cookie.
//
// A program on this Mac that can reach the Mac's own page could turn phone access on. So
// each time it is turned on, a network is allowed, or a phone pairs, the daemon itself
// sends a macOS notification at that moment (notify.ts). No page has to be open for it,
// and no page can take it back. For the first 10 seconds after phone access is turned on
// or a network is allowed, no pairing code is shown or works, so the notification is on
// screen before a phone can pair. An alert is also kept for the page's banner until the
// user dismisses it. Dismissing the banner changes nothing that was already sent.

export const PHONE_COOKIE = "__Host-kivobot_phone";
/** The cookie's lifetime: the longest browsers keep one. The phone stays paired on the Mac until revoked. */
export const PHONE_COOKIE_MAX_AGE_S = 400 * 24 * 60 * 60;
export const PHONE_ENABLED_KEY = "phone_enabled";
export const PHONE_ALERTS_KEY = "phone_alerts";
const MAX_ALERTS = 20;
/** The port the phone listener tries first, so a phone's bookmark keeps working. */
export const DEFAULT_PHONE_PORT = 47150;
const PAIR_BODY_MAX = 2048;
/** After phone access is turned on or a network is allowed: no pairing code for this long. */
export const PAIR_GRACE_MS = 10_000;
/** Checks in a row that may fail to read the router before an open listener closes. */
export const MAX_LOOKUP_FAILURES = 3;
/** WebSocket close code for a phone that was unpaired, or a listener that closed. */
export const PHONE_CLOSE_CODE = 4401;
/** WebSocket close code for a phone whose access changed. The page connects again. */
export const PHONE_ACCESS_CHANGED_CODE = 4402;

/** "paused": turned on, but this network is not one the user allowed. */
export type PhoneState = "off" | "on" | "no_address" | "paused" | "failed";

/** Something the user should know happened, kept until they dismiss it. */
export interface PhoneAlert {
  id: string;
  kind: "turned_on" | "paired";
  /** For "paired": the phone's name and id. */
  name: string | null;
  deviceId: string | null;
  at: string;
}

export interface PhoneStatus {
  enabled: boolean;
  state: PhoneState;
  /** The address to open on the phone, such as https://192.168.1.20:47150/. */
  url: string | null;
  address: string | null;
  port: number | null;
  fingerprint: string | null;
  code: string | null;
  codeExpiresAt: string | null;
  /** When a pairing code can first be shown. null when it can be shown now. */
  pairingReadyAt: string | null;
  /**
   * Why this network cannot be allowed. "unidentified": the router could not be read, try
   * again. "no_router": the network has no router to know it by. null otherwise.
   */
  networkProblem: "unidentified" | "no_router" | null;
  devices: Array<PhoneDevice & { online: boolean }>;
}

export interface PhoneOptions {
  /** The port to try first. 0 picks any free port (tests). */
  port: number;
  portAttempts: number;
  /**
   * Test mode: bind 127.0.0.1 instead of a local network address. The daemon honours it
   * only in dev mode (KIVOBOT_DEV=1).
   */
  testLoopback: boolean;
  /**
   * Opt-in VPN companion access: allow binding Tailscale (100.64.0.0/10) or WireGuard
   * private addresses in addition to LAN Wi-Fi/Ethernet. Off by default.
   */
  allowVpn?: boolean;
  /** This computer's interfaces. Tests pass a table. */
  interfaces?: () => InterfaceTable;
  /** Which interfaces are physical, and the router's address. Tests pass a fake. */
  network?: NetworkProbe;
  /**
   * Runs the notification command. Tests pass a fake. null sends nothing. Left out, it is
   * osascript on macOS, and nothing in test mode.
   */
  notify?: NotifyRun | null;
  /** How often the address is checked again while phone access is on. */
  checkEveryMs?: number;
  now?: () => number;
}

/** The phone listener's settings from the environment. */
export function phoneOptionsFromEnv(
  env: Record<string, string | undefined>,
  dev: boolean,
): PhoneOptions {
  const port = env.KIVOBOT_PHONE_PORT ? Number(env.KIVOBOT_PHONE_PORT) : DEFAULT_PHONE_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`KIVOBOT_PHONE_PORT is not a port: ${env.KIVOBOT_PHONE_PORT}`);
  }
  return {
    port,
    portAttempts: 20,
    testLoopback: dev && env.KIVOBOT_PHONE_TEST_LOOPBACK === "1",
    allowVpn: env.KIVOBOT_PHONE_ALLOW_VPN === "1",
  };
}

export interface SharedSockets {
  open(ws: Socket): void;
  /** `log` takes the lines about this one message. */
  message(
    ws: Socket,
    text: string,
    handlers: Map<RpcMethod, Handler<RpcMethod>>,
    log?: Logger,
  ): void;
  /** Ends the socket's waiting handlers and takes it off the broadcast list. */
  close(ws: Socket): void;
}

/** The phone side of the routes the Mac's page also has: auth is the phone's. */
export interface PhoneRouteAuth {
  sessionOk(req: Request): boolean;
  originOk(req: Request): boolean;
  /** What a phone may do with attachments. */
  guard: {
    message: string;
    reads(req: Request): boolean;
    writes(req: Request): boolean;
    upload(req: Request, bytes: number): UploadRefusal | null;
  };
}

export interface PhoneDeps {
  dataDir: string;
  webDir: string | null;
  meta: MetaKeeper;
  log: Logger;
  handlers: Map<RpcMethod, Handler<RpcMethod>>;
  sockets: SharedSockets;
  nextSocketId(): number;
  /**
   * Mounts app logos and attachments on the phone listener's app, with the phone's auth.
   * `log` is the listener's own logger, which limits repeated lines.
   */
  mountRoutes(app: Hono, auth: PhoneRouteAuth, log: Logger): void;
}

export interface PhoneService {
  status(): PhoneStatus;
  setEnabled(on: boolean): Promise<PhoneStatus>;
  /** Allows phone access on the network this Mac is on now. */
  allowNetwork(): PhoneStatus;
  /**
   * A new pairing code. Null while the listener is closed, and for the first 10 seconds
   * after phone access was turned on or a network was allowed.
   */
  newCode(): PhoneStatus | null;
  cancelCode(): PhoneStatus;
  revoke(id: string): boolean;
  setAccess(id: string, access: PhoneAccess): boolean;
  alerts(): PhoneAlert[];
  dismissAlert(id: string): boolean;
  /** Runs the check that the timer runs: tests call it after they change the network. */
  check(): PhoneStatus;
  /** Closes the listener. Phone access stays on for the next start. */
  stop(): Promise<void>;
}

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
};

/** The paths the phone listener answers, besides the web app's own files. */
function routeAllowed(method: string, path: string): boolean {
  if (path === "/ws") return method === "GET";
  if (path === "/healthz") return method === "GET";
  if (path === "/phone/info") return method === "GET";
  if (path === "/phone/pair" || path === "/phone/forget") return method === "POST";
  if (path.startsWith("/app-icons/")) return method === "GET";
  if (path === "/attachments/upload") return method === "POST";
  if (/^\/attachments\/[^/]+\/[^/]+$/.test(path)) return method === "GET" || method === "DELETE";
  // Everything else is the web app's own files, read only. These prefixes are routes on the
  // Mac's listener and never pages here.
  if (/^\/(auth|mcp|phone|apps|attachments|app-icons|\.well-known)(\/|$)/.test(path)) return false;
  return method === "GET" || method === "HEAD";
}

class Listener {
  readonly host: string;
  readonly origin: string;
  constructor(
    readonly address: LanAddress,
    readonly server: Server<SocketData>,
  ) {
    this.host = `${urlHost(address)}:${server.port}`.toLowerCase();
    this.origin = `https://${this.host}`;
  }
}

function isAlert(value: unknown): value is PhoneAlert {
  const a = value as Partial<PhoneAlert> | null;
  return (
    typeof a === "object" &&
    a !== null &&
    typeof a.id === "string" &&
    (a.kind === "turned_on" || a.kind === "paired") &&
    (a.name === null || typeof a.name === "string") &&
    (a.deviceId === null || typeof a.deviceId === "string") &&
    typeof a.at === "string"
  );
}

export function startPhone(deps: PhoneDeps, options: PhoneOptions): PhoneService {
  const now = options.now ?? Date.now;
  const devices = new PhoneDevices(deps.meta, now);
  const pairing = new Pairing(now);
  const interfaces = options.interfaces;
  // Test mode binds 127.0.0.1 and asks the system nothing, unless a test passes a probe.
  const probe = options.network ?? (options.testLoopback ? loopbackProbe() : systemProbe());
  // Everything the listener logs goes through this: a flood of refused requests writes a
  // few lines and a count, not a line each.
  const log = limitedLogger(deps.log, now);
  const notifier = phoneNotifier({
    log,
    now,
    run:
      options.notify !== undefined
        ? options.notify
        : options.testLoopback
          ? null
          : systemNotifyRun(),
  });
  const openRequests = new OpenRequests();
  const uploads = new UploadBudget(now);
  let enabled = deps.meta.get(PHONE_ENABLED_KEY) === "1";
  let listener: Listener | null = null;
  let cert: PhoneCert | null = null;
  let state: PhoneState = "off";
  let networkProblem: PhoneStatus["networkProblem"] = null;
  /** Checks in a row in which the router of the open listener's network could not be read. */
  let lookupFailures = 0;
  /** No pairing code is shown or made before this time. */
  let graceUntil = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  /** Open phone sockets, by socket id, with the phone each belongs to and its access then. */
  const open = new Map<number, { ws: Socket | null; deviceId: string; access: PhoneAccess }>();
  /** The address each request came from. */
  const sources = new WeakMap<Request, string>();

  const handlersFor: Record<PhoneAccess, Map<RpcMethod, Handler<RpcMethod>>> = {
    full: handlersForAccess(deps.handlers, "full"),
    cards: handlersForAccess(deps.handlers, "cards"),
  };

  function hostOk(req: Request): boolean {
    const host = req.headers.get("host");
    return listener !== null && host !== null && host.toLowerCase() === listener.host;
  }
  function originOk(req: Request): boolean {
    return listener !== null && req.headers.get("origin") === listener.origin;
  }
  /** Reads a native mobile client's `Authorization: Bearer <token>` header. */
  function readBearer(header: string | null): string | null {
    if (!header) return null;
    const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
    return match?.[1] ?? null;
  }
  function deviceOf(req: Request): PhoneDevice | null {
    return (
      devices.find(readCookie(req.headers.get("cookie"), PHONE_COOKIE)) ??
      devices.find(readBearer(req.headers.get("authorization")))
    );
  }
  const fullAccess = (req: Request) => deviceOf(req)?.access === "full";
  const routeAuth: PhoneRouteAuth = {
    sessionOk(req) {
      const device = deviceOf(req);
      if (device) devices.touch(device.id);
      return device !== null;
    },
    originOk,
    // A cards phone answers cards. Chat files are not cards, so it neither reads nor
    // changes them. A full phone's uploads are counted.
    guard: {
      message: CARDS_ONLY_MESSAGE,
      reads: fullAccess,
      writes: fullAccess,
      upload(req, bytes) {
        const device = deviceOf(req);
        if (!device) return "rate";
        const refused = uploads.take(device.id, bytes);
        if (refused) log.warn("phone.upload_refused", { reason: refused });
        return refused;
      },
    },
  };

  function cookie(token: string): string {
    return `${PHONE_COOKIE}=${token}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=${PHONE_COOKIE_MAX_AGE_S}`;
  }

  /** Closes every open socket of one phone, or of all phones. */
  function closeSockets(deviceId: string | null, reason: string, code = PHONE_CLOSE_CODE): void {
    for (const [id, entry] of open) {
      if (deviceId !== null && entry.deviceId !== deviceId) continue;
      open.delete(id);
      if (!entry.ws) continue;
      // From here nothing more goes to this socket: no event, and no reply from a request
      // that is still running.
      entry.ws.data.gone = true;
      // Off the broadcast list at once, whether or not the phone answers the close. This
      // also aborts the socket's handlers that wait on the user.
      deps.sockets.close(entry.ws);
      entry.ws.close(code, reason);
    }
  }

  function readAlerts(): PhoneAlert[] {
    try {
      const value = JSON.parse(deps.meta.get(PHONE_ALERTS_KEY) ?? "[]") as unknown;
      return Array.isArray(value) ? value.filter(isAlert) : [];
    } catch {
      return [];
    }
  }
  function writeAlerts(alerts: PhoneAlert[]): void {
    deps.meta.set(PHONE_ALERTS_KEY, JSON.stringify(alerts.slice(-MAX_ALERTS)));
  }
  function addAlert(kind: PhoneAlert["kind"], device: PhoneDevice | null): void {
    // One "turned on" alert is enough: a newer one replaces it.
    const kept = readAlerts().filter((a) => kind !== "turned_on" || a.kind !== "turned_on");
    writeAlerts([
      ...kept,
      {
        id: randomToken().slice(0, 16),
        kind,
        name: device?.name ?? null,
        deviceId: device?.id ?? null,
        at: new Date(now()).toISOString(),
      },
    ]);
  }

  const app = new Hono();
  app.use("*", async (c, next) => {
    if (!hostOk(c.req.raw)) return c.text("Forbidden", 403);
    if (!routeAllowed(c.req.method, c.req.path)) return c.text("Not found", 404);
    const reads = c.req.method === "GET" || c.req.method === "HEAD";
    if (!reads && !originOk(c.req.raw)) return c.json({ ok: false, problem: "origin" }, 403);
    await next();
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) c.header(key, value);
    if (c.req.path.startsWith("/phone/")) c.header("cache-control", "no-store");
  });
  app.get("/healthz", (c) => c.json({ ok: true }));
  app.get("/phone/info", (c) => {
    const device = deviceOf(c.req.raw);
    return c.json({
      paired: device !== null,
      device: device ? { name: device.name, access: device.access } : null,
      fingerprint: cert?.fingerprint ?? null,
    });
  });
  app.post("/phone/pair", async (c) => {
    const declared = Number(c.req.header("content-length"));
    if (
      c.req.header("transfer-encoding") !== undefined ||
      !Number.isSafeInteger(declared) ||
      declared > PAIR_BODY_MAX
    ) {
      c.header("connection", "close");
      return c.json({ ok: false, problem: "invalid" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as {
      code?: unknown;
      name?: unknown;
      client?: unknown;
    } | null;
    if (typeof body?.code !== "string" || body.code.length > 32) {
      return c.json({ ok: false, problem: "invalid" }, 400);
    }
    const nativeClient = body.client === "native";
    const already = deviceOf(c.req.raw);
    if (already)
      return c.json({ ok: true, device: { name: already.name, access: already.access } });
    if (devices.count() >= MAX_DEVICES) return c.json({ ok: false, problem: "full" }, 409);
    const result = pairing.attempt(body.code, sources.get(c.req.raw) ?? "unknown");
    if (!result.ok) {
      // The code itself is never logged.
      log.warn("phone.pair_refused", { problem: result.problem });
      if (result.problem === "locked") {
        return c.json(
          { ok: false, problem: "locked", lockedUntil: new Date(result.lockedUntil).toISOString() },
          429,
        );
      }
      // One answer for a wrong code, a used one, an ended one, and none at all.
      return c.json({ ok: false, problem: "wrong" }, 401);
    }
    const added = devices.add(cleanDeviceName(body.name));
    if (!added) return c.json({ ok: false, problem: "full" }, 409);
    addAlert("paired", added.device);
    log.info("phone.paired", { device: added.device.id });
    notifier.send({ kind: "paired", name: added.device.name });
    c.header("set-cookie", cookie(added.token));
    return c.json({
      ok: true,
      ...(nativeClient ? { token: added.token } : {}),
      device: {
        ...(nativeClient ? { id: added.device.id } : {}),
        name: added.device.name,
        access: added.device.access,
      },
    });
  });
  app.post("/phone/forget", (c) => {
    const device = deviceOf(c.req.raw);
    if (device) {
      forget(device.id);
      log.info("phone.forgotten", { device: device.id });
    }
    c.header(
      "set-cookie",
      `${PHONE_COOKIE}=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`,
    );
    return c.json({ ok: true });
  });
  deps.mountRoutes(app, routeAuth, log);
  app.get(
    "*",
    (c) => staticResponse(deps.webDir, new URL(c.req.url).pathname) ?? c.text("Not found", 404),
  );

  /** Unpairs a phone: its sockets close and its alert and upload count go. */
  function forget(id: string): boolean {
    if (!devices.revoke(id)) return false;
    closeSockets(id, "This phone was unpaired");
    uploads.forget(id);
    writeAlerts(readAlerts().filter((a) => a.deviceId !== id));
    return true;
  }

  /** Answers one request that is not from a paired phone, or passes a paired phone's on. */
  function answer(
    req: Request,
    srv: Server<SocketData>,
    device: PhoneDevice | null,
  ): Response | Promise<Response> | undefined {
    const path = new URL(req.url).pathname;
    if (path !== "/ws") return app.fetch(req);
    if (!hostOk(req) || !originOk(req)) {
      log.warn("phone.ws_refused", { reason: "host_or_origin" });
      return new Response("Forbidden", { status: 403 });
    }
    if (!device) {
      log.warn("phone.ws_refused", { reason: "cookie" });
      return new Response("Unauthorized", { status: 401 });
    }
    const id = deps.nextSocketId();
    open.set(id, { ws: null, deviceId: device.id, access: device.access });
    devices.touch(device.id);
    const data: SocketData = { id, subscribed: false, filter: filterForAccess(device.access) };
    if (srv.upgrade(req, { data })) return undefined;
    open.delete(id);
    return new Response("Upgrade failed", { status: 400 });
  }

  function serve(address: LanAddress, keys: PhoneCert): Server<SocketData> {
    // Checked here too, right before binding: nothing but a local (or opted-in VPN) address is ever bound.
    if (
      !bindable(address.address, { testLoopback: options.testLoopback, allowVpn: options.allowVpn })
    ) {
      throw new Error("refused to bind an address that is not on the local network");
    }
    const attempts = options.port === 0 ? 1 : options.portAttempts;
    let lastError: unknown = null;
    for (let i = 0; i < attempts; i++) {
      try {
        return Bun.serve<SocketData, never>({
          hostname: bindHost(address),
          port: options.port === 0 ? 0 : options.port + i,
          tls: { cert: keys.certPem, key: keys.keyPem },
          // A connection that sends nothing closes after 30 seconds.
          idleTimeout: PHONE_LIMITS.idleSeconds,
          maxRequestBodySize: UPLOAD_MAX_REQUEST_BYTES,
          async fetch(req, srv) {
            // An IPv4 address, or an IPv6 /64: what the sender is counted under.
            const from = sourceKey(srv.requestIP(req)?.address ?? "unknown");
            sources.set(req, from);
            const device = deviceOf(req);
            if (device) {
              // A paired phone's upload may take longer than 30 seconds.
              srv.timeout(req, PHONE_LIMITS.pairedIdleSeconds);
              return answer(req, srv, device);
            }
            // Bun does not report connections, so open requests are counted: without a
            // paired phone's cookie, one source may have 8 open at once, and all sources
            // together 64.
            const entered = openRequests.enter(from);
            if (entered !== "ok") {
              log.warn("phone.refused", {
                reason: entered === "total" ? "too_many_open_all" : "too_many_open",
              });
              return new Response("Too many requests", {
                status: 429,
                headers: { connection: "close", "retry-after": "5" },
              });
            }
            // The place is held until the answer is handed to Bun, not until its body has
            // reached the reader: Bun.serve does not say when that is (see limits.ts).
            try {
              return await answer(req, srv, null);
            } finally {
              openRequests.leave(from);
            }
          },
          websocket: {
            maxPayloadLength: 1024 * 1024,
            idleTimeout: 960,
            sendPings: true,
            open(ws) {
              const entry = open.get(ws.data.id);
              // Revoked or turned off between the upgrade and now.
              if (!entry || devices.get(entry.deviceId) === null) {
                open.delete(ws.data.id);
                ws.data.gone = true;
                ws.close(PHONE_CLOSE_CODE, "This phone is not paired");
                return;
              }
              entry.ws = ws;
              deps.sockets.open(ws);
            },
            message(ws, message) {
              const entry = open.get(ws.data.id);
              const device = entry ? devices.get(entry.deviceId) : null;
              if (!entry || !device) {
                open.delete(ws.data.id);
                ws.data.gone = true;
                ws.close(PHONE_CLOSE_CODE, "This phone is not paired");
                return;
              }
              // The socket's filter was chosen for the access it opened with.
              if (device.access !== entry.access) {
                closeSockets(device.id, "This phone's access changed", PHONE_ACCESS_CHANGED_CODE);
                return;
              }
              const text =
                typeof message === "string" ? message : Buffer.from(message).toString("utf8");
              deps.sockets.message(ws, text, handlersFor[device.access], log);
            },
            close(ws) {
              open.delete(ws.data.id);
              deps.sockets.close(ws);
            },
          },
        } as Parameters<typeof Bun.serve<SocketData, never>>[0]);
      } catch (error) {
        lastError = error;
      }
    }
    throw new Error(`No free port from ${options.port}: ${String(lastError)}`);
  }

  function closeListener(reason: string): void {
    closeSockets(null, reason);
    if (listener) {
      listener.server.stop(true);
      log.info("phone.listener_closed", {});
    }
    listener = null;
  }

  interface Candidate {
    address: LanAddress;
    /** Asks the system for the router, once. */
    lookup(): RouterLookup;
    /** The network the address is on. null when the lookup did not name one. */
    network(): NetworkId | null;
  }

  /** The addresses the listener may bind now, best first, each with its network. */
  function candidates(): Candidate[] {
    const table = interfaces?.() ?? networkInterfaces();
    const physical = options.testLoopback ? null : probe.physical(table);
    const found = candidateAddresses({
      testLoopback: options.testLoopback,
      allowVpn: options.allowVpn,
      physical,
      interfaces: table,
    });
    return found.map((address) => {
      let looked: RouterLookup | null = null;
      const lookup = () => {
        looked ??= probe.router(address.interface);
        return looked;
      };
      return { address, lookup, network: () => networkOf(address, lookup()) };
    });
  }

  /** Why none of these networks can be allowed, when none of them could be named. */
  function problemOf(found: Candidate[]): PhoneStatus["networkProblem"] {
    const all = found.map((c) => c.lookup().status);
    if (all.some((s) => s === "found" || s === "unchecked")) return null;
    return all.includes("failed") ? "unidentified" : "no_router";
  }

  function knownNetworks(): NetworkId[] {
    return readNetworks(deps.meta.get(NETWORKS_KEY));
  }
  function remember(network: NetworkId): void {
    deps.meta.set(NETWORKS_KEY, JSON.stringify(withNetwork(knownNetworks(), network)));
  }

  function moveTo(next: PhoneState, event: string): void {
    // The check runs every 15 seconds: a state is logged when it starts, not each time.
    if (state !== next && next !== "on" && next !== "off") log.warn(event, {});
    state = next;
  }

  /**
   * Opens, moves, or closes the listener to match the setting, this computer's addresses,
   * and the network it is on. The interface, its hardware address, the address, and the
   * network are all read again each time.
   */
  function reconcile(): void {
    log.flush();
    if (!enabled) {
      closeListener("Phone access was turned off");
      pairing.cancel();
      state = "off";
      networkProblem = null;
      lookupFailures = 0;
      return;
    }
    const found = candidates();
    const known = knownNetworks();
    const isAllowed = (c: Candidate) => {
      const network = c.network();
      return network !== null && allowed(known, network);
    };
    const bound = listener?.address ?? null;
    if (bound) {
      const current = found.find((c) => sameAddress(c.address, bound));
      if (current && isAllowed(current)) {
        lookupFailures = 0;
        state = "on";
        return;
      }
      // The router could not be read this time. That also happens on a network that did
      // not change, so an open listener stays open for a few checks. A listener is never
      // opened on such an answer, and a network is never remembered from one.
      if (current && current.lookup().status === "failed") {
        lookupFailures += 1;
        if (lookupFailures < MAX_LOOKUP_FAILURES) {
          state = "on";
          return;
        }
      }
      closeListener("The network changed");
      pairing.cancel();
    }
    lookupFailures = 0;
    if (found.length === 0) {
      networkProblem = null;
      moveTo("no_address", "phone.no_local_address");
      return;
    }
    // A network counts only when the system named it and the user allowed it.
    const pick = found.find(isAllowed);
    if (!pick) {
      networkProblem = problemOf(found);
      moveTo(
        "paused",
        networkProblem === null ? "phone.paused_on_this_network" : "phone.network_not_identified",
      );
      return;
    }
    networkProblem = null;
    try {
      cert ??= loadOrCreatePhoneCert(deps.dataDir, new Date(now()));
      listener = new Listener(pick.address, serve(pick.address, cert));
      state = "on";
      log.info("phone.listening", { kind: pick.address.kind, port: listener.server.port });
    } catch (error) {
      listener = null;
      state = "failed";
      log.error("phone.listen_failed", { message: String(error) });
    }
  }

  /**
   * Allows the network this computer is on now. False when it has no local address, or the
   * system did not name the network: nothing is remembered then.
   */
  function allowHere(): boolean {
    for (const candidate of candidates()) {
      const network = candidate.network();
      if (network === null) continue;
      remember(network);
      return true;
    }
    return false;
  }

  /** Ends any pairing code and holds back new ones for 10 seconds. */
  function startGrace(): void {
    pairing.cancel();
    graceUntil = now() + PAIR_GRACE_MS;
  }

  function watch(): void {
    if (timer) clearInterval(timer);
    timer = null;
    if (!enabled) return;
    timer = setInterval(reconcile, options.checkEveryMs ?? 15_000);
    timer.unref?.();
  }

  function status(): PhoneStatus {
    const p = pairing.state();
    const online = new Set([...open.values()].map((e) => e.deviceId));
    const port = listener?.server.port ?? null;
    const waiting = enabled && now() < graceUntil;
    const shown = listener !== null && !waiting;
    return {
      enabled,
      state,
      url: listener ? `${listener.origin}/` : null,
      address: listener?.address.address ?? null,
      port,
      fingerprint: cert?.fingerprint ?? null,
      code: shown ? p.code : null,
      codeExpiresAt: shown && p.expiresAt ? new Date(p.expiresAt).toISOString() : null,
      pairingReadyAt: waiting ? new Date(graceUntil).toISOString() : null,
      networkProblem: enabled && state === "paused" ? networkProblem : null,
      devices: devices.list().map((d) => ({ ...d, online: online.has(d.id) })),
    };
  }

  if (enabled) {
    reconcile();
    watch();
  }

  return {
    status,
    async setEnabled(on) {
      if (on && !enabled) {
        addAlert("turned_on", null);
        // Told at once, by the daemon itself, and before any pairing code can exist.
        notifier.send({ kind: "turned_on" });
        startGrace();
      }
      // Turned off: there is nothing left to warn about.
      if (!on) {
        writeAlerts(readAlerts().filter((a) => a.kind !== "turned_on"));
        graceUntil = 0;
      }
      enabled = on;
      deps.meta.set(PHONE_ENABLED_KEY, on ? "1" : "0");
      log.info(on ? "phone.turned_on" : "phone.turned_off", {});
      // Turned on here means allowed here: the network the Mac is on now, if the system
      // can name it. If not, the state is "paused" and the page says to try again.
      if (on) allowHere();
      reconcile();
      watch();
      return status();
    },
    allowNetwork() {
      // With the listener open there is nothing to allow.
      if (!enabled || listener) return status();
      if (allowHere()) {
        // It opens the listener on a new network, so the user is told, as for turning on.
        addAlert("turned_on", null);
        notifier.send({ kind: "network_allowed" });
        startGrace();
        log.info("phone.network_allowed", {});
      } else {
        log.warn("phone.network_not_allowed", {});
      }
      reconcile();
      return status();
    },
    newCode() {
      if (!listener || now() < graceUntil) return null;
      pairing.issue();
      return status();
    },
    cancelCode() {
      pairing.cancel();
      return status();
    },
    revoke(id) {
      const done = forget(id);
      if (done) log.info("phone.revoked", { device: id });
      return done;
    },
    setAccess(id, access) {
      if (!(PHONE_ACCESS as readonly string[]).includes(access)) return false;
      const before = devices.get(id)?.access;
      if (devices.setAccess(id, access) === null) return false;
      // Its sockets were opened for the old access: they close, and the page connects again.
      if (before !== access) {
        closeSockets(id, "This phone's access changed", PHONE_ACCESS_CHANGED_CODE);
        log.info("phone.access_changed", { device: id, access });
      }
      return true;
    },
    alerts: readAlerts,
    dismissAlert(id) {
      const alerts = readAlerts();
      const next = alerts.filter((a) => a.id !== id);
      if (next.length === alerts.length) return false;
      writeAlerts(next);
      return true;
    },
    check() {
      reconcile();
      return status();
    },
    async stop() {
      if (timer) clearInterval(timer);
      timer = null;
      closeListener("KivoBot is stopping");
      log.flush();
    },
  };
}
