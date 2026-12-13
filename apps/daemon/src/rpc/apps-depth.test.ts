import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CATALOG, guardedFetch } from "@kivobot/app-gateway";
import { logoIdOf, RegistryClient } from "@kivobot/app-gateway/registry";
import {
  type FakeMcpServer,
  type FakeRegistryServer,
  memorySecretStore,
  startFakeMcpServer,
  startFakeRegistry,
} from "@kivobot/app-gateway/testing";
import { configFromEnv } from "../config";
import { type Daemon, startDaemon } from "../server";
import { RpcError_, signIn, TestClient } from "../testing/ws-client";

// Apps depth (M2, T45) over the socket: registry search through the daemon, adding a server
// from it as a custom connector, a pasted client id, the client file check, and the public
// client file route. The registry and the app server are fakes on 127.0.0.1.

let dir: string;
let daemon: Daemon;
let ws: TestClient;
let mcp: FakeMcpServer;
let registry: FakeRegistryServer;
let cookie: string;

beforeAll(async () => {
  mcp = startFakeMcpServer({ era: "modern" });
  registry = startFakeRegistry({ remoteUrl: mcp.url });
  dir = mkdtempSync(join(tmpdir(), "kivobotd-apps-depth-"));
  daemon = await startDaemon(
    configFromEnv({
      KIVOBOT_DEV: "1",
      KIVOBOT_PORT: "0",
      KIVOBOT_DATA_DIR: dir,
      KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
      KIVOBOT_WEB_DIR: join(dir, "no-web"),
      KIVOBOT_MOCK_DELAY_SCALE: "0",
    }),
    {
      apps: {
        secrets: memorySecretStore(),
        catalog: CATALOG.filter((a) => a.kind !== "mac"),
        addresses: { testLoopback: true },
        // As the dev daemon does with KIVOBOT_REGISTRY_URL: the fake's servers are on this Mac.
        registry: new RegistryClient({
          baseUrl: registry.url,
          fetch: guardedFetch("app", { testLoopback: true }),
          allowLocalRemotes: true,
        }),
      },
      connectionCatalog: [],
    },
  );
  cookie = await signIn(daemon.launchUrl());
  ws = await TestClient.connect(daemon.origin, cookie);
});

afterAll(async () => {
  ws?.close();
  await daemon?.stop();
  await mcp?.stop();
  await registry?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("apps.registrySearch", () => {
  test("searches the registry through the daemon and marks what is already added", async () => {
    const found = await ws.request("apps.registrySearch", { query: "notes" });
    expect(registry.requests.at(-1)).toBe("/v0.1/servers?search=notes&limit=30&version=latest");
    const notes = found.servers.find((s) => s.name === "com.example/notes");
    expect(notes?.remote?.url).toBe(mcp.url);
    expect(notes?.addedAppId).toBeNull();
    expect(notes?.logoId).toBe(logoIdOf("com.example/notes"));
    const local = found.servers.find((s) => s.name === "io.github.someone/notes-files");
    expect(local?.packages[0]?.command).toBe("npx -y @someone/notes-files@0.4.1");

    // Adding goes through the custom connector flow and its address checks.
    const app = await ws.request("apps.addCustom", {
      name: "Example Notes",
      url: notes?.remote?.url as string,
      registryName: "com.example/notes",
    });
    expect(app.kind).toBe("custom");
    expect(app.state).toBe("connected");
    const again = await ws.request("apps.registrySearch", { query: "notes" });
    expect(again.servers.find((s) => s.name === "com.example/notes")?.addedAppId).toBe(app.id);
  });

  test("the registry link holds only for the entry's own address", async () => {
    const other = startFakeMcpServer({ era: "modern" });
    try {
      // The user changed the address: a plain connector, not linked to the registry entry.
      const app = await ws.request("apps.addCustom", {
        name: "Weather, my copy",
        url: other.url,
        registryName: "org.example/weather",
      });
      expect(app.state).toBe("connected");
      const found = await ws.request("apps.registrySearch", { query: "weather" });
      expect(found.servers.find((s) => s.name === "org.example/weather")?.addedAppId).toBeNull();
    } finally {
      await other.stop();
    }
  });

  test("a registry name the registry does not know is refused", async () => {
    const error = await ws
      .request("apps.addCustom", {
        name: "Ghost",
        url: mcp.url,
        registryName: "com.example/ghost",
      })
      .catch((e) => e);
    expect(error).toBeInstanceOf(RpcError_);
    expect(error.error.code).toBe("not_found");
  });

  test("a registry that fails answers with a plain reason", async () => {
    registry.failWith = 503;
    try {
      const error = await ws.request("apps.registrySearch", { query: "zzz" }).catch((e) => e);
      expect(error.error.message).toBe("The MCP registry did not answer as expected.");
    } finally {
      registry.failWith = null;
    }
  });

  test("a registry logo id is served by the icon route only after a search found it", async () => {
    const unknown = await fetch(`${daemon.origin}/app-icons/reg-000000000000`, {
      headers: { cookie },
    });
    expect(unknown.status).toBe(404);
    const signedOut = await fetch(`${daemon.origin}/app-icons/${logoIdOf("com.example/notes")}`);
    expect(signedOut.status).toBe(401);
  });
});

describe("client registration", () => {
  test("a pasted client id makes Vercel available and survives a Disconnect", async () => {
    const before = (await ws.request("apps.list", {})).apps.find((a) => a.id === "vercel");
    expect(before?.availability).toBe("needs_client_file");
    expect(before?.needsClient).toBe(true);
    const after = await ws.request("apps.setClientId", { appId: "vercel", clientId: "kb-123" });
    expect(after.availability).toBe("available");
    expect(after.clientId).toBe("kb-123");
    await ws.request("apps.disconnect", { appId: "vercel" });
    const listed = (await ws.request("apps.list", {})).apps.find((a) => a.id === "vercel");
    expect(listed?.clientId).toBe("kb-123");
    const cleared = await ws.request("apps.setClientId", { appId: "vercel", clientId: null });
    expect(cleared.availability).toBe("needs_client_file");
    const refused = await ws
      .request("apps.setClientId", { appId: "github", clientId: "x" })
      .catch((e) => e);
    expect(refused.error.code).toBe("invalid");
  });

  test("the client file: not set, then an address on this Mac, which a sign-in server cannot read", async () => {
    const none = await ws.request("apps.clientFile", {});
    expect(none).toEqual({
      url: null,
      status: "not_set",
      message: "No client file address is set.",
      document: null,
    });
    expect((await fetch(`${daemon.origin}/oauth/client.json`)).status).toBe(404);

    const local = `${daemon.origin.replace("http:", "https:")}/oauth/client.json`;
    await ws.request("app.setSettings", { oauthClientFileUrl: local });
    const file = await ws.request("apps.clientFile", {});
    expect(file.status).toBe("local");
    expect(JSON.parse(file.document as string)).toMatchObject({
      client_id: local,
      client_name: "KivoBot",
      redirect_uris: ["http://127.0.0.1/callback"],
      token_endpoint_auth_method: "none",
    });

    // The daemon serves the same file on this Mac's own address.
    const own = await fetch(`${daemon.origin}/oauth/client.json`);
    expect(own.status).toBe(200);
    expect(own.headers.get("content-type")).toBe("application/json");
    expect(await own.text()).toBe(file.document as string);

    // And for the host of the address in Settings, which a sign-in server reaches through a
    // public address that leads to this Mac. No other host name, and no other path.
    const tunnel = "https://kivobot.example.org/oauth/client.json";
    await ws.request("app.setSettings", { oauthClientFileUrl: tunnel });
    const served = await fetch(`${daemon.origin}/oauth/client.json`, {
      headers: { host: "kivobot.example.org" },
    });
    expect(served.status).toBe(200);
    expect(JSON.parse(await served.text()).client_id).toBe(tunnel);
    const stranger = await fetch(`${daemon.origin}/oauth/client.json`, {
      headers: { host: "attacker.example" },
    });
    expect(stranger.status).toBe(403);
    const other = await fetch(`${daemon.origin}/app-icons/notion`, {
      headers: { host: "kivobot.example.org" },
    });
    expect(other.status).toBe(403);
    await ws.request("app.setSettings", { oauthClientFileUrl: null });
  });
});
