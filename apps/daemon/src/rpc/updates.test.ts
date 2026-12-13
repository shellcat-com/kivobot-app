import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { memorySecrets } from "@kivobot/connections/secrets";
import type { LiveEvent } from "@kivobot/contracts";
import { configFromEnv } from "../config";
import { type Daemon, startDaemon } from "../server";
import { signIn, TestClient } from "../testing/ws-client";
import { fakeUpdateSpawner } from "../updates";

// T51 through the daemon: a fake OpenCode installed "with npm" in a temporary folder, the
// fake runner, and a provider variable saved in the (in-memory) Keychain. Nothing real is
// updated: the fake runner starts no process.

const SECRET = "t51-keychain-value-4b2c9e";
const FAKE_AGENT = resolve(
  import.meta.dir,
  "../../../../packages/engine-acp/src/testing/fake-agent.ts",
);

const ENV_KEYS = ["KIVOBOT_DEV_CATALOG", "KIVOBOT_ENGINE_PATH", "KIVOBOT_FAKE_LATEST"] as const;

describe("updates through the daemon", () => {
  let dir: string;
  let bin: string;
  let daemon: Daemon;
  let client: TestClient;
  let cookie: string;
  const saved: Record<string, string | undefined> = {};
  const spawned: Array<{ argv: string[]; env: Record<string, string> }> = [];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "kivobotd-t51-rpc-"));
    bin = join(dir, "bin");
    const pkg = join(dir, "lib", "node_modules", "opencode-ai", "bin");
    mkdirSync(bin, { recursive: true });
    mkdirSync(pkg, { recursive: true });
    const versionFile = join(dir, "opencode.version");
    writeFileSync(
      join(pkg, "opencode"),
      [
        "#!/bin/sh",
        `if [ "$1" = "--version" ]; then cat "${versionFile}" 2>/dev/null || echo 1.19.5; exit 0; fi`,
        `exec "${process.execPath}" "${FAKE_AGENT}" "$@"`,
        "",
      ].join("\n"),
    );
    chmodSync(join(pkg, "opencode"), 0o755);
    // npm writes the package's name beside it. KivoBot reads it before it trusts the method.
    writeFileSync(
      join(dir, "lib", "node_modules", "opencode-ai", "package.json"),
      JSON.stringify({ name: "opencode-ai", version: "1.19.5" }),
    );
    symlinkSync(join(pkg, "opencode"), join(bin, "opencode"));
    // Found by Bun.which, never run: the fake runner stands in for it.
    writeFileSync(join(bin, "npm"), "#!/bin/sh\nexit 1\n");
    chmodSync(join(bin, "npm"), 0o755);
    const env: Record<(typeof ENV_KEYS)[number], string> = {
      KIVOBOT_DEV_CATALOG: "opencode",
      KIVOBOT_ENGINE_PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`,
      KIVOBOT_FAKE_LATEST: "1.20.0",
    };
    for (const key of ENV_KEYS) {
      saved[key] = process.env[key];
      process.env[key] = env[key];
    }
    const fake = fakeUpdateSpawner({
      stepMs: 5,
      plan: () => "ok",
      updated: (_rowId, version) => writeFileSync(versionFile, `${version}\n`),
    });
    const config = configFromEnv({
      KIVOBOT_DEV: "1",
      KIVOBOT_PORT: "0",
      KIVOBOT_DATA_DIR: join(dir, "data"),
      KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
      KIVOBOT_WEB_DIR: join(dir, "no-web"),
    });
    daemon = await startDaemon(config, {
      providerSecrets: memorySecrets(),
      updateSpawner: (input) => {
        spawned.push({ argv: input.argv, env: input.env });
        return fake(input);
      },
    });
    cookie = await signIn(daemon.launchUrl());
    client = await TestClient.connect(daemon.origin, cookie);
    const snap = await client.request("app.snapshot", {});
    await client.request("app.subscribe", { sinceSeq: snap.lastSeq });
  });

  afterAll(async () => {
    client.close();
    await daemon.stop();
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    rmSync(dir, { recursive: true, force: true });
  });

  test("check, then Update: live lines, the new version, and no Keychain value in the env", async () => {
    await client.until(
      () =>
        (daemon.store.connections.get("opencode")?.state ?? "checking") !== "checking" &&
        daemon.store.connections.get("opencode")?.version === "1.19.5",
      30_000,
    );
    await client.request("connections.setEnv", {
      connectionId: "opencode",
      set: { OPENCODE_T51_KEY: SECRET },
    });

    const listed = await client.request("updates.check", {});
    expect(listed.rows.map((r) => r.id)).toEqual(["kivobot", "opencode"]);
    const row = listed.rows[1];
    expect(row).toMatchObject({
      currentVersion: "1.19.5",
      latestVersion: "1.20.0",
      method: "npm",
      command: "npm install -g opencode-ai@latest",
      status: "available",
      canUpdate: true,
    });
    expect(listed.checkedAt).not.toBeNull();
    // The Providers screen reads the same newest version.
    const providers = await client.request("connections.list", {});
    expect(providers.connections.find((c) => c.id === "opencode")?.latestVersion).toBe("1.20.0");

    const { jobId } = await client.request("updates.start", {
      ids: ["opencode"],
      stopRunning: false,
    });
    const changed = () =>
      client.live.filter(
        (e): e is Extract<LiveEvent, { type: "updates.changed" }> => e.type === "updates.changed",
      );
    await client.until(
      () =>
        changed().some(
          (e) =>
            e.rows.find((r) => r.id === "opencode")?.status === "done" &&
            e.rows.find((r) => r.id === "opencode")?.currentVersion === "1.20.0",
        ),
      30_000,
    );
    const lines = client.live.filter((e) => e.type === "updates.output");
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((e) => e.type === "updates.output" && e.jobId === jobId)).toBe(true);
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.argv).toEqual([join(bin, "npm"), "install", "-g", "opencode-ai@latest"]);
    expect(JSON.stringify(spawned[0]?.env)).not.toContain(SECRET);
    expect(spawned[0]?.env.OPENCODE_T51_KEY).toBeUndefined();

    // The full output, for the signed-in page only.
    const log = await fetch(`${daemon.origin}/updates/log/opencode`, { headers: { cookie } });
    expect(log.status).toBe(200);
    expect(await log.text()).toContain("$ ");
    const anonymous = await fetch(`${daemon.origin}/updates/log/opencode`);
    expect(anonymous.status).toBe(401);
    const missing = await fetch(`${daemon.origin}/updates/log/..%2F..%2Fetc`, {
      headers: { cookie },
    });
    expect(missing.status).toBe(404);
  }, 60_000);

  test("KivoBot's own row has no button and cannot be started", async () => {
    const { rows } = await client.request("updates.list", {});
    expect(rows[0]).toMatchObject({ id: "kivobot", canUpdate: false, method: "none" });
    await expect(
      client.request("updates.start", { ids: ["kivobot"], stopRunning: false }),
    ).rejects.toThrow("come with the Mac app");
  });
});
