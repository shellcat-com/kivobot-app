import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Connection } from "@kivobot/contracts";
import type { AdapterRegistry } from "@kivobot/core/ports";
import type { EngineAdapter } from "@kivobot/engine-kit";
import { configFromEnv } from "../config";
import { createEngineRegistry } from "../engines";
import { type Daemon, startDaemon } from "../server";
import { type RpcError_, signIn, TestClient } from "../testing/ws-client";
import { attachConnections, connectionsOf, createConnectionService } from "./connections";

// connections.* and terminal.* over the socket, on the dev mocks. No real engine is probed:
// the catalog is empty, so only the stored mock rows are checked.

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "kivobotd-conn-"));
}

/** The dev registry, with a sign-in command on Mock A that waits for one typed line. */
function registry(): AdapterRegistry {
  const base = createEngineRegistry({ dev: true, mockDelayScale: 0 });
  return {
    adapterFor(connection: Connection) {
      const adapter = base.adapterFor(connection);
      if (!adapter || connection.id !== "mock-a") return adapter;
      const withSignIn: EngineAdapter = {
        ...adapter,
        signInCommand: () => ({
          argv: ["/bin/sh", "-c", "printf 'Paste code: '; read code; echo got-$code; exit 0"],
        }),
      };
      return withSignIn;
    },
  };
}

interface Started {
  daemon: Daemon;
  client: TestClient;
  stop(): Promise<void>;
}

async function start(dir: string): Promise<Started> {
  const config = configFromEnv({
    KIVOBOT_DEV: "1",
    KIVOBOT_PORT: "0",
    KIVOBOT_DATA_DIR: dir,
    KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
    KIVOBOT_WEB_DIR: join(dir, "no-web"),
  });
  // The daemon's own JSONL log, so the test can read what was written.
  const daemon = await startDaemon(config, { connectionCatalog: [] });
  // Swap the daemon's own service for one whose registry gives Mock A a sign-in command.
  connectionsOf(daemon.runtime)?.stop();
  const service = createConnectionService({
    runtime: daemon.runtime,
    store: daemon.store,
    registry: registry(),
    log: daemon.log,
    catalog: [],
    path: async () => "/usr/bin:/bin",
  });
  attachConnections(daemon.runtime, service);
  await service.start();
  const cookie = await signIn(daemon.launchUrl());
  const client = await TestClient.connect(daemon.origin, cookie);
  const snap = await client.request("app.snapshot", {});
  await client.request("app.subscribe", { sinceSeq: snap.lastSeq });
  return {
    daemon,
    client,
    async stop() {
      client.close();
      service.stop();
      await daemon.stop();
    },
  };
}

function logText(dir: string): string {
  const logs = join(dir, "logs");
  return readdirSync(logs)
    .map((f) => readFileSync(join(logs, f), "utf8"))
    .join("\n");
}

async function until(check: () => boolean, ms = 10_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await Bun.sleep(20);
  }
  return false;
}

describe("connections over the socket", () => {
  let dir: string;
  let running: Started;
  let c: TestClient;

  beforeAll(async () => {
    dir = tempDir();
    running = await start(dir);
    c = running.client;
  });
  afterAll(async () => {
    await running.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  test("refresh checks the stored rows and lists them", async () => {
    const { connections } = await c.request("connections.refresh", {});
    expect(connections.map((x) => [x.id, x.state])).toEqual([
      ["mock-a", "connected"],
      ["mock-b", "connected"],
      ["mock-c", "not_installed"],
    ]);
    expect((await c.request("connections.list", {})).connections).toEqual(connections);
  });

  test("models with favourites and hidden flags", async () => {
    const { models } = await c.request("connections.models", { connectionId: "mock-a" });
    expect(models.map((m) => m.id)).toEqual(["mock-a-quick", "mock-a-deep"]);
    await c.request("connections.setModelPrefs", {
      connectionId: "mock-a",
      modelId: "mock-a-deep",
      favorite: true,
    });
    const after = await c.request("connections.setModelPrefs", {
      connectionId: "mock-a",
      modelId: "mock-a-quick",
      hidden: true,
    });
    expect(after.models.map((m) => [m.id, m.favorite, m.hidden])).toEqual([
      ["mock-a-quick", false, true],
      ["mock-a-deep", true, false],
    ]);
    const missing = await c
      .request("connections.models", { connectionId: "nope" })
      .catch((e: RpcError_) => e.error);
    expect(missing).toMatchObject({ code: "not_found" });
  });

  test("update and remove emit their events", async () => {
    const updated = await c.request("connections.update", { id: "mock-b", enabled: false });
    expect(updated.enabled).toBe(false);
    await c.request("connections.remove", { connectionId: "mock-c" });
    expect(
      await until(() =>
        c.events.some((x) => x.e.type === "connection.removed" && x.e.connectionId === "mock-c"),
      ),
    ).toBe(true);
    expect((await c.request("connections.list", {})).connections.map((x) => x.id)).toEqual([
      "mock-a",
      "mock-b",
    ]);
  });

  test("the sign-in terminal relays bytes as live events and logs none of them", async () => {
    const { terminalId } = await c.request("connections.signIn", { connectionId: "mock-a" });
    const text = () =>
      c.live
        .filter((e) => e.type === "terminal.data" && e.terminalId === terminalId)
        .map((e) => (e.type === "terminal.data" ? e.data : ""))
        .join("");
    expect(await until(() => text().includes("Paste code:"))).toBe(true);
    await c.request("terminal.resize", { terminalId, cols: 100, rows: 30 });
    await c.request("terminal.input", { terminalId, data: "zq81x\r" });
    expect(await until(() => text().includes("got-zq81x"))).toBe(true);
    expect(
      await until(() =>
        c.live.some((e) => e.type === "terminal.exit" && e.terminalId === terminalId),
      ),
    ).toBe(true);
    const closed = await c
      .request("terminal.input", { terminalId, data: "x" })
      .catch((e: RpcError_) => e.error);
    expect(closed).toMatchObject({ code: "not_found" });
    const log = logText(dir);
    expect(log).toContain("terminal.opened");
    expect(log).not.toContain("zq81x");
    expect(log).not.toContain("Paste code");
  });

  test("a provider without a sign-in command says so", async () => {
    const error = await c
      .request("connections.signIn", { connectionId: "mock-b" })
      .catch((e: RpcError_) => e.error);
    // Mock B is switched off by the test above.
    expect(error).toMatchObject({
      code: "invalid",
      message: "Mock B is switched off in Providers.",
    });
  });

  test("favourites, hidden flags, and the switch survive a restart", async () => {
    await running.stop();
    running = await start(dir);
    c = running.client;
    const { models } = await c.request("connections.models", { connectionId: "mock-a" });
    expect(models.map((m) => [m.id, m.favorite, m.hidden])).toEqual([
      ["mock-a-quick", false, true],
      ["mock-a-deep", true, false],
    ]);
    const rows = (await c.request("connections.list", {})).connections;
    expect(rows.find((x) => x.id === "mock-b")?.enabled).toBe(false);
  });
});
