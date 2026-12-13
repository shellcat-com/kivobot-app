import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CatalogApp } from "@kivobot/app-gateway";
import {
  type FakeAuthServer,
  type FakeMcpServer,
  fakeProvider,
  memorySecretStore,
  startFakeAuthServer,
  startFakeMcpServer,
} from "@kivobot/app-gateway/testing";
import type { AppEvent, LiveEvent, RpcMethod, RpcParams, RpcResult } from "@kivobot/contracts";
import { configFromEnv } from "../config";
import { type Daemon, startDaemon } from "../server";
import { RpcError_, signIn, TestClient } from "../testing/ws-client";
import { appsOf, keychainService } from "./apps";

// apps.* over the socket, on a daemon with its real database file and log, against fake app
// servers. The last test searches the database file, the log, and every event for the text
// of each token the fakes issued, and finds none (T19 acceptance).

const PAT = "kivotest-pat-4f1c9a7e2b6d8053";
const CUSTOM_TOKEN = "kivotest-custom-91ab27cd45ef";

let dir: string;
let daemon: Daemon;
let ws: TestClient;
let as: FakeAuthServer;
let notion: FakeMcpServer;
let github: FakeMcpServer;
let custom: FakeMcpServer;
const secrets = memorySecretStore();
const hubEvents: AppEvent[] = [];
const liveEvents: LiveEvent[] = [];
const results: unknown[] = [];

async function call<M extends RpcMethod>(m: M, p: RpcParams<M>): Promise<RpcResult<M>> {
  const r = await ws.request(m, p);
  results.push(r);
  return r;
}

async function until(check: () => boolean, label: string, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await Bun.sleep(10);
  }
}

function appEvents(id: string) {
  return ws.events
    .map((f) => f.e)
    .filter((e): e is Extract<AppEvent, { type: "app.updated" }> => e.type === "app.updated")
    .filter((e) => e.app.id === id);
}

beforeAll(async () => {
  as = startFakeAuthServer({ expiresIn: 4 });
  notion = startFakeMcpServer({
    era: "modern",
    auth: { authorizationServer: as.url, valid: (t) => as.isValid(t) },
  });
  github = startFakeMcpServer({
    era: "legacy",
    auth: { authorizationServer: as.url, valid: (t) => t === PAT },
  });
  custom = startFakeMcpServer({
    era: "legacy",
    auth: { authorizationServer: as.url, valid: (t) => t === CUSTOM_TOKEN },
  });
  const catalog: CatalogApp[] = [
    {
      id: "notion",
      name: "Notion",
      kind: "online",
      category: "notes",
      summary: "Test.",
      serverUrl: notion.url,
      signIn: "oauth",
      closed: null,
    },
    {
      id: "github",
      name: "GitHub",
      kind: "online",
      category: "developer",
      summary: "Test.",
      serverUrl: github.url,
      signIn: "token",
      closed: null,
    },
    {
      id: "mail",
      name: "Mail",
      kind: "mac",
      category: "messages",
      summary: "Test.",
      serverUrl: null,
      signIn: "mac",
      closed: null,
    },
    {
      id: "slack",
      name: "Slack",
      kind: "online",
      category: "messages",
      summary: "Test.",
      serverUrl: "https://mcp.slack.com/mcp",
      signIn: "oauth",
      closed: { availability: "needs_provider_approval", reason: "Slack must approve each app." },
    },
  ];
  dir = mkdtempSync(join(tmpdir(), "kivobotd-apps-"));
  daemon = await startDaemon(
    configFromEnv({
      KIVOBOT_DEV: "1",
      KIVOBOT_PORT: "0",
      KIVOBOT_DATA_DIR: dir,
      KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
      KIVOBOT_WEB_DIR: join(dir, "no-web"),
      KIVOBOT_MOCK_DELAY_SCALE: "0",
    }),
    { apps: { secrets, catalog, addresses: { testLoopback: true } }, connectionCatalog: [] },
  );
  daemon.runtime.hub.subscribe({
    event: (_seq, e) => hubEvents.push(e),
    live: (e) => liveEvents.push(e),
  });
  ws = await TestClient.connect(daemon.origin, await signIn(daemon.launchUrl()));
  const snap = await ws.request("app.snapshot", {});
  await ws.request("app.subscribe", { sinceSeq: snap.lastSeq });
});

afterAll(async () => {
  ws?.close();
  await daemon?.stop();
  await notion?.stop();
  await github?.stop();
  await custom?.stop();
  await as?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("apps.* over the socket", () => {
  test("apps.list returns the catalogue as AppInfo", async () => {
    const { apps } = await call("apps.list", {});
    expect(apps.map((a) => [a.id, a.state, a.availability, a.reason])).toEqual([
      ["notion", "not_connected", "available", null],
      ["github", "not_connected", "available", null],
      ["mail", "not_connected", "available", null],
      ["slack", "not_connected", "needs_provider_approval", "Slack must approve each app."],
    ]);
    expect(apps[0]?.host).toBe(new URL(notion.url).host);
  });

  test("apps.connect returns the sign-in page, and the callback connects the app", async () => {
    const { app, signInUrl } = await call("apps.connect", { appId: "notion" });
    expect(app.state).toBe("connecting");
    expect(signInUrl?.startsWith(`${as.url}/authorize?`)).toBe(true);
    const page = await fetch(signInUrl as string, { redirect: "manual" });
    const back = page.headers.get("location") as string;
    expect(new URL(back).hostname).toBe("127.0.0.1");
    expect((await fetch(back)).status).toBe(200);
    await until(() => appEvents("notion").some((e) => e.app.state === "connected"), "connected");
    expect(appEvents("notion").map((e) => e.app.state)).toContain("connecting");
  });

  test("apps.tools and apps.setToolLevel", async () => {
    const { tools } = await call("apps.tools", { appId: "notion" });
    expect(tools.map((t) => [t.name, t.effect, t.level])).toEqual([
      ["echo", "read", "always_allow"],
      ["add_note", "change", "ask_first"],
      ["remove_all", "change", "ask_first"],
      ["plain", "unknown", "ask_first"],
    ]);
    const set = await call("apps.setToolLevel", {
      appId: "notion",
      tool: "remove_all",
      level: "blocked",
    });
    expect(set).toEqual({ ...tools[2], level: "blocked" } as typeof set);
    await expect(
      ws.request("apps.setToolLevel", { appId: "notion", tool: "nope", level: "blocked" }),
    ).rejects.toBeInstanceOf(RpcError_);
  });

  test("the gateway calls a tool for a bot, and refreshes the token before it expires", async () => {
    const gateway = appsOf(daemon.runtime);
    expect(gateway).not.toBeNull();
    expect((await gateway?.call("notion", "echo", { text: "one" }))?.text).toBe("echo:one");
    // The token lives 4 seconds, so the refresh comes at 2.
    await until(
      () => as.tokenRequests.some((p) => p.get("grant_type") === "refresh_token"),
      "a refresh",
    );
    expect((await gateway?.call("notion", "echo", { text: "two" }))?.text).toBe("echo:two");
  });

  test("a token app and a custom connector with a token", async () => {
    await expect(ws.request("apps.connect", { appId: "github" })).rejects.toThrow(
      "personal access token",
    );
    const { app } = await call("apps.connect", { appId: "github", token: PAT });
    expect(app.state).toBe("connected");
    const added = await call("apps.addCustom", {
      name: "Team server",
      url: custom.url,
      token: CUSTOM_TOKEN,
    });
    expect(added.kind).toBe("custom");
    expect(added.state).toBe("connected");
    const gateway = appsOf(daemon.runtime);
    expect((await gateway?.call(added.id, "echo", { text: "c" }))?.text).toBe("echo:c");
    await expect(
      ws.request("apps.addCustom", { name: "Bad", url: "http://example.com/mcp" }),
    ).rejects.toThrow("https://");
  });

  test("apps.disconnect deletes the sign-in and goes back to Connect", async () => {
    expect(await call("apps.disconnect", { appId: "notion" })).toEqual({ ok: true });
    await until(() => appEvents("notion").at(-1)?.app.state === "not_connected", "disconnected");
    expect([...secrets.values.keys()].some((k) => k.startsWith("apps/notion/"))).toBe(false);
  });

  test("no token text is in the database file, the log, or any event", async () => {
    // Every token the fakes issued or the user gave.
    const tokens = [...as.issued, PAT, CUSTOM_TOKEN];
    expect(as.issued.length).toBeGreaterThanOrEqual(4);
    // The secret store did hold them, so the search below is not empty by accident.
    expect([...secrets.values.values()].join("\n")).toContain(PAT);

    const files: string[] = [];
    const walk = (path: string) => {
      for (const name of readdirSync(path)) {
        const full = join(path, name);
        if (statSync(full).isDirectory()) walk(full);
        else files.push(full);
      }
    };
    walk(dir);
    expect(files.some((f) => f.endsWith("kivobot.db"))).toBe(true);
    expect(files.some((f) => f.includes(`${join(dir, "logs")}`))).toBe(true);
    const haystacks: Array<[string, string]> = files.map((f) => [
      f,
      readFileSync(f).toString("latin1"),
    ]);
    haystacks.push(["ws events", JSON.stringify(ws.events)]);
    haystacks.push(["hub events", JSON.stringify(hubEvents)]);
    haystacks.push(["live events", JSON.stringify(liveEvents)]);
    haystacks.push(["rpc results", JSON.stringify(results)]);
    const found: string[] = [];
    for (const token of tokens) {
      for (const [where, text] of haystacks) if (text.includes(token)) found.push(`${where}`);
    }
    expect(found).toEqual([]);
  });

  test("apps.tools says which tools always ask", async () => {
    const gateway = appsOf(daemon.runtime);
    gateway?.registerProvider(
      fakeProvider("mail", [
        { name: "search", title: "Search", description: "", inputSchema: {}, effect: "read" },
        {
          name: "send",
          title: "Send",
          description: "",
          inputSchema: {},
          effect: "change",
          alwaysAsk: true,
        },
      ]),
    );
    const { tools } = await call("apps.tools", { appId: "mail" });
    expect(tools.map((t) => [t.name, t.level, t.alwaysAsk])).toEqual([
      ["search", "always_allow", false],
      ["send", "ask_first", true],
    ]);
  });

  test("apps.removeCustom removes a custom connector and refuses a catalogue app", async () => {
    const added = await call("apps.addCustom", {
      name: "Temporary",
      url: custom.url,
      token: CUSTOM_TOKEN,
    });
    expect(added.state).toBe("connected");
    expect(await call("apps.removeCustom", { appId: added.id })).toEqual({ ok: true });
    const { apps } = await call("apps.list", {});
    expect(apps.some((a) => a.id === added.id)).toBe(false);
    expect([...secrets.values.keys()].some((k) => k.startsWith(`apps/${added.id}/`))).toBe(false);
    const refused = await ws.request("apps.removeCustom", { appId: "github" }).catch((e) => e);
    expect(refused).toBeInstanceOf(RpcError_);
    expect(refused.error.code).toBe("invalid");
    const missing = await ws.request("apps.removeCustom", { appId: "custom-nope" }).catch((e) => e);
    expect(missing.error.code).toBe("not_found");
  });

  test("a dev data folder gets its own Keychain service", () => {
    expect(keychainService(dir)).toBe(`KivoBot (${dir})`);
  });
});
