import { resolve } from "node:path";
import {
  type AddressOptions,
  AppGateway,
  AppGatewayError,
  CATALOG,
  type CatalogApp,
  type GatewayTool,
  guardedFetch,
  KEYCHAIN_SERVICE,
  type RegistrySource,
  type SecretStore,
  systemSecretStore,
} from "@kivobot/app-gateway";
import { RegistryClient, type RegistryEntry } from "@kivobot/app-gateway/registry";
import type { AppToolInfo, ErrorCode, RegistryServer } from "@kivobot/contracts";
import type { Runtime } from "@kivobot/core";
import { attachAppsPort } from "@kivobot/core/app-policy";
import type { Logger } from "@kivobot/core/ports";
import {
  defaultDataDir,
  featuresOf,
  type HostSystem,
  hostSystem,
} from "@kivobot/engine-kit/platform";
import type { Store } from "@kivobot/store";
import { VERSION } from "../config";
import { type HandlerMap, type RpcContext, RpcFailure } from "./types";

// apps.*: the apps gateway (master plan 4.17). The gateway lives in @kivobot/app-gateway.
// The daemon makes one per runtime with `createAppGateway`, registers it with `attachApps`,
// starts it after the runtime (no network), and stops it before the store closes.

const gateways = new WeakMap<Runtime, AppGateway>();
const registries = new WeakMap<Runtime, RegistryClient>();

/** What tests may swap: the secret store, the catalogue, and the address rules' resolver. */
export interface AppGatewayOverrides {
  secrets?: SecretStore;
  catalog?: readonly CatalogApp[];
  addresses?: AddressOptions;
  /** The MCP registry client (M2, T45). Tests pass one on a fake registry. */
  registry?: RegistryClient;
  /** Dev and tests only: connectors from the registry may be on this Mac (T45). */
  registryLocalOk?: boolean;
}

/**
 * The MCP registry client for a daemon (M2, T45). It reads the official registry under the
 * public-only address rules. In dev mode only, `devUrl` (KIVOBOT_REGISTRY_URL) points it at
 * a fake registry on this Mac, for the browser tests.
 */
export function createRegistryClient(devUrl: string | null = null): RegistryClient {
  return new RegistryClient({
    ...(devUrl ? { baseUrl: devUrl } : {}),
    fetch: guardedFetch("app", devUrl ? { testLoopback: true } : {}),
    clientVersion: VERSION,
    // The fake registry's servers run on this Mac.
    ...(devUrl ? { allowLocalRemotes: true } : {}),
  });
}

export interface AppGatewayInput extends AppGatewayOverrides {
  runtime: Runtime;
  store: Store;
  log: Logger;
  dataDir: string;
}

/** The gateway for a daemon, on its runtime's hub, clock, and settings. */
export function createAppGateway(input: AppGatewayInput): AppGateway {
  const { runtime } = input;
  return new AppGateway({
    store: input.store,
    hub: runtime.hub,
    clock: runtime.clock,
    log: input.log,
    settings: () => runtime.settings(),
    secrets: input.secrets ?? systemSecretStore(keychainService(input.dataDir)),
    clientVersion: VERSION,
    catalog: input.catalog ?? systemCatalog(),
    ...(input.addresses ? { addresses: input.addresses } : {}),
    ...(input.registryLocalOk ? { registryLocalOk: true } : {}),
  });
}

/**
 * The catalogue for this system. The This Mac apps (Mail, Notes, Calendar, ...) are left out
 * off a Mac, so they are hidden there (T55).
 */
export function systemCatalog(system: HostSystem = hostSystem()): readonly CatalogApp[] {
  return featuresOf(system).macApps ? CATALOG : CATALOG.filter((app) => app.kind !== "mac");
}

/**
 * The Keychain service for a data folder. The usual folder uses "KivoBot". Any other folder,
 * such as a dev daemon's, gets its own service, so it never reads or replaces the user's
 * real sign-ins.
 */
export function keychainService(dataDir: string): string {
  const usual = defaultDataDir();
  return resolve(dataDir) === usual
    ? KEYCHAIN_SERVICE
    : `${KEYCHAIN_SERVICE} (${resolve(dataDir)})`;
}

/** Makes the gateway reachable from the handlers of this runtime. */
export function attachApps(runtime: Runtime, gateway: AppGateway, registry?: RegistryClient): void {
  gateways.set(runtime, gateway);
  if (registry) registries.set(runtime, registry);
  // The bot tools reach the gateway through this port (T20).
  attachAppsPort(runtime, gateway);
}

/** The gateway attached to this runtime, or null. For other daemon parts, such as bot tools. */
export function appsOf(runtime: Runtime): AppGateway | null {
  return gateways.get(runtime) ?? null;
}

/** The MCP registry client attached to this runtime, or null. For the app icon route. */
export function registryOf(runtime: Runtime): RegistryClient | null {
  return registries.get(runtime) ?? null;
}

function registryFor(ctx: RpcContext): RegistryClient {
  const registry = registries.get(ctx.runtime);
  if (!registry) throw new RpcFailure("not_implemented", "This is not available yet.");
  return registry;
}

/** A registry entry as the page sees it, with the connector already added from it. */
function registryServer(entry: RegistryEntry, links: Map<string, string>): RegistryServer {
  return { ...entry.server, addedAppId: links.get(entry.server.name) ?? null };
}

/**
 * What a connector added from the registry keeps: the daemon's own copy of the entry. The
 * link holds only for the entry's own address: an address the user changed, or one the
 * entry cannot be added with, makes a plain custom connector under the usual rules.
 */
async function registrySource(
  ctx: RpcContext,
  name: string,
  url: string | undefined,
): Promise<RegistrySource | null> {
  const entry = await guard(() => registryFor(ctx).get(name));
  if (!entry) {
    throw new RpcFailure("not_found", "The MCP registry has no server with that name.");
  }
  const remote = entry.server.remote;
  if (!remote || remote.problem !== null || url === undefined || !sameUrl(remote.url, url)) {
    return null;
  }
  let website: string | null = null;
  try {
    website = entry.server.websiteUrl ? new URL(entry.server.websiteUrl).hostname : null;
  } catch {
    website = null;
  }
  return { name: entry.server.name, iconUrl: entry.iconUrl, website };
}

function gatewayOf(ctx: RpcContext): AppGateway {
  const gateway = gateways.get(ctx.runtime);
  if (!gateway) throw new RpcFailure("not_implemented", "This is not available yet.");
  return gateway;
}

const CODES: Record<AppGatewayError["code"], ErrorCode> = {
  not_found: "not_found",
  invalid: "invalid",
  not_available: "invalid",
  not_connected: "conflict",
  needs_reconnect: "unauthorized",
  blocked: "conflict",
  unreachable: "internal",
  timeout: "internal",
  refused: "internal",
};

/** Turns a gateway error into the RPC error with the same plain message. */
async function guard<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof AppGatewayError) throw new RpcFailure(CODES[error.code], error.message);
    throw error;
  }
}

function toolInfo(tool: GatewayTool): AppToolInfo {
  return {
    appId: tool.appId,
    name: tool.name,
    title: tool.title,
    description: tool.description,
    effect: tool.effect,
    level: tool.level,
    alwaysAsk: tool.alwaysAsk,
  };
}

function sameUrl(a: string, b: string): boolean {
  try {
    return new URL(a).href === new URL(b.trim()).href;
  } catch {
    return false;
  }
}

export const handlers: HandlerMap = {
  "apps.list": (_params, ctx) => ({ apps: gatewayOf(ctx).list() }),
  "apps.connect": (p, ctx) =>
    guard(() => gatewayOf(ctx).connect(p.appId, p.token === undefined ? {} : { token: p.token })),
  "apps.disconnect": async (p, ctx) => {
    await guard(() => gatewayOf(ctx).disconnect(p.appId));
    return { ok: true };
  },
  "apps.removeCustom": async (p, ctx) => {
    await guard(() => gatewayOf(ctx).removeCustom(p.appId));
    return { ok: true };
  },
  "apps.addCustom": async (p, ctx) => {
    const registry =
      p.registryName === undefined ? null : await registrySource(ctx, p.registryName, p.url);
    return guard(() =>
      gatewayOf(ctx).addCustom({
        name: p.name,
        ...(p.url === undefined ? {} : { url: p.url }),
        ...(p.command === undefined ? {} : { command: p.command }),
        ...(p.token === undefined ? {} : { token: p.token }),
        ...(registry ? { registry } : {}),
      }),
    );
  },
  "apps.registrySearch": async (p, ctx) => {
    const found = await guard(() => registryFor(ctx).search(p.query, p.cursor));
    const links = gatewayOf(ctx).registryLinks();
    return {
      servers: found.entries.map((entry) => registryServer(entry, links)),
      nextCursor: found.nextCursor,
    };
  },
  "apps.setClientId": (p, ctx) => guard(() => gatewayOf(ctx).setClientId(p.appId, p.clientId)),
  "apps.clientFile": async (_p, ctx) => {
    const info = await guard(() => gatewayOf(ctx).clientFile({ force: true }));
    return { url: info.url, status: info.status, message: info.message, document: info.document };
  },
  "apps.tools": async (p, ctx) => ({
    tools: (await guard(() => gatewayOf(ctx).tools(p.appId))).map(toolInfo),
  }),
  "apps.setToolLevel": async (p, ctx) =>
    toolInfo(await guard(() => gatewayOf(ctx).setToolLevel(p.appId, p.tool, p.level))),
};
