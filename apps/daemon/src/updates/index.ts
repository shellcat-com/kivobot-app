// Updates for the agent programs (M2, T51, ADR 0024). `createUpdates` makes the one service
// of a daemon. Its gate goes on before `runtime.start()`; `start()` begins the daily check,
// which only reads versions.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { BUILD_CATALOG, type ConnectionService, resolvePath } from "@kivobot/connections";
import { realBinaryPath, updateInfoFor, type VersionSource } from "@kivobot/connections/versions";
import type { Connection } from "@kivobot/contracts";
import type { Runtime } from "@kivobot/core";
import type { DaemonConfig } from "../config";
import { engineEnv } from "../engine-env";
import { fakeUpdateSpawnerFromEnv } from "./fake";
import { systemSpawner, type UpdateSpawner } from "./runner";
import { type Program, UpdateService } from "./service";

export { DAY_MS, DailyCheck, FIRST_CHECK_MS } from "./daily";
export { fakeUpdateSpawner, fakeUpdateSpawnerFromEnv } from "./fake";
export { connectionOfRun, UPDATE_GATE, UpdateGate, waitingReason } from "./gate";
export {
  needsAdmin,
  refusal,
  secretVariable,
  startUpdate,
  systemSpawner,
  UPDATE_KILL_GRACE_MS,
  UPDATE_LOG_MAX_BYTES,
  UPDATE_TIMEOUT_MS,
  UpdateLog,
  type UpdateProcess,
  type UpdateSpawner,
  updateEnv,
} from "./runner";
export {
  CHECKED_AT_KEY,
  IDLE_WAIT_MS,
  KIVOBOT_ROW,
  LATEST_KEY,
  METHOD_LABELS,
  type Program,
  UpdateService,
  type UpdateServiceDeps,
} from "./service";
export { type FileFacts, inside, TEMP_DIRS, tempDirs, updaterRefusal } from "./trust";

const services = new WeakMap<Runtime, UpdateService>();

/** The catalog id whose update info applies to a provider: its preset, else its kind. */
export function catalogIdOf(connection: Connection): string | null {
  const id = connection.preset ?? connection.kind;
  return updateInfoFor(id) ? id : null;
}

/** The installed, switched-on programs that have update info, in the Providers order. */
export function programsFrom(connections: readonly Connection[]): Program[] {
  const order = BUILD_CATALOG.map((entry) => entry.id);
  const seen = new Set<string>();
  const out: Program[] = [];
  for (const c of connections) {
    const rowId = catalogIdOf(c);
    if (!rowId || seen.has(rowId)) continue;
    if (!c.enabled || c.binaryPath === null || c.state === "not_installed") continue;
    seen.add(rowId);
    out.push({
      rowId,
      connectionId: c.id,
      label: c.displayName ?? c.label,
      version: c.version,
      binaryPath: c.binaryPath,
      realPath: realBinaryPath(c.binaryPath),
    });
  }
  const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  return out.sort((a, b) => rank(a.rowId) - rank(b.rowId));
}

export interface UpdatesInput {
  runtime: Runtime;
  config: DaemonConfig;
  connections: ConnectionService;
  /** The registry reader the connections service has, or none. */
  latestVersion?: ((source: VersionSource) => Promise<string | null>) | undefined;
  /** The PATH programs are found on. Default: the user's login shell PATH. */
  path?: (() => Promise<string>) | undefined;
  version: string;
  /** For tests. Default: the fake runner in dev mode with KIVOBOT_FAKE_UPDATES=1, else Bun.spawn. */
  spawner?: UpdateSpawner;
  env?: Record<string, string | undefined>;
}

/** Makes the daemon's update service and adds its gate. */
export function createUpdates(input: UpdatesInput): UpdateService {
  const { runtime, config, connections } = input;
  const env = input.env ?? process.env;
  const spawner =
    input.spawner ?? (config.dev ? fakeUpdateSpawnerFromEnv(env) : null) ?? systemSpawner;
  const service = new UpdateService({
    store: runtime.store,
    hub: runtime.hub,
    clock: runtime.clock,
    log: runtime.log,
    orchestrator: runtime.orchestrator,
    settings: () => runtime.settings(),
    programs: () => programsFrom(connections.list()),
    recheck: async (connectionId) => {
      await connections.check(connectionId);
    },
    latestVersion: input.latestVersion,
    path: input.path ?? (() => resolvePath()),
    env: () => engineEnv(),
    spawner,
    dataDir: config.dataDir,
    workspaceRoot: config.workspaceRoot,
    home: homedir(),
    version: input.version,
  });
  service.attach();
  services.set(runtime, service);
  return service;
}

/** A log file as plain text, for the signed-in page only. The path comes from the service. */
export function updateLogResponse(path: string): Response {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return new Response("Not found", { status: 404 });
  }
  return new Response(text, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

/** The update service of this runtime, or null before the daemon made one. */
export function updatesOf(runtime: Runtime): UpdateService | null {
  return services.get(runtime) ?? null;
}
