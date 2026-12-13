import { type CatalogEntry, ConnectionService, subprocessProbe } from "@kivobot/connections";
import type { ProviderSecrets } from "@kivobot/connections/secrets";
import type { VersionSource } from "@kivobot/connections/versions";
import type { Runtime } from "@kivobot/core";
import type { AdapterRegistry, Logger } from "@kivobot/core/ports";
import type { Store } from "@kivobot/store";
import { engineEnv } from "../engine-env";
import { type HandlerMap, type RpcContext, RpcFailure } from "./types";

// connections.*: the Providers screen (master plan 4.11). The service lives in
// @kivobot/connections. The daemon makes one per runtime with `createConnectionService`,
// registers it with `attachConnections`, and calls `start()` after the runtime has started.

const services = new WeakMap<Runtime, ConnectionService>();

export interface ConnectionServiceInput {
  runtime: Runtime;
  store: Store;
  registry: AdapterRegistry;
  log: Logger;
  /** For tests: the engines to look for, and the PATH to use. */
  catalog?: readonly CatalogEntry[];
  path?: () => Promise<string>;
  /** T40: where provider variable values live (the Keychain, or memory for a dev daemon). */
  secrets?: ProviderSecrets;
  /** T40: reads a program's newest version. Left out: no registry request. */
  latestVersion?: (source: VersionSource) => Promise<string | null>;
}

/** The connections service for a daemon, on its runtime's hub, clock, and settings. */
export function createConnectionService(input: ConnectionServiceInput): ConnectionService {
  const { runtime } = input;
  return new ConnectionService({
    registry: input.registry,
    store: input.store,
    hub: runtime.hub,
    clock: runtime.clock,
    log: input.log,
    settings: () => runtime.settings(),
    env: () => engineEnv(),
    // A probe that times out is ended with every process it started.
    probe: subprocessProbe,
    ...(input.catalog ? { catalog: input.catalog } : {}),
    ...(input.path ? { path: input.path } : {}),
    ...(input.secrets ? { secrets: input.secrets } : {}),
    ...(input.latestVersion ? { latestVersion: input.latestVersion } : {}),
  });
}

/** Makes the service reachable from the handlers of this runtime. */
export function attachConnections(runtime: Runtime, service: ConnectionService): void {
  services.set(runtime, service);
}

/** The service attached to this runtime, or null. For other daemon parts, such as helpers. */
export function connectionsOf(runtime: Runtime): ConnectionService | null {
  return services.get(runtime) ?? null;
}

/** The attached service. Before the daemon attaches one, the methods are not available. */
export function serviceOf(ctx: RpcContext): ConnectionService {
  const service = services.get(ctx.runtime);
  if (!service) throw new RpcFailure("not_implemented", "This is not available yet.");
  return service;
}

export const handlers: HandlerMap = {
  "connections.list": (_params, ctx) => ({
    connections: connectionsOf(ctx.runtime)?.list() ?? ctx.store.connections.list(),
  }),
  "connections.refresh": async (_params, ctx) => ({
    connections: await serviceOf(ctx).refresh(),
  }),
  "connections.models": async (p, ctx) => ({
    models: await serviceOf(ctx).listModels(p.connectionId, { refresh: p.refresh ?? false }),
  }),
  "connections.signIn": async (p, ctx) => ({
    terminalId: await serviceOf(ctx).signIn(p.connectionId),
  }),
  "connections.remove": (p, ctx) => {
    serviceOf(ctx).remove(p.connectionId);
    return { ok: true };
  },
  "connections.add": (p, ctx) => serviceOf(ctx).add(p.preset, p.custom),
  "connections.update": (p, ctx) =>
    serviceOf(ctx).update(p.id, {
      ...(p.enabled === undefined ? {} : { enabled: p.enabled }),
      ...(p.displayName === undefined ? {} : { displayName: p.displayName }),
      ...(p.binaryPathOverride === undefined ? {} : { binaryPathOverride: p.binaryPathOverride }),
      ...(p.launchArgs === undefined ? {} : { launchArgs: p.launchArgs }),
      ...(p.workingFolder === undefined ? {} : { workingFolder: p.workingFolder }),
    }),
  // T40. Values go to the Keychain; only names come back. The params are never logged.
  "connections.setEnv": (p, ctx) => ({
    names: serviceOf(ctx).setEnv(p.connectionId, p.set ?? {}, p.remove ?? []),
  }),
  "connections.env": (p, ctx) => ({ names: serviceOf(ctx).envNames(p.connectionId) }),
  "connections.setModelPrefs": async (p, ctx) => ({
    models: await serviceOf(ctx).setModelPrefs(p.connectionId, p.modelId, {
      ...(p.favorite === undefined ? {} : { favorite: p.favorite }),
      ...(p.hidden === undefined ? {} : { hidden: p.hidden }),
    }),
  }),
};
