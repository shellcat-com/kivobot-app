import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memorySecrets } from "@kivobot/connections/secrets";
import { makeFakeBinary } from "../../../packages/engine-acp/src/testing/fake-binary";
import { configFromEnv } from "./config";
import { type ProviderLaunch, withLaunch } from "./engines";
import { devEngines, latestVersionReader, providerSecrets } from "./provider-launch";
import { type Daemon, startDaemon } from "./server";
import { signIn, TestClient } from "./testing/ws-client";

// T40 end to end: a custom agent (the fake ACP agent) with a variable saved through the
// socket. The value reaches the agent process when a bot's session starts, and never reaches
// the daemon's log, an event, or an RPC answer.

const SECRET = "t40-secret-value-9f8e7d6c5b4a";

function logText(dir: string): string {
  const logs = join(dir, "logs");
  return readdirSync(logs)
    .map((f) => readFileSync(join(logs, f), "utf8"))
    .join("\n");
}

describe("variables through the daemon", () => {
  let dir: string;
  let daemon: Daemon;
  let client: TestClient;
  const fake = makeFakeBinary("my-agent");
  const secrets = memorySecrets();

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "kivobotd-t40-"));
    const config = configFromEnv({
      KIVOBOT_DEV: "1",
      KIVOBOT_PORT: "0",
      KIVOBOT_DATA_DIR: dir,
      KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
      KIVOBOT_WEB_DIR: join(dir, "no-web"),
    });
    daemon = await startDaemon(config, { connectionCatalog: [], providerSecrets: secrets });
    const cookie = await signIn(daemon.launchUrl());
    client = await TestClient.connect(daemon.origin, cookie);
    const snap = await client.request("app.snapshot", {});
    await client.request("app.subscribe", { sinceSeq: snap.lastSeq });
  });

  afterAll(async () => {
    client.close();
    await daemon.stop();
    rmSync(dir, { recursive: true, force: true });
    fake.remove();
  });

  test("a saved value reaches the agent, and the log, events, and answers hold only its name", async () => {
    const added = await client.request("connections.add", {
      preset: "custom",
      custom: { name: "My agent", command: fake.path, args: [], workingFolder: null },
    });
    expect(added).toMatchObject({ id: "custom", preset: "custom", label: "My agent" });

    // The fake agent records every OPENCODE_ variable it gets, so this name proves delivery.
    const saved = await client.request("connections.setEnv", {
      connectionId: "custom",
      set: { OPENCODE_T40_PROBE: SECRET, FAKE_ACP_OUT: fake.out },
    });
    expect(saved).toEqual({ names: ["FAKE_ACP_OUT", "OPENCODE_T40_PROBE"] });
    expect(await client.request("connections.env", { connectionId: "custom" })).toEqual({
      names: ["FAKE_ACP_OUT", "OPENCODE_T40_PROBE"],
    });
    expect(secrets.get("custom", "OPENCODE_T40_PROBE")).toBe(SECRET);

    // A refused name with a value: the answer names the problem, not the value.
    const refused = await client
      .request("connections.setEnv", { connectionId: "custom", set: { KIVOBOT_X: SECRET } })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(String((refused as Error).message)).not.toContain(SECRET);

    const avatar = { shape: "crane" as const, color: "teal" as const };
    const bot = await client.request("bots.create", {
      name: "Agent bot",
      avatar,
      connectionId: "custom",
    });
    const { run } = await client.request("chat.send", {
      botId: bot.id,
      text: "hello",
      clientId: "t40-1",
    });
    await client.until(
      () =>
        client.events.some(
          (e) =>
            e.e.type === "run.updated" &&
            e.e.run.id === run.id &&
            (e.e.run.status === "completed" || e.e.run.status === "failed"),
        ),
      20_000,
    );
    const starts = () =>
      fake
        .records()
        .filter((r) => r.start)
        .map((r) => r.start as { env: Record<string, string> });
    // The check after saving and the bot's session both started with the value.
    await client.until(() => starts().length >= 2, 20_000);
    for (const start of starts()) expect(start.env.OPENCODE_T40_PROBE).toBe(SECRET);

    const log = logText(dir);
    expect(log).toContain("connections.env_saved");
    expect(log).not.toContain(SECRET);
    expect(JSON.stringify(client.events)).not.toContain(SECRET);
    const listed = await client.request("connections.list", {});
    expect(JSON.stringify(listed)).not.toContain(SECRET);
    const snapshot = await client.request("app.snapshot", {});
    expect(JSON.stringify(snapshot)).not.toContain(SECRET);
  }, 40_000);

  test("removing the agent deletes its values", async () => {
    await client.request("connections.remove", { connectionId: "custom" });
    expect(secrets.get("custom", "OPENCODE_T40_PROBE")).toBe(null);
    expect(logText(dir)).not.toContain(SECRET);
  });
});

describe("the launch wrapper", () => {
  test("adds variables, arguments, and the folder to a session and leaves other calls alone", async () => {
    const seen: unknown[] = [];
    const base = {
      kind: "acp" as const,
      name: "base",
      probe: async () => {
        throw new Error("x");
      },
      listModels: async function (this: { name: string }) {
        return [{ id: this.name }] as never;
      },
      signInCommand: () => null,
      openSession: async (ctx: unknown) => {
        seen.push(ctx);
        return {} as never;
      },
    };
    const launch: ProviderLaunch = { args: ["--x"], cwd: "/tmp/agent", env: { K: "v" } };
    const wrapped = withLaunch(base as never, () => launch);
    await wrapped.openSession({ env: { PATH: "/bin", K: "old" }, cwd: "/w" } as never);
    expect(seen[0]).toEqual({
      env: { PATH: "/bin", K: "v" },
      cwd: "/w",
      launchArgs: ["--x"],
      launchCwd: "/tmp/agent",
    });
    // Methods keep their own `this`.
    expect(await wrapped.listModels({} as never)).toEqual([{ id: "base" }] as never);
  });
});

describe("dev switches", () => {
  const dev = configFromEnv({ KIVOBOT_DEV: "1", KIVOBOT_ENGINES: "none" });
  const prod = configFromEnv({});

  test("a dev daemon keeps values in memory unless KIVOBOT_KEYCHAIN=1", () => {
    const memory = providerSecrets(dev, {});
    memory.set("x", "A", "1");
    expect(memory.get("x", "A")).toBe("1");
    expect("size" in memory).toBe(true);
    expect("size" in providerSecrets(dev, { KIVOBOT_KEYCHAIN: "1" })).toBe(false);
    expect("size" in providerSecrets(prod, {})).toBe(false);
  });

  test("a dev daemon without engines reads no registry; KIVOBOT_FAKE_LATEST answers for tests", async () => {
    expect(latestVersionReader(dev, {})).toBe(undefined);
    const fakeLatest = latestVersionReader(dev, { KIVOBOT_FAKE_LATEST: "9.9.9" });
    expect(await fakeLatest?.({ kind: "npm", name: "x" })).toBe("9.9.9");
    expect(latestVersionReader(prod, { KIVOBOT_FAKE_LATEST: "9.9.9" })).toBeDefined();
  });

  test("KIVOBOT_DEV_CATALOG and KIVOBOT_ENGINE_PATH narrow a dev daemon's search", async () => {
    const devOn = configFromEnv({ KIVOBOT_DEV: "1" });
    const found = devEngines(devOn, { KIVOBOT_DEV_CATALOG: "opencode", KIVOBOT_ENGINE_PATH: "/x" });
    expect(found?.catalog?.map((e) => e.id)).toEqual(["opencode"]);
    expect(await found?.path?.()).toBe("/x");
    expect(devEngines(prod, { KIVOBOT_DEV_CATALOG: "opencode" })).toBe(null);
    expect(devEngines(devOn, {})).toBe(null);
  });
});
