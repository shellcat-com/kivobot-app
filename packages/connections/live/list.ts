// Live check: `connections.refresh` then `connections.list` on this Mac, through a real daemon
// and its socket, against the installed engines. No sign-in, no sign-out, no model turn.
// It prints only safe fields, with the home folder as ~.
//
// Usage (from the repository root, under the heavy lock):
//   scripts/heavy-lock.sh run t10-live -- bun run packages/connections/live/list.ts [out.json]

import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { configFromEnv, startDaemon } from "../../../apps/daemon/src";
import { createEngineRegistry } from "../../../apps/daemon/src/engines";
import {
  attachConnections,
  createConnectionService,
} from "../../../apps/daemon/src/rpc/connections";
import { signIn, TestClient } from "../../../apps/daemon/src/testing/ws-client";
import { holdsIdentity } from "../src/privacy";

const root = resolve(import.meta.dir, "../../..");
const dataDir = join(root, ".kivobot-dev", "t10-live");
const config = configFromEnv({
  KIVOBOT_PORT: process.env.KIVOBOT_PORT ?? "47200",
  KIVOBOT_DATA_DIR: dataDir,
  KIVOBOT_WORKSPACE_DIR: join(dataDir, "workspaces"),
  KIVOBOT_WEB_DIR: join(dataDir, "no-web"),
  KIVOBOT_OPEN: "0",
});
const home = homedir();
const tilde = (p: string | null) =>
  p && (p === home || p.startsWith(`${home}/`)) ? `~${p.slice(home.length)}` : p;

const daemon = await startDaemon(config);
const registry = createEngineRegistry({ dev: false, mockDelayScale: 1 });
const service = createConnectionService({
  runtime: daemon.runtime,
  store: daemon.store,
  registry,
  log: daemon.log,
});
attachConnections(daemon.runtime, service);
let client: TestClient | null = null;
try {
  const cookie = await signIn(daemon.launchUrl());
  client = await TestClient.connect(daemon.origin, cookie);
  const started = Date.now();
  await client.request("connections.refresh", {});
  const refreshMs = Date.now() - started;
  const { connections } = await client.request("connections.list", {});
  const rows = [];
  for (const c of connections) {
    let models: number | string = 0;
    if (c.state === "connected" || c.state === "untested_version") {
      models = await client
        .request("connections.models", { connectionId: c.id })
        .then((r) => r.models.length)
        .catch((e: Error) => `error: ${e.message}`);
    }
    rows.push({
      id: c.id,
      kind: c.kind,
      preset: c.preset,
      label: c.label,
      state: c.state,
      version: c.version,
      binaryPath: tilde(c.binaryPath),
      signInMethod: c.signInMethod,
      planLabel: c.planLabel,
      billing: c.billing,
      error: c.error,
      models,
    });
  }
  const identityInRows = connections.some((c) => holdsIdentity(JSON.stringify(c)));
  const report = {
    at: new Date().toISOString(),
    port: daemon.port,
    refreshMs,
    identityCheck: identityInRows ? "FOUND identity-like text" : "clean",
    rows,
  };
  const text = JSON.stringify(report, null, 2);
  console.log(text);
  if (process.argv[2]) writeFileSync(process.argv[2], `${text}\n`);
} finally {
  client?.close();
  service.stop();
  await daemon.stop();
}
