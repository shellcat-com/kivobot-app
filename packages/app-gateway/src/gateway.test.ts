import { afterEach, describe, expect, test } from "bun:test";
import type { AppEvent, AppInfo } from "@kivobot/contracts";
import { FakeClock } from "@kivobot/core/clock";
import { EventHub } from "@kivobot/core/events";
import type { Logger } from "@kivobot/core/ports";
import { createMemoryStore } from "@kivobot/core/testing";
import { CATALOG, type CatalogApp } from "./catalog";
import { AppGateway, checkServerUrl } from "./gateway";
import { clientDocument, clientDocumentText } from "./oauth/client-file";
import { secretNames } from "./secrets";
import {
  FAKE_STDIO_SERVER,
  type FakeAuthServer,
  type FakeMcpServer,
  fakeProvider,
  memorySecretStore,
  startFakeAuthServer,
  startFakeMcpServer,
} from "./testing";
import { AppGatewayError } from "./types";

// The gateway against fake MCP servers and a fake authorization server (T19 acceptance).
// No real service is contacted and no browser opens: the test follows the sign-in page's
// redirect itself.

const cleanups: Array<() => Promise<unknown> | unknown> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function until(check: () => boolean, label: string, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await Bun.sleep(5);
  }
}

function online(id: string, serverUrl: string, signIn: CatalogApp["signIn"] = "oauth"): CatalogApp {
  return {
    id,
    name: id === "github" ? "GitHub" : "Notion",
    kind: "online",
    category: "notes",
    summary: "Test app.",
    serverUrl,
    signIn,
    closed: null,
  };
}

interface Rig {
  gateway: AppGateway;
  clock: FakeClock;
  store: ReturnType<typeof createMemoryStore>;
  secrets: ReturnType<typeof memorySecretStore>;
  events: AppEvent[];
  logLines: string[];
  info(appId: string): AppInfo;
}

function rig(
  catalog: readonly CatalogApp[],
  extra: {
    clientFile?: string | null;
    /** Strict address rules with this resolver, and this fetch under every request. */
    strict?: { lookup: (host: string) => Promise<string[]>; fetch?: typeof fetch };
    /**
     * Files served at public HTTPS addresses (M2, T45), such as the client file. Their hosts
     * resolve to a public address; every other request goes to the fake servers as before.
     */
    published?: Record<string, string>;
  } = {},
): Rig {
  const clock = new FakeClock(Date.now());
  const store = createMemoryStore();
  const logLines: string[] = [];
  const log: Logger = {
    info: (event, fields) => logLines.push(JSON.stringify({ event, ...fields })),
    warn: (event, fields) => logLines.push(JSON.stringify({ event, ...fields })),
    error: (event, fields) => logLines.push(JSON.stringify({ event, ...fields })),
  };
  const hub = new EventHub(store, clock, log);
  const events: AppEvent[] = [];
  hub.subscribe({ event: (_seq, event) => events.push(event) });
  const secrets = memorySecretStore();
  const gateway = new AppGateway({
    store,
    hub,
    clock,
    log,
    settings: () => ({ oauthClientFileUrl: extra.clientFile ?? null }),
    secrets,
    catalog,
    clientVersion: "test",
    backoffMs: [1_000, 2_000, 4_000],
    link: { probeTimeoutMs: 5_000, connectTimeoutMs: 10_000 },
    addresses: extra.strict
      ? { lookup: extra.strict.lookup }
      : extra.published
        ? { testLoopback: true, lookup: async () => ["93.184.216.34"] }
        : { testLoopback: true },
    ...(extra.strict?.fetch ? { fetch: extra.strict.fetch } : {}),
    ...(extra.published ? { fetch: publishing(extra.published) } : {}),
  });
  gateway.start();
  cleanups.push(() => gateway.stop());
  return { gateway, clock, store, secrets, events, logLines, info: (id) => gateway.get(id) };
}

/** A fetch that answers for the published addresses, by Host header, and passes the rest on. */
function publishing(files: Record<string, string>): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const host = new Headers(init?.headers).get("host") ?? url.host;
    const named = `https://${host}${url.pathname}`;
    if (named in files) {
      return new Response(files[named], { headers: { "content-type": "application/json" } });
    }
    if (url.hostname === "93.184.216.34") return new Response("Not found", { status: 404 });
    return fetch(input, init);
  }) as typeof fetch;
}

/** Plays the browser: opens the sign-in page and returns where it sends the browser back. */
async function approve(signInUrl: string): Promise<URL> {
  const res = await fetch(signInUrl, { redirect: "manual" });
  expect(res.status).toBe(302);
  return new URL(res.headers.get("location") as string);
}

async function signedIn(
  options: { era?: "modern" | "legacy"; echoAuth?: boolean } = {},
): Promise<{ r: Rig; as: FakeAuthServer; mcp: FakeMcpServer }> {
  const as = startFakeAuthServer();
  const mcp = startFakeMcpServer({
    era: options.era ?? "modern",
    auth: { authorizationServer: as.url, valid: (t) => as.isValid(t) },
    echoAuth: options.echoAuth ?? false,
  });
  cleanups.push(
    () => as.stop(),
    () => mcp.stop(),
  );
  const r = rig([online("notion", mcp.url)]);
  const { signInUrl } = await r.gateway.connect("notion");
  const back = await approve(signInUrl as string);
  const res = await fetch(back);
  expect(res.status).toBe(200);
  await until(() => r.info("notion").state === "connected", "connected");
  return { r, as, mcp };
}

/** Every place a token could leak to in the gateway: rows, levels, audit, events, log. */
function leakHaystack(r: Rig): string {
  return JSON.stringify({
    rows: r.store.appConnections.list(),
    levels: r.store.appConnections.list().map((a) => r.store.appToolLevels.list(a.appId)),
    audit: r.store.auditLog.list(1_000),
    events: r.events,
    log: r.logLines,
    apps: r.gateway.list(),
  });
}

describe("the catalogue", () => {
  test("lists every app, with the closed group and its reasons", () => {
    const r = rig(CATALOG);
    const apps = r.gateway.list();
    expect(apps.length).toBe(CATALOG.length);
    const closed = apps.filter((a) => a.availability === "needs_provider_approval");
    expect(closed.map((a) => a.id).sort()).toEqual(
      [
        "asana",
        "box",
        "dropbox",
        "figma",
        "gmail",
        "google-calendar",
        "google-drive",
        "hubspot",
        "microsoft-365",
        "slack",
        "whatsapp-business",
        "x",
      ].sort(),
    );
    for (const app of CATALOG.filter((a) => a.closed))
      expect(app.closed?.reason.length).toBeGreaterThan(10);
    expect(apps.filter((a) => a.kind === "mac").map((a) => a.id)).toEqual([
      "notes",
      "reminders",
      "calendar",
      "contacts",
      "mail",
      "messages",
    ]);
    for (const app of apps) {
      expect(app.state).toBe("not_connected");
      if (app.kind === "online") expect(app.host).not.toBeNull();
    }
    for (const app of CATALOG) {
      if (app.serverUrl) expect(new URL(app.serverUrl).protocol).toBe("https:");
    }
    expect(apps.find((a) => a.id === "github")?.availability).toBe("available");
  });

  test("Vercel and PagerDuty wait for the client file", () => {
    expect(
      rig(CATALOG)
        .gateway.list()
        .filter((a) => a.availability === "needs_client_file")
        .map((a) => a.id),
    ).toEqual(["vercel", "pagerduty"]);
    const withFile = rig(CATALOG, { clientFile: "https://kivobot.example/oauth/client.json" });
    expect(withFile.info("vercel").availability).toBe("available");
  });

  test("a closed app cannot connect", async () => {
    const r = rig(CATALOG);
    const error = await r.gateway.connect("slack").catch((e) => e);
    expect(error).toBeInstanceOf(AppGatewayError);
    expect(error.code).toBe("not_available");
    expect(error.message).toContain("Slack");
  });
});

describe("sign-in for an online app", () => {
  test("completes with PKCE S256, resource, and state, and refuses a wrong state", async () => {
    const as = startFakeAuthServer();
    const mcp = startFakeMcpServer({
      era: "modern",
      auth: { authorizationServer: as.url, valid: (t) => as.isValid(t) },
    });
    cleanups.push(
      () => as.stop(),
      () => mcp.stop(),
    );
    const r = rig([online("notion", mcp.url)]);

    const { app, signInUrl } = await r.gateway.connect("notion");
    expect(app.state).toBe("connecting");
    expect(signInUrl).not.toBeNull();
    const page = new URL(signInUrl as string);
    expect(page.origin).toBe(as.url);
    expect(page.searchParams.get("code_challenge_method")).toBe("S256");
    expect(page.searchParams.get("code_challenge")?.length).toBeGreaterThan(40);
    expect(page.searchParams.get("resource")).toBe(mcp.url);
    const state = page.searchParams.get("state") as string;
    expect(state.length).toBeGreaterThanOrEqual(43);
    const redirect = new URL(page.searchParams.get("redirect_uri") as string);
    expect(redirect.hostname).toBe("127.0.0.1");
    expect(redirect.pathname).toBe("/callback");
    // Dynamic registration, as a public client with the loopback address.
    expect(as.registrations).toHaveLength(1);
    expect(as.registrations[0]?.redirect_uris).toEqual([redirect.href]);
    expect(as.registrations[0]?.token_endpoint_auth_method).toBe("none");

    const back = await approve(signInUrl as string);
    expect(back.searchParams.get("state")).toBe(state);

    // A callback with a wrong state is refused, and the sign-in keeps waiting.
    const forged = new URL(back);
    forged.searchParams.set("state", "forged-state-value");
    const refused = await fetch(forged);
    expect(refused.status).toBe(400);
    expect(await refused.text()).not.toContain(back.searchParams.get("code") as string);
    expect(r.info("notion").state).toBe("connecting");
    expect(as.tokenRequests).toHaveLength(0);
    await expect(r.gateway.finishSignIn({ state: "", code: "x" })).rejects.toThrow("not valid");

    const ok = await fetch(back);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain("You are signed in");
    await until(() => r.info("notion").state === "connected", "connected");

    // The code exchange carried the verifier and the resource.
    const exchange = as.tokenRequests.find((p) => p.get("grant_type") === "authorization_code");
    expect(exchange?.get("code_verifier")?.length).toBeGreaterThan(40);
    expect(exchange?.get("resource")).toBe(mcp.url);
    // The same callback a second time is refused: a state works once.
    expect((await fetch(back).catch(() => null))?.status ?? 400).not.toBe(200);

    // The tokens are in the secret store, not in the gateway's rows, events, or log.
    const stored = await r.secrets.get(secretNames("notion").oauth);
    expect(stored).toContain(as.issued[0] as string);
    const haystack = leakHaystack(r);
    for (const token of as.issued) expect(haystack).not.toContain(token);

    // Tools come with effect marks and the default level each implies.
    const tools = await r.gateway.tools("notion");
    expect(tools.map((t) => [t.name, t.effect, t.level])).toEqual([
      ["echo", "read", "always_allow"],
      ["add_note", "change", "ask_first"],
      ["remove_all", "change", "ask_first"],
      ["plain", "unknown", "ask_first"],
    ]);
    const result = await r.gateway.call("notion", "echo", { text: "hello" });
    expect(result.text).toBe("echo:hello");
    expect(result.isError).toBe(false);
    expect(mcp.authHeaders.some((h) => h === `Bearer ${as.issued[0]}`)).toBe(true);
    expect(r.store.auditLog.list(50).map((a) => a.action)).toContain("app.sign_in");
  });

  test("with the client file set, the sign-in uses it instead of registering", async () => {
    const as = startFakeAuthServer({ clientFiles: true });
    const mcp = startFakeMcpServer({
      era: "legacy",
      auth: { authorizationServer: as.url, valid: (t) => as.isValid(t) },
    });
    cleanups.push(
      () => as.stop(),
      () => mcp.stop(),
    );
    const file = "https://kivobot.example/oauth/client.json";
    const r = rig([online("notion", mcp.url, "client_file")], {
      clientFile: file,
      published: { [file]: clientDocumentText(file) },
    });
    expect((await r.gateway.clientFile()).status).toBe("ok");
    const { signInUrl } = await r.gateway.connect("notion");
    expect(new URL(signInUrl as string).searchParams.get("client_id")).toBe(file);
    expect(as.registrations).toHaveLength(0);
    expect((await fetch(await approve(signInUrl as string))).status).toBe(200);
    await until(() => r.info("notion").state === "connected", "connected");
    expect((await r.gateway.call("notion", "echo", { text: "f" })).text).toBe("echo:f");
  });

  test("a client file the sign-in server cannot read is not used: KivoBot registers instead", async () => {
    const as = startFakeAuthServer({ clientFiles: true });
    const mcp = startFakeMcpServer({
      era: "modern",
      auth: { authorizationServer: as.url, valid: (t) => as.isValid(t) },
    });
    cleanups.push(
      () => as.stop(),
      () => mcp.stop(),
    );
    // The daemon's own address: a sign-in server out on the web cannot read it.
    const file = "https://127.0.0.1:47550/oauth/client.json";
    const r = rig([online("notion", mcp.url)], { clientFile: file });
    const info = await r.gateway.clientFile();
    expect(info.status).toBe("local");
    expect(info.message).toContain("on this Mac");
    expect(JSON.parse(info.document as string).client_id).toBe(file);
    const { signInUrl } = await r.gateway.connect("notion");
    expect(as.registrations).toHaveLength(1);
    expect(new URL(signInUrl as string).searchParams.get("client_id")).toBe("client-1");
  });

  test("a client file that is missing or wrong is reported and not used", async () => {
    const file = "https://kivobot.example/oauth/client.json";
    const missing = rig([], { clientFile: file, published: {} });
    expect((await missing.gateway.clientFile()).status).toBe("unreachable");
    const wrong = rig([], {
      clientFile: file,
      published: { [file]: clientDocumentText("https://someone-else.example/c.json") },
    });
    expect((await wrong.gateway.clientFile()).status).toBe("mismatch");
    const secret = rig([], {
      clientFile: file,
      published: {
        [file]: JSON.stringify({ ...clientDocument(file), client_secret: "nope" }),
      },
    });
    expect((await secret.gateway.clientFile()).status).toBe("mismatch");
    // Every redirect address must be KivoBot's loopback callback.
    const extra = rig([], {
      clientFile: file,
      published: {
        [file]: JSON.stringify({
          ...clientDocument(file),
          redirect_uris: ["http://127.0.0.1/callback", "https://evil.example/steal"],
        }),
      },
    });
    expect((await extra.gateway.clientFile()).status).toBe("mismatch");
    const none = rig([], {
      clientFile: file,
      published: { [file]: JSON.stringify({ ...clientDocument(file), redirect_uris: [] }) },
    });
    expect((await none.gateway.clientFile()).status).toBe("mismatch");
    const huge = rig([], {
      clientFile: file,
      published: { [file]: `${clientDocumentText(file)}${" ".repeat(70 * 1024)}` },
    });
    expect((await huge.gateway.clientFile()).message).toContain("too large");
    const root = rig([], { clientFile: "https://kivobot.example/" });
    expect((await root.gateway.clientFile()).message).toContain("path");
    expect((await rig([]).gateway.clientFile()).status).toBe("not_set");
  });

  test("no client file and no registration: the app needs a client id, then signs in with it", async () => {
    const as = startFakeAuthServer({ registration: false, preRegistered: ["kivobot-by-hand"] });
    const mcp = startFakeMcpServer({
      era: "modern",
      auth: { authorizationServer: as.url, valid: (t) => as.isValid(t) },
    });
    cleanups.push(
      () => as.stop(),
      () => mcp.stop(),
    );
    const r = rig([online("notion", mcp.url)]);
    expect(r.info("notion").needsClient).toBe(false);
    const first = await r.gateway.connect("notion");
    expect(first.signInUrl).toBeNull();
    expect(first.app.state).toBe("error");
    expect(first.app.needsClient).toBe(true);
    expect(first.app.error).toContain("Paste a client id");

    const saved = r.gateway.setClientId("notion", "  kivobot-by-hand ");
    expect(saved.clientId).toBe("kivobot-by-hand");
    expect(saved.needsClient).toBe(false);
    const { signInUrl } = await r.gateway.connect("notion");
    expect(new URL(signInUrl as string).searchParams.get("client_id")).toBe("kivobot-by-hand");
    expect(as.registrations).toHaveLength(0);
    expect((await fetch(await approve(signInUrl as string))).status).toBe(200);
    await until(() => r.info("notion").state === "connected", "connected");
    expect((await r.gateway.call("notion", "echo", { text: "id" })).text).toBe("echo:id");

    // Disconnect ends the sign-in, but keeps the client id the user registered.
    await r.gateway.disconnect("notion");
    expect(r.info("notion").clientId).toBe("kivobot-by-hand");
    expect(r.gateway.setClientId("notion", null).clientId).toBeNull();
    expect(r.store.auditLog.list(50).filter((e) => e.action === "app.client_id")).toHaveLength(2);
  });

  test("a pasted client id comes before the client file and before registration", async () => {
    const as = startFakeAuthServer({ clientFiles: true, preRegistered: ["mine"] });
    const mcp = startFakeMcpServer({
      era: "modern",
      auth: { authorizationServer: as.url, valid: (t) => as.isValid(t) },
    });
    cleanups.push(
      () => as.stop(),
      () => mcp.stop(),
    );
    const file = "https://kivobot.example/oauth/client.json";
    const r = rig([online("notion", mcp.url)], {
      clientFile: file,
      published: { [file]: clientDocumentText(file) },
    });
    r.gateway.setClientId("notion", "mine");
    const { signInUrl } = await r.gateway.connect("notion");
    expect(new URL(signInUrl as string).searchParams.get("client_id")).toBe("mine");
    expect(as.registrations).toHaveLength(0);
  });

  test("a client id makes Vercel available, and is refused where it cannot be used", () => {
    const r = rig(CATALOG);
    expect(r.info("vercel").availability).toBe("needs_client_file");
    expect(r.info("vercel").needsClient).toBe(true);
    const vercel = r.gateway.setClientId("vercel", "kivobot-vercel");
    expect(vercel.availability).toBe("available");
    expect(vercel.reason).toBeNull();
    expect(() => r.gateway.setClientId("notes", "x")).toThrow("client id");
    expect(() => r.gateway.setClientId("github", "x")).toThrow("client id");
    expect(() => r.gateway.setClientId("slack", "x")).toThrow("approved");
    // Printable ASCII only: no control or invisible characters.
    for (const bad of ["kb\u0000x", "kb\u200Bx", "kb\nx", "ключ"]) {
      expect(() => r.gateway.setClientId("vercel", bad)).toThrow("plain symbols");
    }
    expect(r.gateway.setClientId("vercel", "abc-123_.~:/@").clientId).toBe("abc-123_.~:/@");
  });

  test("a cancelled sign-in goes back to Connect", async () => {
    const as = startFakeAuthServer();
    const mcp = startFakeMcpServer({
      era: "modern",
      auth: { authorizationServer: as.url, valid: (t) => as.isValid(t) },
    });
    cleanups.push(
      () => as.stop(),
      () => mcp.stop(),
    );
    const r = rig([online("notion", mcp.url)]);
    const { signInUrl } = await r.gateway.connect("notion");
    as.denyNext = true;
    const back = await approve(signInUrl as string);
    expect((await fetch(back)).status).toBe(200);
    await until(() => r.info("notion").state === "not_connected", "not connected");
    expect(r.info("notion").error).toBe("The sign-in was cancelled.");
  });

  test("an app that does not advertise PKCE S256 is refused before any browser opens", async () => {
    const as = startFakeAuthServer({ codeChallengeMethods: null });
    const mcp = startFakeMcpServer({
      era: "modern",
      auth: { authorizationServer: as.url, valid: (t) => as.isValid(t) },
    });
    cleanups.push(
      () => as.stop(),
      () => mcp.stop(),
    );
    const r = rig([online("notion", mcp.url)]);
    const { app, signInUrl } = await r.gateway.connect("notion");
    expect(signInUrl).toBeNull();
    expect(app.state).toBe("error");
    expect(app.error).toContain("PKCE");
  });

  test("a sign-in that nobody finishes times out", async () => {
    const as = startFakeAuthServer();
    const mcp = startFakeMcpServer({
      era: "modern",
      auth: { authorizationServer: as.url, valid: (t) => as.isValid(t) },
    });
    cleanups.push(
      () => as.stop(),
      () => mcp.stop(),
    );
    const r = rig([online("notion", mcp.url)]);
    const { signInUrl } = await r.gateway.connect("notion");
    const back = await approve(signInUrl as string);
    r.clock.advance(10 * 60_000);
    expect(r.info("notion").state).toBe("not_connected");
    expect(r.info("notion").error).toContain("timed out");
    expect(await fetch(back).catch(() => null)).toBeNull();
  });

  test("a token is refreshed before it expires, and a refused refresh asks for a reconnect", async () => {
    const { r, as, mcp } = await signedIn();
    const first = as.issued[0] as string;
    const firstSaved = JSON.parse((await r.secrets.get(secretNames("notion").oauth)) as string);
    // Five minutes before the hour is up, the refresh runs.
    r.clock.advance(3_600_000 - 5 * 60_000);
    await until(
      () => as.tokenRequests.some((p) => p.get("grant_type") === "refresh_token"),
      "a refresh",
    );
    expect(r.clock.now()).toBeLessThan(firstSaved.expires_at);
    await until(() => as.issued.length === 4, "new tokens");
    expect(as.isValid(first)).toBe(false);
    const refreshed = as.tokenRequests.find((p) => p.get("grant_type") === "refresh_token");
    expect(refreshed?.get("resource")).toBe(mcp.url);
    expect((await r.gateway.call("notion", "echo", { text: "after" })).text).toBe("echo:after");

    as.refuseRefresh = true;
    r.clock.advance(3_600_000 - 5 * 60_000);
    await until(() => r.info("notion").state === "needs_reconnect", "needs reconnect");
    expect(r.info("notion").error).toContain("Reconnect");
    expect(await r.secrets.get(secretNames("notion").oauth)).toBeNull();
    const error = await r.gateway.call("notion", "echo", {}).catch((e) => e);
    expect(error.code).toBe("needs_reconnect");
    const haystack = leakHaystack(r);
    for (const token of as.issued) expect(haystack).not.toContain(token);
  });

  test("a token revoked on the provider's side ends in needs_reconnect", async () => {
    const { r, as } = await signedIn();
    as.revokeAll();
    const error = await r.gateway.call("notion", "echo", {}).catch((e) => e);
    expect(error).toBeInstanceOf(AppGatewayError);
    expect(error.code).toBe("needs_reconnect");
    expect(r.info("notion").state).toBe("needs_reconnect");
  });

  test("after a restart, nothing connects until something uses the app", async () => {
    const { r, as, mcp } = await signedIn();
    await r.gateway.stop();
    const before = mcp.requests.length;
    // A new gateway on the same store and secrets, as after a daemon restart.
    const log: Logger = { info() {}, warn() {}, error() {} };
    const again = new AppGateway({
      store: r.store,
      hub: new EventHub(r.store, r.clock, log),
      clock: r.clock,
      log,
      settings: () => ({ oauthClientFileUrl: null }),
      secrets: r.secrets,
      catalog: [online("notion", mcp.url)],
      addresses: { testLoopback: true },
    });
    again.start();
    cleanups.push(() => again.stop());
    await Bun.sleep(100);
    expect(mcp.requests.length).toBe(before);
    expect(again.get("notion").state).toBe("connected");
    expect((await again.call("notion", "echo", { text: "lazy" })).text).toBe("echo:lazy");
    expect(mcp.requests.length).toBeGreaterThan(before);
    expect(as.registrations).toHaveLength(1);
  });
});

describe("token apps and custom connectors", () => {
  test("a token app connects to a legacy server with its token", async () => {
    const token = "kivotest-pat-0123456789abcdef";
    const mcp = startFakeMcpServer({
      era: "legacy",
      auth: { authorizationServer: "http://127.0.0.1:9", valid: (t) => t === token },
    });
    cleanups.push(() => mcp.stop());
    const r = rig([online("github", mcp.url, "token")]);
    await expect(r.gateway.connect("github")).rejects.toThrow("personal access token");
    const { app, signInUrl } = await r.gateway.connect("github", { token });
    expect(signInUrl).toBeNull();
    expect(app.state).toBe("connected");
    expect((await r.gateway.call("github", "echo", { text: "x" })).text).toBe("echo:x");
    expect(r.store.appConnections.get("github")?.meta).toMatchObject({ protocol: "2025-11-25" });
    expect(leakHaystack(r)).not.toContain(token);

    const wrong = await r.gateway.connect("github", { token: "kivotest-pat-wrong" });
    expect(wrong.app.state).toBe("needs_reconnect");
    expect(wrong.app.error).toContain("refused the token");
  });

  test("a custom web address connects without a token, and a token to an OAuth app is refused", async () => {
    const mcp = startFakeMcpServer({ era: "modern" });
    cleanups.push(() => mcp.stop());
    const r = rig([online("notion", "https://mcp.notion.example/mcp")]);
    await expect(r.gateway.connect("notion", { token: "x" })).rejects.toThrow("sign-in page");
    const app = await r.gateway.addCustom({ name: "Local", url: mcp.url });
    expect(app.kind).toBe("custom");
    expect(app.state).toBe("connected");
    expect(app.host).toBe(new URL(mcp.url).host);
    expect(r.gateway.list().at(-1)?.id).toBe(app.id);
    expect((await r.gateway.call(app.id, "echo", { text: "c" })).text).toBe("echo:c");
  });

  for (const era of ["modern", "legacy"] as const) {
    test(`a ${era} custom command starts, lists its tools, and stops with nothing left behind`, async () => {
      const r = rig([]);
      const app = await r.gateway.addCustom({
        name: "Stdio",
        command: `"${process.execPath}" "${FAKE_STDIO_SERVER}" ${era} --helper`,
      });
      expect(app.state).toBe("connected");
      expect(app.host).toBeNull();
      expect((await r.gateway.tools(app.id)).map((t) => t.name)).toEqual(["echo", "pids"]);
      const pids = JSON.parse((await r.gateway.call(app.id, "pids", {})).text) as {
        server: number;
        helper: number;
      };
      expect(alive(pids.server)).toBe(true);
      expect(alive(pids.helper)).toBe(true);
      await r.gateway.disconnect(app.id);
      await until(() => !alive(pids.server) && !alive(pids.helper), "every process gone");
      expect(r.info(app.id).state).toBe("not_connected");
    });
  }

  test("a command that does not exist fails with a plain message and no retry", async () => {
    const r = rig([]);
    const app = await r.gateway.addCustom({
      name: "Missing",
      command: "kivobot-no-such-command --x",
    });
    expect(app.state).toBe("error");
    expect(app.error).toContain("could not start");
    expect(r.clock.pending()).toBe(0);
  });

  test("server addresses must be HTTPS, except on this Mac", () => {
    expect(checkServerUrl("https://mcp.example.com/mcp")).toBe("https://mcp.example.com/mcp");
    expect(checkServerUrl("http://127.0.0.1:3000/mcp")).toBe("http://127.0.0.1:3000/mcp");
    expect(() => checkServerUrl("http://mcp.example.com/mcp")).toThrow("https://");
    expect(() => checkServerUrl("https://user:pw@mcp.example.com/mcp")).toThrow("token field");
  });
});

describe("connectors from the MCP registry (M2, T45)", () => {
  test("the registry entry gives the logo and is kept through a Disconnect", async () => {
    const mcp = startFakeMcpServer({ era: "modern" });
    cleanups.push(() => mcp.stop());
    const r = rig([]);
    const registry = {
      name: "com.example/notes",
      iconUrl: "https://notes.example.com/icon-128.png",
      website: "notes.example.com",
    };
    const app = await r.gateway.addCustom({ name: "Example Notes", url: mcp.url, registry });
    expect(app.state).toBe("connected");
    expect(r.gateway.logoHint(app.id)).toEqual({
      iconUrl: registry.iconUrl,
      website: registry.website,
    });
    expect(r.gateway.registryLinks().get("com.example/notes")).toBe(app.id);
    expect(r.store.auditLog.list(5)[0]?.detail).toMatchObject({ registry: "com.example/notes" });
    await r.gateway.disconnect(app.id);
    expect(r.gateway.registryLinks().get("com.example/notes")).toBe(app.id);
    expect(r.gateway.logoHint(app.id)?.iconUrl).toBe(registry.iconUrl);
    // One added by hand has no hint, so its logo comes from its server's site.
    const own = await r.gateway.addCustom({ name: "Own", url: mcp.url });
    expect(r.gateway.logoHint(own.id)).toBeNull();
  });
});

describe("registry connectors follow the public-only rule (T45 review)", () => {
  test("a registry connector on a private address is refused; the same address by hand is not", async () => {
    const seen: string[] = [];
    const mcp = startFakeMcpServer({ era: "modern" });
    cleanups.push(() => mcp.stop());
    const proxy = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      seen.push(url.hostname);
      return fetch(new URL(url.pathname + url.search, mcp.url), init);
    }) as typeof fetch;
    const r = rig([], { strict: { lookup: async () => ["10.0.0.9"], fetch: proxy } });
    const registry = { name: "com.example/office", iconUrl: null, website: null };
    await expect(
      r.gateway.addCustom({ name: "Office", url: "https://office.example.test/mcp", registry }),
    ).rejects.toThrow("private network address");
    expect(seen).toEqual([]);
    const own = await r.gateway.addCustom({
      name: "Office",
      url: "https://office.example.test/mcp",
    });
    expect(own.state).toBe("connected");
  });
});

describe("drops and reconnects", () => {
  for (const era of ["modern", "legacy"] as const) {
    test(`a ${era} server that drops: a call fails clearly, then the link comes back`, async () => {
      let mcp = startFakeMcpServer({ era });
      const port = mcp.port;
      cleanups.push(() => mcp.stop());
      const r = rig([]);
      const app = await r.gateway.addCustom({ name: "Flaky", url: mcp.url });
      expect(app.state).toBe("connected");

      await mcp.stop();
      const error = await r.gateway.call(app.id, "echo", { text: "during" }).catch((e) => e);
      expect(error).toBeInstanceOf(AppGatewayError);
      expect(error.code).toBe("unreachable");
      expect(error.message).toContain("cannot be reached right now");
      expect(r.info(app.id).state).toBe("error");

      mcp = startFakeMcpServer({ era, port });
      r.clock.advance(1_000);
      await until(() => r.info(app.id).state === "connected", "reconnected");
      expect((await r.gateway.call(app.id, "echo", { text: "after" })).text).toBe("echo:after");
    });
  }

  test("a custom server that exits is started again after the backoff", async () => {
    const r = rig([]);
    const app = await r.gateway.addCustom({
      name: "Crashy",
      command: `"${process.execPath}" "${FAKE_STDIO_SERVER}" modern`,
    });
    const first = JSON.parse((await r.gateway.call(app.id, "pids", {})).text).server as number;
    process.kill(first, "SIGKILL");
    await until(() => r.info(app.id).state === "error", "the drop");
    const error = await r.gateway.call(app.id, "pids", {}).catch((e) => e);
    expect(error.code).toBe("unreachable");
    r.clock.advance(1_000);
    await until(() => r.info(app.id).state === "connected", "started again");
    const second = JSON.parse((await r.gateway.call(app.id, "pids", {})).text).server as number;
    expect(second).not.toBe(first);
    await r.gateway.disconnect(app.id);
    await until(() => !alive(second), "stopped");
  });

  test("after every retry fails, the app shows Reconnect and the next use tries once", async () => {
    let mcp = startFakeMcpServer({ era: "modern" });
    const port = mcp.port;
    cleanups.push(() => mcp.stop());
    const r = rig([]);
    const app = await r.gateway.addCustom({ name: "Gone", url: mcp.url });
    await mcp.stop();
    await r.gateway.call(app.id, "echo", {}).catch(() => {});
    for (const wait of [1_000, 2_000, 4_000]) {
      r.clock.advance(wait);
      await until(
        () => r.clock.pending() > 0 || r.info(app.id).error?.includes("Reconnect") === true,
        "next try",
      );
    }
    await until(() => r.info(app.id).error?.includes("Press Reconnect") === true, "gave up");
    mcp = startFakeMcpServer({ era: "modern", port });
    expect((await r.gateway.call(app.id, "echo", { text: "back" })).text).toBe("echo:back");
    expect(r.info(app.id).state).toBe("connected");
  });
});

describe("tool levels", () => {
  test("levels follow the hints, the user's choice stays, and Blocked refuses a call", async () => {
    const mcp = startFakeMcpServer({ era: "modern" });
    cleanups.push(() => mcp.stop());
    const r = rig([]);
    const app = await r.gateway.addCustom({ name: "Levels", url: mcp.url });
    const set = await r.gateway.setToolLevel(app.id, "add_note", "always_allow");
    expect(set.level).toBe("always_allow");
    await r.gateway.setToolLevel(app.id, "remove_all", "blocked");
    const error = await r.gateway.call(app.id, "remove_all", {}).catch((e) => e);
    expect(error.code).toBe("blocked");
    await expect(r.gateway.setToolLevel(app.id, "nope", "blocked")).rejects.toThrow("no tool");

    // A new tool from a list change starts at its default. The user's levels stay.
    mcp.addTool({ name: "lookup", description: "Looks up.", readOnly: true });
    await until(
      () => r.store.appToolLevels.list(app.id).some((t) => t.tool === "lookup"),
      "the new tool",
    );
    const levels = Object.fromEntries(
      (await r.gateway.tools(app.id)).map((t) => [t.name, t.level]),
    );
    expect(levels).toEqual({
      echo: "always_allow",
      add_note: "always_allow",
      remove_all: "blocked",
      plain: "ask_first",
      lookup: "always_allow",
    });
  });
});

describe("This Mac apps", () => {
  test("a registered provider connects, and a tool that sends never gets Always allow", async () => {
    const r = rig(CATALOG);
    const mail = fakeProvider("mail", [
      {
        name: "search",
        title: "Search mail",
        description: "",
        inputSchema: { type: "object" },
        effect: "read",
      },
      {
        name: "send",
        title: "Send mail",
        description: "",
        inputSchema: { type: "object" },
        effect: "change",
        alwaysAsk: true,
      },
    ]);
    await expect(r.gateway.connect("mail")).rejects.toThrow("cannot use Mail");
    cleanups.push(r.gateway.registerProvider(mail));
    expect(() => r.gateway.registerProvider(fakeProvider("notion", []))).toThrow();

    // The tools show before Connect.
    expect((await r.gateway.tools("mail")).map((t) => [t.name, t.level])).toEqual([
      ["search", "always_allow"],
      ["send", "ask_first"],
    ]);
    const { app } = await r.gateway.connect("mail");
    expect(app.state).toBe("connected");
    await expect(r.gateway.setToolLevel("mail", "send", "always_allow")).rejects.toThrow(
      "always asks",
    );
    expect((await r.gateway.call("mail", "search", { q: "x" })).text).toBe('search:{"q":"x"}');
    expect(mail.calls).toEqual([{ name: "search", args: { q: "x" } }]);

    mail.setStatus({ state: "needs_permission", message: "Allow Terminal to control Mail." });
    const again = await r.gateway.connect("mail");
    expect(again.app.state).toBe("error");
    expect(again.app.error).toBe("Allow Terminal to control Mail.");
  });

  test("a sign-in a restart cut off goes back to Connect", () => {
    const r = rig(CATALOG);
    const now = new Date().toISOString();
    r.store.appConnections.upsert({
      appId: "notion",
      kind: "online",
      name: "Notion",
      url: "https://mcp.notion.com/mcp",
      command: null,
      state: "connecting",
      host: "mcp.notion.com",
      error: null,
      connectedAt: null,
      meta: {},
      createdAt: now,
      updatedAt: now,
    });
    r.gateway.start();
    expect(r.info("notion").state).toBe("not_connected");
    expect(r.events.at(-1)).toMatchObject({ type: "app.updated", app: { id: "notion" } });
  });
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// ---- Round 1: the contract additions and the Codex review of e6307cf ----

describe("contract additions", () => {
  test("AppInfo.reason says why an app is not available, and is null otherwise", async () => {
    const r = rig(CATALOG);
    const apps = new Map(r.gateway.list().map((a) => [a.id, a]));
    expect(apps.get("slack")?.reason).toBe("Slack lets only apps it has approved connect.");
    expect(apps.get("vercel")?.reason).toContain("client file");
    expect(apps.get("notion")?.reason).toBeNull();
    expect(apps.get("notes")?.reason).toBeNull();
    expect(
      rig(CATALOG, { clientFile: "https://kivobot.example/c.json" }).info("vercel").reason,
    ).toBeNull();
    const mcp = startFakeMcpServer({ era: "modern" });
    cleanups.push(() => mcp.stop());
    const custom = await r.gateway.addCustom({ name: "Mine", url: mcp.url });
    expect(custom.reason).toBeNull();
  });

  test("removeCustom deletes a custom connector, its levels, and its secrets, and refuses a catalogue app", async () => {
    const token = "kivotest-remove-0123456789";
    const mcp = startFakeMcpServer({
      era: "modern",
      auth: { authorizationServer: "http://127.0.0.1:9", valid: (t) => t === token },
    });
    cleanups.push(() => mcp.stop());
    const r = rig(CATALOG);
    const app = await r.gateway.addCustom({ name: "Gone soon", url: mcp.url, token });
    expect(app.state).toBe("connected");
    await r.gateway.setToolLevel(app.id, "add_note", "blocked");
    await r.gateway.removeCustom(app.id);
    expect(r.gateway.list().some((a) => a.id === app.id)).toBe(false);
    expect(r.store.appConnections.get(app.id)).toBeNull();
    expect(r.store.appToolLevels.list(app.id)).toEqual([]);
    expect([...r.secrets.values.keys()].some((k) => k.startsWith(`apps/${app.id}/`))).toBe(false);
    await expect(r.gateway.removeCustom("notion")).rejects.toThrow("Only a custom connector");
    await expect(r.gateway.removeCustom(app.id)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("secrets an app sends back are cleaned (review 1)", () => {
  async function checkClean(r: Rig, appId: string, token: string): Promise<void> {
    const tools = await r.gateway.tools(appId);
    expect(tools.some((t) => t.name.includes(token))).toBe(false);
    const whoami = tools.find((t) => t.name === "whoami");
    expect(JSON.stringify(whoami)).not.toContain(token);
    expect(whoami?.description).toBe("Signed in with Bearer [redacted]");
    expect(JSON.stringify(whoami?.inputSchema)).toContain("[redacted]");
    const result = await r.gateway.call(appId, "whoami", {});
    expect(JSON.stringify(result)).not.toContain(token);
    expect(result.text).toContain("You are [redacted]");
    expect(result.structuredContent).toEqual({
      token: "[redacted]",
      nested: { "[redacted]": ["[redacted]"] },
    });
    const error = await r.gateway.call(appId, "explode", {}).catch((e) => e);
    expect(error).toBeInstanceOf(AppGatewayError);
    expect(error.message).not.toContain(token);
    expect(error.message).toContain("[redacted]");
    expect(leakHaystack(r)).not.toContain(token);
  }

  test("a pasted token echoed by a modern server", async () => {
    const token = "kivotest-pasted-5d2e8c1b9a77";
    const mcp = startFakeMcpServer({
      era: "modern",
      auth: { authorizationServer: "http://127.0.0.1:9", valid: (t) => t === token },
      echoAuth: true,
    });
    cleanups.push(() => mcp.stop());
    const r = rig([online("github", mcp.url, "token")]);
    expect((await r.gateway.connect("github", { token })).app.state).toBe("connected");
    await checkClean(r, "github", token);
  });

  test("an OAuth access token echoed by a legacy server", async () => {
    const { r, as } = await signedIn({ era: "legacy", echoAuth: true });
    await checkClean(r, "notion", as.issued[0] as string);
  });
});

describe("credentials in a custom address are refused (review 2)", () => {
  test("query names that look like a credential, and a user name", async () => {
    const mcp = startFakeMcpServer({ era: "modern" });
    cleanups.push(() => mcp.stop());
    const r = rig([]);
    for (const query of [
      "?token=abc123456",
      "?api_key=abc123456",
      "?Access_Token=abc123456",
      "?auth=abc123456",
      "?client-secret=abc123456",
      "?password=abc123456",
      "?x=1&key=abc123456",
    ]) {
      await expect(
        r.gateway.addCustom({ name: "Leaky", url: `${mcp.url}${query}` }),
      ).rejects.toThrow("token field");
    }
    const userinfo = mcp.url.replace("http://", "http://me:pw@");
    await expect(r.gateway.addCustom({ name: "Leaky", url: userinfo })).rejects.toThrow(
      "token field",
    );
    expect(r.store.appConnections.list()).toEqual([]);
    const fine = await r.gateway.addCustom({ name: "Fine", url: `${mcp.url}?team=blue` });
    expect(fine.state).toBe("connected");
  });
});

describe("address rules after DNS (review 3)", () => {
  /** A fetch that serves an `https://<host>/...` address from the fake on 127.0.0.1. */
  function proxyTo(target: FakeMcpServer, seen: string[]): typeof fetch {
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      // The request goes to the checked IP address and names the host in its Host header.
      seen.push(new Headers(init?.headers).get("host") ?? url.host);
      return fetch(new URL(url.pathname + url.search, target.url), init);
    }) as typeof fetch;
  }

  test("a catalogue app on a private address is refused before any request", async () => {
    const seen: string[] = [];
    const mcp = startFakeMcpServer({ era: "modern" });
    cleanups.push(() => mcp.stop());
    const r = rig([online("notion", "https://mcp.example.test/mcp")], {
      strict: { lookup: async () => ["10.0.0.5"], fetch: proxyTo(mcp, seen) },
    });
    const { app, signInUrl } = await r.gateway.connect("notion");
    expect(signInUrl).toBeNull();
    expect(app.state).toBe("error");
    expect(app.error).toContain("private network address");
    expect(seen).toEqual([]);
    expect(r.clock.pending()).toBe(0);
  });

  test("a sign-in server on a private address is refused", async () => {
    const seen: string[] = [];
    const as = startFakeAuthServer();
    const mcp = startFakeMcpServer({
      era: "modern",
      // The server sends clients to a sign-in server on the private network.
      auth: { authorizationServer: "https://auth.internal.test", valid: (t) => as.isValid(t) },
      publicBase: "https://mcp.example.test",
    });
    cleanups.push(
      () => as.stop(),
      () => mcp.stop(),
    );
    const lookup = async (host: string) =>
      host === "auth.internal.test" ? ["10.0.0.7"] : ["93.184.216.34"];
    const r = rig([online("notion", "https://mcp.example.test/mcp")], {
      strict: { lookup, fetch: proxyTo(mcp, seen) },
    });
    const { app, signInUrl } = await r.gateway.connect("notion");
    expect(signInUrl).toBeNull();
    expect(app.state).toBe("error");
    expect(app.error).toContain("auth.internal.test: it is a private network address");
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((host) => host === "mcp.example.test")).toBe(true);
  });

  test("the check runs on every request: a name that moves to the metadata address is refused", async () => {
    const seen: string[] = [];
    const mcp = startFakeMcpServer({ era: "modern" });
    cleanups.push(() => mcp.stop());
    let answer = "10.0.0.9";
    const r = rig([], { strict: { lookup: async () => [answer], fetch: proxyTo(mcp, seen) } });
    // A private address is fine for a custom connector the user added.
    const app = await r.gateway.addCustom({
      name: "Office",
      url: "https://office.example.test/mcp",
    });
    expect(app.state).toBe("connected");
    expect((await r.gateway.call(app.id, "echo", { text: "a" })).text).toBe("echo:a");
    const before = seen.length;
    answer = "169.254.169.254";
    const error = await r.gateway.call(app.id, "echo", { text: "b" }).catch((e) => e);
    expect(error).toBeInstanceOf(AppGatewayError);
    expect(error.message).toContain("link-local, metadata");
    expect(seen.length).toBe(before);
  });

  test("custom connectors: plain HTTP only on this Mac, never to a name that points here", async () => {
    const r = rig([], { strict: { lookup: async () => ["127.0.0.1"] } });
    await expect(
      r.gateway.addCustom({ name: "LAN", url: "http://192.168.1.20/mcp" }),
    ).rejects.toThrow("https://");
    await expect(
      r.gateway.addCustom({ name: "Sneaky", url: "https://points-home.example.test/mcp" }),
    ).rejects.toThrow("points to this Mac");
    await expect(
      r.gateway.addCustom({ name: "Meta", url: "https://169.254.169.254/latest" }),
    ).rejects.toThrow("metadata");
  });
});

describe("refreshes and disconnect (review 4)", () => {
  test("a refresh that finishes after Disconnect stores nothing", async () => {
    const { r, as } = await signedIn();
    let release = () => {};
    as.holdRefresh = new Promise<void>((done) => {
      release = done;
    });
    r.clock.advance(3_600_000 - 5 * 60_000);
    await until(
      () => as.tokenRequests.some((p) => p.get("grant_type") === "refresh_token"),
      "a refresh",
    );
    const disconnecting = r.gateway.disconnect("notion");
    await Bun.sleep(50);
    release();
    await disconnecting;
    await until(() => as.issued.length === 4, "the refresh answer");
    await Bun.sleep(50);
    expect([...r.secrets.values.keys()].filter((k) => k.startsWith("apps/notion/"))).toEqual([]);
    expect(r.info("notion").state).toBe("not_connected");
  });

  test("a new connection during a refresh waits for it instead of refreshing twice", async () => {
    const { r, as } = await signedIn();
    let release = () => {};
    as.holdRefresh = new Promise<void>((done) => {
      release = done;
    });
    r.clock.advance(3_600_000 - 5 * 60_000);
    await until(
      () => as.tokenRequests.some((p) => p.get("grant_type") === "refresh_token"),
      "a refresh",
    );
    // Connect again: the gateway replaces the app's parts while the refresh still runs.
    const connecting = r.gateway.connect("notion");
    await Bun.sleep(200);
    expect(as.tokenRequests.filter((p) => p.get("grant_type") === "refresh_token")).toHaveLength(1);
    release();
    const { app } = await connecting;
    expect(app.state).toBe("connected");
    expect(as.tokenRequests.filter((p) => p.get("grant_type") === "refresh_token")).toHaveLength(1);
    expect((await r.gateway.call("notion", "echo", { text: "x" })).text).toBe("echo:x");
  });
});

describe("process groups and provider close (review 5 and 6)", () => {
  test("when a custom server exits by itself, the helpers it started stop too", async () => {
    const r = rig([]);
    const app = await r.gateway.addCustom({
      name: "Leaves helpers",
      command: `"${process.execPath}" "${FAKE_STDIO_SERVER}" modern --helper`,
    });
    const pids = JSON.parse((await r.gateway.call(app.id, "pids", {})).text) as {
      server: number;
      helper: number;
    };
    // Only the server dies. Its helper is still in its process group.
    process.kill(pids.server, "SIGKILL");
    await until(() => !alive(pids.helper), "the helper gone", 6_000);
    await r.gateway.disconnect(app.id);
  });

  test("a registered provider is closed on Disconnect and on stop", async () => {
    const r = rig(CATALOG);
    const mail = fakeProvider("mail", [
      { name: "search", title: "Search", description: "", inputSchema: {}, effect: "read" },
    ]);
    r.gateway.registerProvider(mail);
    await r.gateway.connect("mail");
    await r.gateway.call("mail", "search", {});
    await r.gateway.disconnect("mail");
    expect(mail.closed()).toBe(1);
    await r.gateway.connect("mail");
    await r.gateway.call("mail", "search", {});
    await r.gateway.stop();
    expect(mail.closed()).toBe(2);
  });
});
