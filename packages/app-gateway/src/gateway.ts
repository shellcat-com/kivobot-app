import { randomBytes } from "node:crypto";
import type { AppEvent, AppInfo, AppToolLevel } from "@kivobot/contracts";
import type {
  AppConnectionRecord,
  AppToolLevelRecord,
  Clock,
  CoreStore,
  Logger,
  TimerId,
} from "@kivobot/core/ports";
import {
  type AuthProvider,
  auth,
  extractResourceMetadataUrl,
  extractWWWAuthenticateParams,
} from "@modelcontextprotocol/client";
import {
  availabilityOf,
  CATALOG,
  type CatalogApp,
  catalogApp,
  hostOf,
  type LogoHint,
} from "./catalog";
import { nextLevel } from "./effects";
import { McpProvider } from "./mcp-provider";
import { OAuthAccess, type OAuthDiscovery, RefreshGuard } from "./oauth/access";
import {
  CLIENT_FILE_MESSAGES,
  type ClientFileCheck,
  checkClientFile,
  clientDocumentText,
} from "./oauth/client-file";
import { type CallbackOutcome, LoopbackListener } from "./oauth/loopback";
import { newState, SignInRefused, SignInSession, sameState } from "./oauth/session";
import { type SecretStore, secretNames } from "./secrets";
import { SecretFilter } from "./secrets/filter";
import {
  type AppCallResult,
  AppGatewayError,
  type AppProvider,
  type AppToolDescriptor,
  type GatewayTool,
} from "./types";
import {
  type AddressOptions,
  type AddressUse,
  checkAddress,
  checkUrlShape,
  guardedFetch,
} from "./upstream/address";
import { serverEnv, splitCommand } from "./upstream/command";
import { classifyFailure, errorKind, gatewayErrorIn, SignInRequired } from "./upstream/errors";
import { type LinkTarget, McpLink } from "./upstream/link";

/** The longest an approval card waits for a provider's line (T44). */
const DESCRIBE_TIMEOUT_MS = 5_000;

/** The part of the event hub the gateway needs: a change and its events in one commit. */
export interface GatewayHub {
  commit<T>(fn: (emit: (event: AppEvent) => void) => T): T;
}

export interface AppGatewayOptions {
  store: Pick<CoreStore, "appConnections" | "appToolLevels" | "auditLog">;
  hub: GatewayHub;
  clock: Clock;
  log: Logger;
  /** Read on each use: `oauthClientFileUrl` can change while the daemon runs. */
  settings(): { oauthClientFileUrl: string | null };
  secrets: SecretStore;
  /** The catalogue. Tests pass apps whose servers run on this Mac. */
  catalog?: readonly CatalogApp[];
  /** KivoBot's version, sent to app servers as the client version. */
  clientVersion?: string;
  backoffMs?: readonly number[];
  callTimeoutMs?: number;
  /** How long a sign-in waits for the browser to come back (default 10 minutes). */
  signInTimeoutMs?: number;
  link?: { probeTimeoutMs?: number; connectTimeoutMs?: number };
  /** The fetch under every request to an app or a sign-in server. Each address is checked first. */
  fetch?: typeof fetch;
  /** The resolver and, in tests only, loopback for catalogue apps (see upstream/address.ts). */
  addresses?: AddressOptions;
  /** The environment a custom server's command may see some of. */
  env?: Record<string, string | undefined>;
  /**
   * Dev and tests only: a connector added from the MCP registry may be on this Mac, as the
   * fake servers are. Without it, such a connector is held to the public-only rule (T45).
   */
  registryLocalOk?: boolean;
}

export interface ConnectResult {
  app: AppInfo;
  /** The app's own sign-in page, for the UI to open. Null when no sign-in is needed. */
  signInUrl: string | null;
}

/** What the browser brings back to the loopback address. */
export interface SignInCallback {
  state: string;
  code?: string | null;
  iss?: string | null;
  error?: string | null;
}

export interface SignInResult {
  appId: string;
  outcome: Exclude<CallbackOutcome, "refused">;
  app: AppInfo;
}

export interface CustomAppInput {
  name: string;
  url?: string;
  command?: string;
  /** Only with `url`. */
  token?: string;
  /** The MCP registry server it comes from, with its logo (M2, T45). */
  registry?: RegistrySource;
}

/** What a connector added from the MCP registry keeps about where it came from. */
export interface RegistrySource {
  name: string;
  iconUrl: string | null;
  /** The host of its website. */
  website: string | null;
}

/** KivoBot's client file: its address, what a check found there, and the file to publish. */
export interface ClientFileInfo extends ClientFileCheck {
  url: string | null;
  document: string | null;
}

/** The non-secret things kept in an app's row. */
type AppMeta = {
  auth?: "none" | "token" | "oauth";
  oauth?: OAuthDiscovery;
  protocol?: string;
  /** A client id the user registered with the app and pasted (M2, T45). Not a secret. */
  clientId?: string;
  /** The last sign-in found no way to register: it needs a client file or a client id. */
  needsClient?: boolean;
  registry?: RegistrySource;
};

/** What a Disconnect keeps: the user's own choices, not the sign-in. */
const KEPT_ON_DISCONNECT = ["clientId", "registry"] as const;

/** One app's parts while the daemon runs. */
interface LiveApp {
  provider: AppProvider;
  mcp: McpProvider | null;
  oauth: OAuthAccess | null;
  refreshTimer: TimerId | null;
  stopListening: (() => void) | null;
}

interface PendingSignIn {
  appId: string;
  state: string;
  session: SignInSession;
  listener: LoopbackListener;
  serverUrl: string;
  resourceMetadataUrl: URL | undefined;
  timer: TimerId;
}

const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
const REFRESH_RETRY_MS = 60_000;
/** A pasted client id: printable ASCII, at most the contract's length. */
const CLIENT_ID = /^[\x20-\x7e]{1,500}$/;
/** How long a check of the client file address is trusted. */
const CLIENT_FILE_CHECK_MS = 10 * 60_000;
const CUSTOM_SUMMARY = "A server you added.";

/**
 * The apps gateway (master plan 4.17). It holds one connection to each app the user
 * connected, keeps each sign-in in the secret store, lists each app's tools with a level,
 * and calls them. It makes no network call at start: a connection opens when the user
 * connects an app or something uses one.
 */
export class AppGateway {
  private readonly catalog: readonly CatalogApp[];
  private readonly lives = new Map<string, LiveApp>();
  private readonly registered = new Map<string, AppProvider>();
  private readonly pending = new Map<string, PendingSignIn>();
  private readonly refreshGuard = new RefreshGuard();
  private readonly filters = new Map<string, SecretFilter>();
  private clientFileChecked: { url: string; at: number; check: ClientFileCheck } | null = null;
  private stopped = false;

  constructor(private readonly options: AppGatewayOptions) {
    this.catalog = options.catalog ?? CATALOG;
  }

  // ---- lifecycle ----

  /**
   * Starts the gateway without touching the network. A sign-in that a restart cut off
   * goes back to Connect.
   */
  start(): void {
    for (const row of this.options.store.appConnections.list()) {
      if (row.state !== "connecting") continue;
      this.write(row.appId, { state: "not_connected", error: null });
    }
  }

  /** Closes every connection, stops every custom server, and drops pending sign-ins. */
  async stop(): Promise<void> {
    this.stopped = true;
    for (const pending of [...this.pending.values()]) this.dropPending(pending);
    await Promise.all([...this.lives.keys()].map((appId) => this.closeLive(appId)));
  }

  // ---- reading ----

  /** Every app: the catalogue, then the custom connectors. */
  list(): AppInfo[] {
    const rows = new Map(this.options.store.appConnections.list().map((r) => [r.appId, r]));
    const out: AppInfo[] = [];
    for (const app of this.catalog) {
      const row = rows.get(app.id);
      out.push(row ? this.infoFrom(row) : this.catalogInfo(app));
    }
    const custom = [...rows.values()]
      .filter((r) => r.kind === "custom" && !catalogApp(r.appId, this.catalog))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const row of custom) out.push(this.infoFrom(row));
    return out;
  }

  /** One app. Throws `not_found`. */
  get(appId: string): AppInfo {
    const { catalog, row } = this.lookup(appId);
    return row ? this.infoFrom(row) : this.catalogInfo(catalog as CatalogApp);
  }

  /**
   * An app's tools with their levels. A connected app is asked for its current list. When
   * it cannot be reached, the stored list comes back with no input schemas.
   */
  async tools(appId: string): Promise<GatewayTool[]> {
    const { row } = this.lookup(appId);
    const registered = this.registered.get(appId);
    const connected = row?.state === "connected" || row?.state === "error";
    let current: AppToolDescriptor[] | null = null;
    try {
      // A This Mac app lists its tools without the network, so it shows them before Connect.
      if (registered) current = await registered.listTools();
      else if (connected) current = await this.liveApp(appId).provider.listTools();
    } catch {
      current = null;
    }
    if (current && connected) this.syncTools(appId, current);
    const stored = new Map(this.storedLevels(appId).map((r) => [r.tool, r]));
    if (current) {
      return current.map((tool) => {
        const before = stored.get(tool.name) ?? null;
        const level = nextLevel({
          stored: before,
          effect: tool.effect,
          alwaysAsk: !!tool.alwaysAsk,
        });
        return gatewayTool(appId, tool, level);
      });
    }
    return [...stored.values()].map((r) => ({
      appId,
      name: r.tool,
      title: r.title,
      description: r.description,
      effect: r.effect,
      level: r.level,
      inputSchema: null,
      alwaysAsk: false,
    }));
  }

  // ---- connecting ----

  /**
   * Connects an app. For an app with a sign-in page, the result carries the address for the
   * UI to open, and the app stays `connecting` until the browser comes back. A token app
   * needs `token` the first time.
   */
  async connect(appId: string, options: { token?: string } = {}): Promise<ConnectResult> {
    const { catalog, row } = this.lookup(appId);
    const name = catalog?.name ?? row?.name ?? appId;
    if (catalog) {
      const availability = availabilityOf(
        catalog,
        this.options.settings(),
        this.metaOf(appId).clientId ?? null,
      );
      if (availability !== "available") {
        throw new AppGatewayError(
          "not_available",
          catalog.closed?.reason ?? `${name} is not available yet.`,
        );
      }
      if (catalog.kind === "mac") {
        if (options.token) throw new AppGatewayError("invalid", `${name} does not use a token.`);
        return { app: await this.connectMac(appId, name), signInUrl: null };
      }
    }

    const method = this.methodOf(appId, catalog, row);
    const names = secretNames(appId);
    if (options.token && (method === "oauth" || method === "command")) {
      throw new AppGatewayError(
        "invalid",
        method === "oauth"
          ? `${name} connects through its own sign-in page, not a token.`
          : "A token goes with a web address, not a command.",
      );
    }
    const storedToken =
      !options.token && (method === "token" || method === "url")
        ? (await this.options.secrets.get(names.token)) !== null
        : false;
    if (method === "token" && !options.token && !storedToken) {
      throw new AppGatewayError(
        "invalid",
        `${name} connects with a personal access token. Paste one to connect.`,
      );
    }
    const meta: AppMeta = { ...this.metaOf(appId) };
    if (method === "command") meta.auth = "none";
    else if (method === "oauth") meta.auth = "oauth";
    else if (options.token || storedToken) meta.auth = "token";
    else meta.auth = meta.auth === "oauth" ? "oauth" : "none";

    this.dropPendingFor(appId);
    await this.closeLive(appId);
    if (options.token) await this.options.secrets.set(names.token, options.token);
    this.write(appId, { state: "connecting", error: null, connectedAt: null, meta });

    try {
      const canSignIn = meta.auth === "oauth" || meta.auth === "none";
      const signInFirst = meta.auth === "oauth" && !(await this.liveApp(appId).oauth?.hasTokens());
      if (!signInFirst) {
        try {
          await this.liveApp(appId).mcp?.open();
          this.audit("app.connect", { appId, outcome: "connected" });
          return { app: this.get(appId), signInUrl: null };
        } catch (error) {
          if (!(canSignIn && method !== "command" && classifyFailure(error) === "auth")) {
            this.connectFailed(appId, name, error);
            this.audit("app.connect", { appId, outcome: "failed" });
            return { app: this.get(appId), signInUrl: null };
          }
        }
      }
      await this.closeLive(appId);
      this.write(appId, { state: "connecting", error: null });
      const signInUrl = await this.startSignIn(appId, name);
      return { app: this.get(appId), signInUrl };
    } catch (error) {
      this.connectFailed(appId, name, error);
      return { app: this.get(appId), signInUrl: null };
    }
  }

  /**
   * Finishes a sign-in when the browser comes back to the loopback address. A `state` that
   * no sign-in made is refused with `invalid`, and the sign-in it may belong to keeps waiting.
   */
  async finishSignIn(params: SignInCallback): Promise<SignInResult> {
    const pending = [...this.pending.values()].find((p) => sameState(p.state, params.state ?? ""));
    if (!pending) {
      this.options.log.warn("apps.sign_in_refused", { reason: "state" });
      throw new AppGatewayError(
        "invalid",
        "This sign-in link is not valid. Start again from Apps.",
      );
    }
    this.pending.delete(pending.state);
    this.options.clock.clearTimeout(pending.timer);
    const { appId } = pending;
    const name = this.get(appId).name;
    try {
      if (params.error || !params.code) {
        this.write(appId, { state: "not_connected", error: "The sign-in was cancelled." });
        this.audit("app.sign_in", { appId, outcome: "cancelled" });
        return { appId, outcome: "cancelled", app: this.get(appId) };
      }
      const result = await auth(pending.session, {
        serverUrl: pending.serverUrl,
        authorizationCode: params.code,
        ...(params.iss ? { iss: params.iss } : {}),
        ...(pending.resourceMetadataUrl
          ? { resourceMetadataUrl: pending.resourceMetadataUrl }
          : {}),
        fetchFn: this.signInFetch(),
      });
      const done = pending.session.result();
      const discovery = pending.session.discoveryRecord();
      if (result !== "AUTHORIZED" || !done || !discovery)
        throw new Error("The sign-in returned no tokens.");
      if (this.options.store.appConnections.get(appId)?.state !== "connecting") {
        // The user disconnected or connected again while the code was exchanged.
        return { appId, outcome: "cancelled", app: this.get(appId) };
      }
      await this.closeLive(appId);
      // A refresh of the earlier sign-in must not store its tokens over these.
      await this.refreshGuard.invalidate(appId);
      this.filterFor(appId).add(done.client.client_secret);
      await this.options.secrets.set(secretNames(appId).client, JSON.stringify(done.client));
      const { needsClient: _found, ...meta } = this.metaOf(appId);
      this.write(appId, { meta: { ...meta, auth: "oauth", oauth: discovery } });
      const live = this.liveApp(appId);
      // A refresh token from an earlier sign-in must not outlive it.
      await live.oauth?.clear();
      await live.oauth?.save(done.tokens);
      this.audit("app.sign_in", { appId, outcome: "signed_in" });
      this.options.log.info("apps.sign_in_finished", { appId });
      try {
        await live.mcp?.open();
      } catch (error) {
        this.connectFailed(appId, name, error);
      }
      return { appId, outcome: "signed_in", app: this.get(appId) };
    } catch (error) {
      this.options.log.warn("apps.sign_in_failed", { appId, error: errorKind(error) });
      this.audit("app.sign_in", { appId, outcome: "failed" });
      this.write(appId, {
        state: "error",
        error: `The sign-in to ${name} did not finish. Try again.`,
      });
      return { appId, outcome: "failed", app: this.get(appId) };
    } finally {
      pending.listener.stop();
    }
  }

  /** Disconnects an app: closes it, stops its server, and deletes its secrets. */
  async disconnect(appId: string): Promise<void> {
    const { row } = this.lookup(appId);
    this.dropPendingFor(appId);
    await this.closeLive(appId);
    // A refresh still running must not write its tokens back after the delete below.
    await this.refreshGuard.invalidate(appId);
    const names = secretNames(appId);
    await this.options.secrets.delete(names.token);
    await this.options.secrets.delete(names.oauth);
    await this.options.secrets.delete(names.client);
    if (row) {
      const meta = this.metaOf(appId);
      const kept: AppMeta = {};
      for (const key of KEPT_ON_DISCONNECT) {
        if (meta[key] !== undefined) Object.assign(kept, { [key]: meta[key] });
      }
      this.write(
        appId,
        { state: "not_connected", error: null, connectedAt: null, meta: kept },
        { action: "app.disconnect", detail: {} },
      );
    }
    this.options.log.info("apps.disconnected", { appId });
  }

  /**
   * Removes a custom connector: disconnects it, which stops its server and deletes its
   * secrets, then deletes its tool levels and its row. An app from the catalogue is refused.
   */
  async removeCustom(appId: string): Promise<void> {
    const { catalog, row } = this.lookup(appId);
    if (catalog || !row) {
      throw new AppGatewayError(
        "invalid",
        "Only a custom connector can be removed. Disconnect an app from the catalogue instead.",
      );
    }
    await this.disconnect(appId);
    const now = this.now();
    this.options.hub.commit((emit) => {
      for (const level of this.storedLevels(appId)) {
        this.options.store.appToolLevels.delete(appId, level.tool);
      }
      this.options.store.appConnections.delete(appId);
      this.appendAudit("app.custom_removed", { appId }, now);
      emit({ type: "app.removed", appId });
    });
    this.filters.delete(appId);
    this.options.log.info("apps.custom_removed", { appId });
  }

  /**
   * Adds a custom connector: a web address with an optional token, or a command that starts
   * a local server. It connects at once. A server that wants a sign-in waits for Connect.
   */
  async addCustom(input: CustomAppInput): Promise<AppInfo> {
    const name = input.name.trim();
    if (!name) throw new AppGatewayError("invalid", "Give the connector a name.");
    if ((input.url === undefined) === (input.command === undefined)) {
      throw new AppGatewayError("invalid", "Give a web address or a command, and not both.");
    }
    if (input.token !== undefined && input.url === undefined) {
      throw new AppGatewayError("invalid", "A token goes with a web address, not a command.");
    }
    let url: string | null = null;
    let command: string | null = null;
    if (input.url !== undefined) {
      url = checkServerUrl(input.url);
      // An address from the MCP registry is someone else's: public HTTPS only. One the user
      // types may be on this Mac or the private network, behind the form's warning.
      await checkAddress(
        new URL(url),
        input.registry ? this.registryUse() : "custom",
        this.options.addresses,
      );
    }
    if (input.command !== undefined) {
      try {
        splitCommand(input.command);
      } catch (error) {
        throw new AppGatewayError("invalid", (error as Error).message);
      }
      command = input.command;
    }

    const appId = `custom-${randomBytes(6).toString("hex")}`;
    if (input.token) await this.options.secrets.set(secretNames(appId).token, input.token);
    const now = this.now();
    const row: AppConnectionRecord = {
      appId,
      kind: "custom",
      name,
      url,
      command,
      state: "connecting",
      host: hostOf(url),
      error: null,
      connectedAt: null,
      meta: {
        auth: input.token ? "token" : "none",
        ...(input.registry ? { registry: input.registry } : {}),
      } satisfies AppMeta,
      createdAt: now,
      updatedAt: now,
    };
    this.options.hub.commit((emit) => {
      this.options.store.appConnections.upsert(row);
      this.appendAudit(
        "app.custom_added",
        {
          appId,
          transport: url ? "http" : "stdio",
          ...(input.registry ? { registry: input.registry.name } : {}),
        },
        now,
      );
      emit({ type: "app.updated", app: this.infoFrom(row) });
    });

    try {
      await this.liveApp(appId).mcp?.open();
    } catch (error) {
      if (url && !input.token && classifyFailure(error) === "auth") {
        await this.closeLive(appId);
        this.write(appId, {
          state: "not_connected",
          error: "This server needs a sign-in. Press Connect.",
        });
      } else {
        this.connectFailed(appId, name, error);
      }
    }
    return this.get(appId);
  }

  // ---- client registration (M2, T45) ----

  /**
   * Saves or clears the client id the user registered with an app and pasted. The next
   * sign-in uses it first. A This Mac app, a token app, and a command are refused.
   */
  setClientId(appId: string, clientId: string | null): AppInfo {
    const { catalog, row } = this.lookup(appId);
    const name = catalog?.name ?? row?.name ?? appId;
    const method = catalog?.kind === "mac" ? "mac" : this.methodOf(appId, catalog, row);
    if (method !== "oauth" && method !== "url") {
      throw new AppGatewayError("invalid", `${name} does not sign in with a client id.`);
    }
    if (catalog?.closed?.availability === "needs_provider_approval") {
      throw new AppGatewayError("not_available", catalog.closed.reason);
    }
    const value = clientId?.trim() || null;
    if (value !== null && !CLIENT_ID.test(value)) {
      throw new AppGatewayError(
        "invalid",
        "A client id uses only letters, digits, and plain symbols, as the app's site shows it.",
      );
    }
    const { clientId: _old, needsClient: _found, ...rest } = this.metaOf(appId);
    const meta: AppMeta = value ? { ...rest, clientId: value } : rest;
    // The current sign-in keeps its client until the next Connect, which uses this one.
    return this.write(
      appId,
      { meta },
      { action: "app.client_id", detail: { set: value !== null } },
    );
  }

  /**
   * KivoBot's client file: the address in settings, whether a sign-in server can read the
   * file there, and the file to publish. A check is trusted for ten minutes; `force` reads
   * the address again.
   */
  async clientFile(options: { force?: boolean } = {}): Promise<ClientFileInfo> {
    const url = this.options.settings().oauthClientFileUrl;
    if (!url)
      return {
        url: null,
        document: null,
        status: "not_set",
        message: CLIENT_FILE_MESSAGES.not_set,
      };
    const now = this.options.clock.now();
    const cached = this.clientFileChecked;
    let check: ClientFileCheck;
    if (!options.force && cached?.url === url && now - cached.at < CLIENT_FILE_CHECK_MS) {
      check = cached.check;
    } else {
      check = await checkClientFile(url, this.signInFetch());
      this.clientFileChecked = { url, at: this.options.clock.now(), check };
      this.options.log.info("apps.client_file_checked", { status: check.status });
    }
    return { url, document: clientDocumentText(url), ...check };
  }

  /** Where a custom connector's logo comes from, when it came from the MCP registry. */
  logoHint(appId: string): LogoHint | null {
    const registry = this.metaOf(appId).registry;
    return registry ? { iconUrl: registry.iconUrl, website: registry.website } : null;
  }

  /** The custom connector added from each MCP registry server, by registry name. */
  registryLinks(): Map<string, string> {
    const out = new Map<string, string>();
    for (const row of this.options.store.appConnections.list()) {
      const name = (row.meta as AppMeta | null)?.registry?.name;
      if (row.kind === "custom" && name && !out.has(name)) out.set(name, row.appId);
    }
    return out;
  }

  // ---- tools ----

  /** Sets one tool's level. A tool that sends always asks and cannot be set to Always allow. */
  async setToolLevel(appId: string, tool: string, level: AppToolLevel): Promise<GatewayTool> {
    const { catalog, row } = this.lookup(appId);
    const found = (await this.tools(appId)).find((t) => t.name === tool);
    if (!found) {
      throw new AppGatewayError(
        "not_found",
        `${catalog?.name ?? row?.name} has no tool named ${tool}.`,
      );
    }
    if (level === "always_allow" && found.alwaysAsk) {
      throw new AppGatewayError("invalid", "Sending always asks first in this version.");
    }
    const now = this.now();
    this.options.hub.commit((emit) => {
      if (!this.options.store.appConnections.get(appId)) {
        this.options.store.appConnections.upsert(this.newRow(appId, now));
      }
      this.options.store.appToolLevels.upsert({
        appId,
        tool,
        level,
        effect: found.effect,
        title: found.title,
        description: found.description,
        updatedAt: now,
      });
      this.appendAudit("app.tool_level", { appId, tool, level }, now);
      emit({ type: "app.updated", app: this.get(appId) });
    });
    return { ...found, level };
  }

  /**
   * Calls one tool of a connected app. It refuses a tool set to Blocked. Ask first is the
   * caller's to handle before it calls (master plan 4.17).
   */
  async call(
    appId: string,
    tool: string,
    args: Record<string, unknown>,
    options: { signal?: AbortSignal } = {},
  ): Promise<AppCallResult> {
    const { catalog, row } = this.lookup(appId);
    const name = catalog?.name ?? row?.name ?? appId;
    if (!row || row.state === "not_connected" || row.state === "connecting") {
      throw new AppGatewayError("not_connected", `${name} is not connected.`);
    }
    if (row.state === "needs_reconnect") {
      throw new AppGatewayError(
        "needs_reconnect",
        `${name} needs you to sign in again. Open Apps and press Reconnect.`,
      );
    }
    const blocked = () => {
      const stored = this.storedLevels(appId).find((t) => t.tool === tool);
      if (stored?.level === "blocked") {
        throw new AppGatewayError("blocked", `You set ${stored.title} in ${name} to Blocked.`);
      }
      return stored ?? null;
    };
    const stored = blocked();
    const provider = this.liveApp(appId).provider;
    const tools = await provider.listTools();
    if (!tools.some((t) => t.name === tool)) {
      throw new AppGatewayError("not_found", `${name} has no tool named ${tool}.`);
    }
    if (!stored) {
      this.syncTools(appId, tools);
      blocked();
    }
    const started = this.options.clock.now();
    try {
      const result = await provider.callTool(tool, args, options);
      this.options.log.info("apps.call", {
        appId,
        tool,
        ok: !result.isError,
        ms: this.options.clock.now() - started,
      });
      return result;
    } catch (error) {
      this.options.log.warn("apps.call_failed", { appId, tool, error: errorKind(error) });
      throw error;
    }
  }

  /**
   * Registers an app that is not an MCP server, such as a This Mac app. Its id must be a
   * This Mac app in the catalogue. Returns a function that removes it.
   */
  registerProvider(provider: AppProvider): () => void {
    const app = catalogApp(provider.id, this.catalog);
    if (app?.kind !== "mac") throw new Error(`${provider.id} is not a This Mac app.`);
    void this.closeLive(provider.id);
    this.registered.set(provider.id, provider);
    // A change in how a This Mac app is reached shows in its details (T44).
    const stopAccess = provider.onAccessChanged?.(() => {
      if (this.registered.get(provider.id) !== provider) return;
      this.options.hub.commit((emit) => emit({ type: "app.updated", app: this.get(provider.id) }));
    });
    return () => {
      if (this.registered.get(provider.id) !== provider) return;
      stopAccess?.();
      this.registered.delete(provider.id);
      void this.closeLive(provider.id);
    };
  }

  /**
   * The approval card's line for a call to a This Mac app, from its provider (T44), or null.
   * It waits at most 5 seconds, so a slow lookup never holds the card back for long.
   */
  async describeCall(
    appId: string,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<string | null> {
    const provider = this.registered.get(appId);
    if (!provider?.describeCall) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), DESCRIBE_TIMEOUT_MS);
    });
    try {
      return await Promise.race([provider.describeCall(tool, args).catch(() => null), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  // ---- inside ----

  private async connectMac(appId: string, name: string): Promise<AppInfo> {
    const provider = this.registered.get(appId);
    if (!provider) {
      throw new AppGatewayError("not_available", `KivoBot cannot use ${name} on this Mac yet.`);
    }
    this.write(appId, { state: "connecting", error: null });
    try {
      const status = await provider.status();
      if (status.state !== "ready") {
        this.audit("app.connect", { appId, outcome: status.state });
        return this.write(appId, { state: "error", error: status.message });
      }
      const tools = await provider.listTools();
      this.syncTools(appId, tools);
      this.liveApp(appId);
      this.audit("app.connect", { appId, outcome: "connected" });
      return this.write(appId, { state: "connected", error: null, connectedAt: this.now() });
    } catch (error) {
      this.options.log.warn("apps.connect_failed", { appId, error: errorKind(error) });
      return this.write(appId, { state: "error", error: `KivoBot could not use ${name}.` });
    }
  }

  /**
   * After a failed connect, makes sure the app does not stay at `connecting`. The message is
   * KivoBot's own, never the server's words, because it is stored and sent in events.
   */
  private connectFailed(appId: string, name: string, error: unknown): void {
    // A newer Connect or a Disconnect closed this attempt. It owns the state now.
    if (error instanceof AppGatewayError && error.code === "not_connected") return;
    this.options.log.warn("apps.connect_failed", { appId, error: errorKind(error) });
    if (this.options.store.appConnections.get(appId)?.state !== "connecting") return;
    let message = `KivoBot could not connect ${name}.`;
    const own = gatewayErrorIn(error);
    if (own?.code === "invalid") message = own.message;
    else {
      const kind = classifyFailure(error);
      if (kind === "network") message = `${name} cannot be reached right now.`;
      else if (kind === "timeout") message = `${name} did not answer in time.`;
      else if (kind === "refused") message = `${name} refused the connection.`;
      else if (kind === "auth") message = `${name} refused the sign-in.`;
    }
    this.write(appId, { state: "error", error: message });
  }

  /** Starts a sign-in and returns the app's sign-in page, or null when none was needed. */
  private async startSignIn(appId: string, name: string): Promise<string | null> {
    const serverUrl = checkServerUrl(this.serverUrlOf(appId));
    const state = newState();
    // The order the MCP authorization spec gives: a client id the user registered, then the
    // client file when the sign-in server reads such files, then dynamic registration.
    const clientFile = await this.clientFile();
    const listener = LoopbackListener.start((params) => this.onCallback(params));
    const session = new SignInSession({
      redirectUrl: listener.redirectUrl,
      clientMetadataUrl: clientFile.status === "ok" ? clientFile.url : null,
      clientId: this.metaOf(appId).clientId ?? null,
      state,
      checkUrl: async (url) => {
        await checkAddress(url, "sign_in", this.options.addresses);
      },
    });
    let resourceMetadataUrl: URL | undefined;
    // The SDK may swallow a refused address during discovery and fail later for another
    // reason. The first refusal is the one the user needs to read.
    let refused: AppGatewayError | null = null;
    const signInFetch = this.signInFetch((error) => {
      refused ??= error;
    });
    // The server's 401 starts discovery: its resource metadata, then its sign-in server,
    // registration, and the sign-in page with PKCE, `state`, and `resource`.
    const probe: AuthProvider = {
      token: async () => undefined,
      onUnauthorized: async (ctx) => {
        resourceMetadataUrl = extractResourceMetadataUrl(ctx.response);
        const { scope } = extractWWWAuthenticateParams(ctx.response);
        const result = await auth(session, {
          serverUrl,
          ...(resourceMetadataUrl ? { resourceMetadataUrl } : {}),
          ...(scope ? { scope } : {}),
          fetchFn: signInFetch,
        });
        if (result === "REDIRECT") throw new SignInRequired();
      },
    };
    try {
      const link = await McpLink.open(
        { kind: "http", url: serverUrl, auth: probe, fetch: this.appFetch(appId) },
        {
          clientVersion: this.options.clientVersion ?? "0.0.0",
          onToolsChanged() {},
          onClosed() {},
          ...this.options.link,
        },
      );
      // The server let KivoBot in without a sign-in.
      await link.close();
      listener.stop();
      this.write(appId, { meta: { ...this.metaOf(appId), auth: "none" } });
      try {
        await this.liveApp(appId).mcp?.open();
      } catch (error) {
        this.connectFailed(appId, name, error);
      }
      return null;
    } catch (error) {
      if (error instanceof SignInRequired && session.authorizationUrl) {
        const timer = this.options.clock.setTimeout(
          () => this.expireSignIn(state),
          this.options.signInTimeoutMs ?? SIGN_IN_TIMEOUT_MS,
        );
        this.pending.set(state, {
          appId,
          state,
          session,
          listener,
          serverUrl,
          resourceMetadataUrl,
          timer,
        });
        this.audit("app.sign_in", { appId, outcome: "started" });
        this.options.log.info("apps.sign_in_started", { appId });
        return session.authorizationUrl.href;
      }
      listener.stop();
      this.options.log.warn("apps.sign_in_failed", { appId, error: errorKind(error) });
      this.audit("app.sign_in", { appId, outcome: "failed" });
      if (cannotRegister(error)) {
        this.write(appId, {
          state: "error",
          error: needsClientMessage(name, clientFile),
          meta: { ...this.metaOf(appId), needsClient: true },
        });
        return null;
      }
      this.write(appId, {
        state: "error",
        error: (refused as AppGatewayError | null)?.message ?? signInFailure(name, error),
      });
      return null;
    }
  }

  private async onCallback(params: URLSearchParams): Promise<CallbackOutcome> {
    try {
      const result = await this.finishSignIn({
        state: params.get("state") ?? "",
        code: params.get("code"),
        iss: params.get("iss"),
        error: params.get("error"),
      });
      return result.outcome;
    } catch {
      return "refused";
    }
  }

  private expireSignIn(state: string): void {
    const pending = this.pending.get(state);
    if (!pending) return;
    this.dropPending(pending);
    this.write(pending.appId, {
      state: "not_connected",
      error: "The sign-in timed out. Press Connect to try again.",
    });
  }

  private dropPendingFor(appId: string): void {
    for (const pending of [...this.pending.values()]) {
      if (pending.appId === appId) this.dropPending(pending);
    }
  }

  private dropPending(pending: PendingSignIn): void {
    this.pending.delete(pending.state);
    this.options.clock.clearTimeout(pending.timer);
    pending.listener.stop();
  }

  /** The parts for one app, made on first use. Opening a link waits for a use. */
  private liveApp(appId: string): LiveApp {
    const existing = this.lives.get(appId);
    if (existing) return existing;
    if (this.stopped) throw new AppGatewayError("not_connected", "KivoBot is stopping.");
    const registered = this.registered.get(appId);
    let live: LiveApp;
    if (registered) {
      live = {
        provider: registered,
        mcp: null,
        oauth: null,
        refreshTimer: null,
        stopListening: null,
      };
      live.stopListening =
        registered.onToolsChanged?.(() => {
          if (this.lives.get(appId) !== live) return;
          void registered
            .listTools()
            .then((tools) => this.syncTools(appId, tools))
            .catch(() => {});
        }) ?? null;
    } else {
      const name = this.get(appId).name;
      const oauth = new OAuthAccess({
        appId,
        appName: name,
        secrets: this.options.secrets,
        clock: this.options.clock,
        discovery: () => this.metaOf(appId).oauth ?? null,
        guard: this.refreshGuard,
        filter: this.filterFor(appId),
        fetch: this.signInFetch(),
      });
      const current = () => this.lives.get(appId) === live;
      const mcp: McpProvider = new McpProvider({
        appId,
        appName: name,
        target: () => this.target(appId, oauth),
        clock: this.options.clock,
        log: this.options.log,
        filter: this.filterFor(appId),
        clientVersion: this.options.clientVersion ?? "0.0.0",
        ...(this.options.backoffMs ? { backoffMs: this.options.backoffMs } : {}),
        ...(this.options.callTimeoutMs ? { callTimeoutMs: this.options.callTimeoutMs } : {}),
        ...(this.options.link ? { link: this.options.link } : {}),
        events: {
          live: ({ protocolVersion, tools }) => {
            if (!current()) return;
            this.syncTools(appId, tools);
            const row = this.options.store.appConnections.get(appId);
            this.write(appId, {
              state: "connected",
              error: null,
              connectedAt: row?.connectedAt ?? this.now(),
              meta: { ...this.metaOf(appId), protocol: protocolVersion },
            });
            this.scheduleRefresh(appId);
          },
          toolsChanged: (tools) => {
            if (current()) this.syncTools(appId, tools);
          },
          dropped: () => {
            if (!current()) return;
            this.write(appId, {
              state: "error",
              error: `${name} cannot be reached right now. KivoBot keeps trying.`,
            });
          },
          gaveUp: () => {
            if (!current()) return;
            this.write(appId, {
              state: "error",
              error: `KivoBot could not reach ${name}. Press Reconnect to try again.`,
            });
          },
          needsReconnect: () => {
            if (!current()) return;
            this.clearRefresh(live);
            const byToken = this.metaOf(appId).auth === "token";
            this.write(appId, {
              state: "needs_reconnect",
              error: byToken
                ? `${name} refused the token. Connect again with a new one.`
                : `Your sign-in to ${name} has ended. Press Reconnect to sign in again.`,
            });
          },
        },
      });
      live = { provider: mcp, mcp, oauth, refreshTimer: null, stopListening: null };
    }
    this.lives.set(appId, live);
    return live;
  }

  private async closeLive(appId: string): Promise<void> {
    const live = this.lives.get(appId);
    if (!live) return;
    this.lives.delete(appId);
    this.clearRefresh(live);
    live.stopListening?.();
    // A registered provider stays registered, but it is closed like an MCP link. It opens
    // again on its next use.
    await live.provider.close?.().catch((error: unknown) => {
      this.options.log.warn("apps.close_failed", { appId, error: errorKind(error) });
    });
  }

  /** Where the app's server is, with the right credentials. */
  private async target(appId: string, oauth: OAuthAccess): Promise<LinkTarget> {
    const { row } = this.lookup(appId);
    if (row?.command) {
      const [command, ...args] = splitCommand(row.command);
      return {
        kind: "stdio",
        command: command as string,
        args,
        env: serverEnv(this.options.env),
      };
    }
    const url = checkServerUrl(this.serverUrlOf(appId), this.useOf(appId), this.options.addresses);
    const fetch = this.appFetch(appId);
    const meta = this.metaOf(appId);
    if (meta.auth === "token") {
      const token = await this.options.secrets.get(secretNames(appId).token);
      if (!token) throw new SignInRequired();
      this.filterFor(appId).add(token);
      return { kind: "http", url, fetch, auth: { token: async () => token } };
    }
    if (meta.auth === "oauth") {
      if (!(await oauth.hasTokens())) throw new SignInRequired();
      await oauth.loadSecrets();
      return { kind: "http", url, fetch, auth: oauth.authProvider() };
    }
    return {
      kind: "http",
      url,
      fetch,
      auth: {
        token: async () => undefined,
        onUnauthorized: async () => {
          throw new SignInRequired();
        },
      },
    };
  }

  /** Refreshes the access token ahead of expiry while the app is connected. */
  private scheduleRefresh(appId: string): void {
    const live = this.lives.get(appId);
    if (!live?.oauth) return;
    this.clearRefresh(live);
    void live.oauth.dueAt().then((due) => {
      if (due === null || this.lives.get(appId) !== live || live.refreshTimer !== null) return;
      const delay = Math.max(0, due - this.options.clock.now());
      live.refreshTimer = this.options.clock.setTimeout(() => this.refreshNow(appId, live), delay);
    });
  }

  private refreshNow(appId: string, live: LiveApp): void {
    live.refreshTimer = null;
    if (this.lives.get(appId) !== live) return;
    // The refresh skips a token that a request has refreshed already.
    void live.oauth?.refresh().then((outcome) => {
      if (this.lives.get(appId) !== live) return;
      this.options.log.info("apps.token_refresh", { appId, outcome });
      if (outcome === "ok") this.scheduleRefresh(appId);
      else if (outcome === "unreachable") {
        live.refreshTimer = this.options.clock.setTimeout(
          () => this.scheduleRefresh(appId),
          REFRESH_RETRY_MS,
        );
      } else live.mcp?.signInEnded();
    });
  }

  private clearRefresh(live: LiveApp): void {
    if (live.refreshTimer !== null) this.options.clock.clearTimeout(live.refreshTimer);
    live.refreshTimer = null;
  }

  /** Stores the tool list: new tools get the default level, the user's levels stay. */
  private syncTools(appId: string, tools: AppToolDescriptor[]): void {
    const stored = new Map(this.storedLevels(appId).map((r) => [r.tool, r]));
    const now = this.now();
    const changes: AppToolLevelRecord[] = [];
    for (const tool of tools) {
      const before = stored.get(tool.name) ?? null;
      const level = nextLevel({ stored: before, effect: tool.effect, alwaysAsk: !!tool.alwaysAsk });
      stored.delete(tool.name);
      if (
        before &&
        before.level === level &&
        before.effect === tool.effect &&
        before.title === tool.title &&
        before.description === tool.description
      ) {
        continue;
      }
      changes.push({
        appId,
        tool: tool.name,
        level,
        effect: tool.effect,
        title: tool.title,
        description: tool.description,
        updatedAt: now,
      });
    }
    const removed = [...stored.keys()];
    if (changes.length === 0 && removed.length === 0) return;
    this.options.hub.commit((emit) => {
      if (!this.options.store.appConnections.get(appId)) {
        this.options.store.appConnections.upsert(this.newRow(appId, now));
      }
      for (const change of changes) this.options.store.appToolLevels.upsert(change);
      for (const tool of removed) this.options.store.appToolLevels.delete(appId, tool);
      // There is no event for tools, so the app's own event tells the UI to read them again.
      emit({ type: "app.updated", app: this.get(appId) });
    });
  }

  private storedLevels(appId: string): AppToolLevelRecord[] {
    return this.options.store.appToolLevels.list(appId);
  }

  /** Writes a change to an app's row and sends `app.updated`, in one commit. */
  private write(
    appId: string,
    patch: Partial<Pick<AppConnectionRecord, "state" | "error" | "connectedAt" | "meta">>,
    audit?: { action: string; detail: Record<string, unknown> },
  ): AppInfo {
    const now = this.now();
    return this.options.hub.commit((emit) => {
      const stored = this.options.store.appConnections.get(appId);
      const current = stored ?? this.newRow(appId, now);
      const next: AppConnectionRecord = { ...current, ...patch, updatedAt: now };
      const info = this.infoFrom(next);
      // The meta is not part of AppInfo, so a change to it alone sends no event.
      const visible =
        !stored ||
        next.state !== current.state ||
        next.error !== current.error ||
        next.connectedAt !== current.connectedAt;
      const metaChanged = JSON.stringify(next.meta) !== JSON.stringify(current.meta);
      if (!visible && !metaChanged && !audit) return info;
      this.options.store.appConnections.upsert(next);
      if (audit) this.appendAudit(audit.action, { appId, ...audit.detail }, now);
      if (visible || audit) emit({ type: "app.updated", app: info });
      return info;
    });
  }

  private audit(action: string, detail: Record<string, unknown>): void {
    const now = this.now();
    this.options.hub.commit(() => this.appendAudit(action, detail, now));
  }

  private appendAudit(action: string, detail: Record<string, unknown>, at: string): void {
    this.options.store.auditLog.append({ at, action, botId: null, detail });
  }

  /** What an app's server address is for, for the address rules. */
  private useOf(appId: string): AddressUse {
    if (catalogApp(appId, this.catalog)) return "app";
    return this.metaOf(appId).registry ? this.registryUse() : "custom";
  }

  /** The address rule for a connector added from the MCP registry. */
  private registryUse(): AddressUse {
    return this.options.registryLocalOk ? "custom" : "app";
  }

  /** The fetch for an app's MCP server. It checks the address before each request. */
  private appFetch(appId: string): typeof fetch {
    return guardedFetch(this.useOf(appId), this.fetchOptions());
  }

  /**
   * The fetch for sign-in servers: public HTTPS only, checked before each request.
   * `onRefused` hears about each address it refuses.
   */
  private signInFetch(onRefused?: (error: AppGatewayError) => void): typeof fetch {
    const guarded = guardedFetch("sign_in", this.fetchOptions());
    if (!onRefused) return guarded;
    return (async (input: string | URL | Request, init?: RequestInit) => {
      try {
        return await guarded(input, init);
      } catch (error) {
        if (error instanceof AppGatewayError && error.code === "invalid") onRefused(error);
        throw error;
      }
    }) as typeof fetch;
  }

  private fetchOptions(): AddressOptions & { fetch?: typeof fetch } {
    return {
      ...this.options.addresses,
      ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
    };
  }

  /** The secrets KivoBot knows for an app, to clean what the app returns. Memory only. */
  private filterFor(appId: string): SecretFilter {
    let filter = this.filters.get(appId);
    if (!filter) {
      filter = new SecretFilter();
      this.filters.set(appId, filter);
    }
    return filter;
  }

  private lookup(appId: string): { catalog: CatalogApp | null; row: AppConnectionRecord | null } {
    const catalog = catalogApp(appId, this.catalog);
    const row = this.options.store.appConnections.get(appId);
    if (!catalog && !row) throw new AppGatewayError("not_found", `There is no app named ${appId}.`);
    return { catalog, row };
  }

  /** How a non-Mac app connects. */
  private methodOf(
    appId: string,
    catalog: CatalogApp | null,
    row: AppConnectionRecord | null,
  ): "oauth" | "token" | "url" | "command" {
    if (catalog) return catalog.signIn === "token" ? "token" : "oauth";
    if (row?.command) return "command";
    if (row?.url) return "url";
    throw new AppGatewayError("not_found", `There is no app named ${appId}.`);
  }

  private metaOf(appId: string): AppMeta {
    return (this.options.store.appConnections.get(appId)?.meta ?? {}) as AppMeta;
  }

  private serverUrlOf(appId: string): string {
    const { catalog, row } = this.lookup(appId);
    const url = catalog?.serverUrl ?? row?.url ?? null;
    if (!url) throw new AppGatewayError("invalid", "This app has no web address.");
    return url;
  }

  private newRow(appId: string, now: string): AppConnectionRecord {
    const catalog = catalogApp(appId, this.catalog);
    if (!catalog) throw new AppGatewayError("not_found", `There is no app named ${appId}.`);
    return {
      appId,
      kind: catalog.kind,
      name: catalog.name,
      url: catalog.serverUrl,
      command: null,
      state: "not_connected",
      host: hostOf(catalog.serverUrl),
      error: null,
      connectedAt: null,
      meta: {},
      createdAt: now,
      updatedAt: now,
    };
  }

  private catalogInfo(app: CatalogApp, meta: AppMeta = {}): AppInfo {
    const clientId = meta.clientId ?? null;
    const availability = availabilityOf(app, this.options.settings(), clientId);
    const access = app.kind === "mac" ? (this.registered.get(app.id)?.access?.() ?? null) : null;
    return {
      id: app.id,
      name: app.name,
      kind: app.kind,
      category: app.category,
      summary: app.summary,
      availability,
      state: "not_connected",
      host: hostOf(app.serverUrl),
      error: null,
      connectedAt: null,
      reason: availability === "available" ? null : (app.closed?.reason ?? null),
      ...(access ? { access } : {}),
      clientId,
      needsClient: app.signIn === "client_file" || meta.needsClient === true,
    };
  }

  private infoFrom(row: AppConnectionRecord): AppInfo {
    const catalog = catalogApp(row.appId, this.catalog);
    if (catalog) {
      return {
        ...this.catalogInfo(catalog, (row.meta ?? {}) as AppMeta),
        state: row.state,
        error: row.error,
        connectedAt: row.connectedAt,
      };
    }
    return {
      id: row.appId,
      name: row.name,
      kind: "custom",
      category: "custom",
      summary: CUSTOM_SUMMARY,
      availability: "available",
      state: row.state,
      host: row.host,
      error: row.error,
      connectedAt: row.connectedAt,
      reason: null,
      clientId: (row.meta as AppMeta | null)?.clientId ?? null,
      needsClient: (row.meta as AppMeta | null)?.needsClient === true,
    };
  }

  private now(): string {
    return new Date(this.options.clock.now()).toISOString();
  }
}

/**
 * Checks a server address without the network (master plan 7.7 and section 17): HTTPS, or
 * plain HTTP for a custom server on 127.0.0.1, localhost, or ::1. An address that carries a
 * credential, in the user name, the password, or the query string, is refused. The checks
 * after DNS resolution run before every request (upstream/address.ts).
 */
export function checkServerUrl(
  raw: string,
  use: AddressUse = "custom",
  options: AddressOptions = {},
): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppGatewayError("invalid", "That is not a web address.");
  }
  checkUrlShape(url, use, options);
  return raw.trim();
}

function gatewayTool(appId: string, tool: AppToolDescriptor, level: AppToolLevel): GatewayTool {
  return {
    appId,
    name: tool.name,
    title: tool.title,
    description: tool.description,
    effect: tool.effect,
    level,
    inputSchema: tool.inputSchema,
    alwaysAsk: tool.alwaysAsk ?? false,
  };
}

/** A plain reason for a sign-in that could not start. Never the server's own words. */
function signInFailure(name: string, error: unknown): string {
  // KivoBot's own refusal, such as an address it does not connect to, says why.
  const own = gatewayErrorIn(error);
  if (own?.code === "invalid") return own.message;
  if (error instanceof SignInRefused) {
    return error.reason === "no_pkce"
      ? `${name}'s sign-in does not offer the protection KivoBot needs (PKCE with S256).`
      : `${name}'s sign-in page did not look right, so KivoBot stopped.`;
  }
  const kind = classifyFailure(error);
  if (kind === "network" || kind === "timeout") return `${name} cannot be reached right now.`;
  return `KivoBot could not start the sign-in for ${name}.`;
}

/** The sign-in server offers no way for KivoBot to register: no client file, no registration. */
function cannotRegister(error: unknown): boolean {
  for (let e: unknown = error, i = 0; e && i < 5; e = (e as { cause?: unknown }).cause, i++) {
    if (e instanceof Error && /does not support dynamic client registration/i.test(e.message)) {
      return true;
    }
  }
  return false;
}

/** Why a sign-in needs a client file or a client id, with what KivoBot found at the file. */
function needsClientMessage(name: string, file: ClientFileInfo): string {
  const base = `${name}'s sign-in accepts only apps it knows. Paste a client id you registered with ${name}, or set up KivoBot's client file.`;
  if (file.status === "local") {
    return `${base} Your client file address is on this Mac or your network, so ${name} cannot read it.`;
  }
  if (file.status === "unreachable" || file.status === "mismatch") {
    return `${base} The client file address did not check out: ${file.message}`;
  }
  return base;
}
