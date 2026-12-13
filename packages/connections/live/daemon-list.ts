// Live check of the wiring: starts the real daemon entry (apps/daemon/src/main.ts) on port
// 47200 with KIVOBOT_DEV=1 and a temporary data folder, waits for startup detection, calls
// `connections.list` over the socket, then stops the daemon. Prints only safe fields.
//
// Usage (from the repository root, under the heavy lock):
//   scripts/heavy-lock.sh run t10-live -- bun run packages/connections/live/daemon-list.ts [out.json]

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { signIn, TestClient } from "../../../apps/daemon/src/testing/ws-client";
import { holdsIdentity } from "../src/privacy";

const MAIN = resolve(import.meta.dir, "../../../apps/daemon/src/main.ts");
const dir = mkdtempSync(join(tmpdir(), "kivobot-t10-live-"));
const home = homedir();
const tilde = (p: string | null) =>
  p && (p === home || p.startsWith(`${home}/`)) ? `~${p.slice(home.length)}` : p;

const daemon = Bun.spawn(["bun", "run", MAIN], {
  env: {
    ...process.env,
    KIVOBOT_DEV: "1",
    KIVOBOT_PORT: "47200",
    KIVOBOT_DATA_DIR: dir,
    KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
    KIVOBOT_WEB_DIR: join(dir, "no-web"),
    KIVOBOT_OPEN: "0",
  },
  stdout: "pipe",
  stderr: "pipe",
});

async function launchUrl(): Promise<string> {
  const reader = daemon.stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error("The daemon stopped before it printed its address.");
    text += decoder.decode(value, { stream: true });
    const match = /Open (\S+)/.exec(text);
    if (match) {
      reader.releaseLock();
      return match[1] as string;
    }
  }
}

let client: TestClient | null = null;
try {
  const url = await launchUrl();
  const origin = new URL(url).origin;
  client = await TestClient.connect(origin, await signIn(url));
  const started = Date.now();
  let connections = (await client.request("connections.list", {})).connections;
  // Startup detection runs in the background. Wait until every build engine has a result.
  const build = ["claude", "codex", "opencode", "cursor", "grok"];
  while (Date.now() - started < 90_000) {
    connections = (await client.request("connections.list", {})).connections;
    const done = build.every((id) =>
      connections.some((c) => c.id === id && c.state !== "checking"),
    );
    if (done) break;
    await Bun.sleep(250);
  }
  const report = {
    at: new Date().toISOString(),
    port: Number(new URL(url).port),
    waitedMs: Date.now() - started,
    identityCheck: connections.some((c) => holdsIdentity(JSON.stringify(c)))
      ? "FOUND identity-like text"
      : "clean",
    rows: connections.map((c) => ({
      id: c.id,
      kind: c.kind,
      preset: c.preset,
      state: c.state,
      version: c.version,
      binaryPath: tilde(c.binaryPath),
      signInMethod: c.signInMethod,
      planLabel: c.planLabel,
      billing: c.billing,
      error: c.error,
    })),
  };
  client.close();
  client = null;
  daemon.kill("SIGTERM");
  const code = await daemon.exited;
  const left = Bun.spawnSync(["pgrep", "-f", "connections/src/probe-runner.ts"]).stdout.toString();
  const text = JSON.stringify(
    {
      ...report,
      daemonExit: code,
      probeRunnersLeft: left.trim() === "" ? 0 : left.trim().split("\n").length,
    },
    null,
    2,
  );
  console.log(text);
  if (process.argv[2]) writeFileSync(process.argv[2], `${text}\n`);
} finally {
  client?.close();
  if (daemon.exitCode === null) {
    daemon.kill("SIGTERM");
    await daemon.exited;
  }
  rmSync(dir, { recursive: true, force: true });
}
