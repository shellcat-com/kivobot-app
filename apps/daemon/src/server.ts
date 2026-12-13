import { mkdirSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { join } from "node:path";
import { CLIENT_FILE_PATH, catalogApp, clientDocumentText } from "@kivobot/app-gateway";
import { resolveLogo } from "@kivobot/app-gateway/catalog";
import { macProviders } from "@kivobot/app-mac";
import type { EventKitOptions } from "@kivobot/app-mac/eventkit";
import type { CatalogEntry, ConnectionService } from "@kivobot/connections";
import type { ProviderSecrets } from "@kivobot/connections/secrets";
import { Runtime } from "@kivobot/core";
import { attentionOf } from "@kivobot/core/attention";
import { systemClock } from "@kivobot/core/clock";
import { groupsOf } from "@kivobot/core/groups";
import { handoffOf } from "@kivobot/core/handoff";
import type { Logger } from "@kivobot/core/ports";
import { fileMemorySource } from "@kivobot/core/prompt";
import { routinesOf } from "@kivobot/core/scheduler";
import { sharesOf } from "@kivobot/core/shares";
import { attachSkills } from "@kivobot/core/skills";
import { spendingOf } from "@kivobot/core/spending";
import { systemSupervisorPorts } from "@kivobot/core/supervisor";
import { workflowsOf } from "@kivobot/core/workflows";
import { bridgeCommand } from "@kivobot/engine-acp/bridge";
import { MOCK_DEFINITIONS, mockConnection } from "@kivobot/engine-kit/mock";
import { openStore, type Store } from "@kivobot/store";
import type { Server } from "bun";
import { Hono } from "hono";
import {
  AttachmentFiles,
  attachAttachments,
  type SnapshotPorts,
  Snapshotter,
  systemSnapshotPorts,
} from "./attachments";
import { fakeSnapshotPortsFromEnv } from "./attachments/fake-snapshot";
import { attachCheckpoints } from "./checkpoints";
import { type DaemonConfig, VERSION } from "./config";
import { acquireDataLock, type DataLock } from "./data-lock";
import { engineEnv } from "./engine-env";
import { createEngineRegistry } from "./engines";
import { createAppIconRoute } from "./http/app-icons";
import { mountAttachmentRoutes } from "./http/attachments";
import { LocalAuth } from "./http/auth";
import { LAUNCH_LINK_TTL_MS, launchRequestOk, writeDaemonInfo } from "./http/launch-link";
import { mountMacPrivacyRoute } from "./http/mac-privacy";
import { createMcpRoute, type McpRoute } from "./http/mcp";
import { mountPageRoutes } from "./http/pages";
import { mountSiteIconRoutes } from "./http/site-icons";
import { staticResponse } from "./http/static";
import { createLogger } from "./log";
import { daemonPagesOf, startPages } from "./pages";
import {
  mountPhoneManageRoutes,
  type PhoneOptions,
  type PhoneService,
  phoneOptionsFromEnv,
  startPhone,
} from "./phone";
import { devEngines, latestVersionReader, providerSecrets } from "./provider-launch";
import { buildHandlers, type RpcContext, RpcFailure } from "./rpc";
import {
  type AppGatewayOverrides,
  attachApps,
  createAppGateway,
  createRegistryClient,
  systemCatalog,
} from "./rpc/apps";
import { attachConnections, createConnectionService } from "./rpc/connections";
import { finishClears } from "./rpc/data";
import { startHelpers, stopHelpers } from "./rpc/helpers";
import { limitsFile } from "./rpc/usage";
import { type ScreenOverrides, startScreen } from "./screen";
import { startSearchIndexer } from "./search";
import { randomToken, TokenIssuer } from "./tokens";
import { createUpdates, type UpdateSpawner, updateLogResponse } from "./updates";
import { startWebSearch, type WebSearchOptions } from "./web-search";
import {
  handleFrame,
  hello,
  type Socket,
  type SocketData,
  SocketHub,
  sendEvent,
  sendLive,
} from "./ws/protocol";

export interface Daemon {
  port: number;
  origin: string;
  /** A new one-time launch address. The daemon makes one at start. */
  launchUrl(): string;
  /** The first launch address, made at start. */
  firstLaunchUrl: string;
  store: Store;
  runtime: Runtime;
  auth: LocalAuth;
  tokens: TokenIssuer;
  /** The /mcp route: KivoBot's tools for bots, and the team bus and memory behind them. */
  mcp: McpRoute;
  /** The pages origin, `http://localhost:<port>` (T50). main.ts prints it for the Mac app. */
  pagesOrigin: string;
  /** Phone access over the local network (T54). Off until the user turns it on. */
  phone: PhoneService;
  log: Logger;
  /**
   * Stops the server. Engine sessions are closed. Run state is left for the next start,
   * which marks active runs as interrupted.
   */
  stop(): Promise<void>;
}

export interface StartOptions {
  log?: Logger;
  /**
   * The engines the connections service looks for. Default: every engine of this build.
   * Tests pass [] so the daemon never probes the real engines on this Mac.
   */
  connectionCatalog?: readonly CatalogEntry[];
  /** Write warnings and errors to stderr as well. */
  echoLog?: boolean;
  /** The time for session expiry. Tests move it forward. */
  now?: () => number;
  /** For tests: the apps gateway's secret store and catalogue. */
  apps?: AppGatewayOverrides;
  /** For tests: screencapture and the Screen Recording check (T37). */
  snapshots?: SnapshotPorts;
  /** For tests: what `open` runs for Reveal in Finder (T37). */
  open?: (args: string[]) => Promise<number>;
  /** For tests: where provider variable values live (T40). Default: the Keychain. */
  providerSecrets?: ProviderSecrets;
  /** For tests: a fake browser and DNS for the browser per bot (T42). */
  screen?: ScreenOverrides;
  /** For tests: a fake EventKit helper for Calendar and Reminders (T44). */
  eventKit?: Partial<Pick<EventKitOptions, "source" | "runner" | "build">>;
  /** For tests: the phone listener's port, interfaces, and test mode (T54). */
  phone?: Partial<PhoneOptions>;
  /** For tests: what runs an update command (T51). Default: Bun.spawn, or the dev fake. */
  updateSpawner?: UpdateSpawner;
  /** For tests: a fake network and DNS for web_search and web_fetch (T52b). */
  webSearch?: Pick<WebSearchOptions, "searchFetch" | "pageFetch" | "lookup">;
}

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
};

/** The meta key that keeps the pages port, so the next start can take the same one. */
const PAGES_PORT_KEY = "pages_port";

/**
 * The policy of the web app's own document (T50, ADR 0023): only `frame-src`, nothing else.
 * A frame in the app may hold the app's origin or the pages origin, now and after any
 * navigation. So a bot's HTML page that sends its own frame to another address, to carry data
 * out in that address, is stopped by the browser before a request leaves. The app has one
 * frame, the page frame, and needs no `blob:` or `data:` frame.
 */
export function appFramePolicy(pagesOrigin: string): string {
  return `frame-src 'self' ${pagesOrigin}`;
}

/**
 * Starts kivobotd. Throws `DataFolderInUseError` when another live daemon holds the data
 * folder, and `SchemaTooNewError` when a newer build wrote its database.
 */
export async function startDaemon(
  config: DaemonConfig,
  options: StartOptions = {},
): Promise<Daemon> {
  mkdirSync(config.dataDir, { recursive: true });
  // Take the data folder before touching the database (master plan 4.5: one owner of the queue).
  const lock = acquireDataLock(config.dataDir);
  let store: Store | null = null;
  try {
    store = openStore({ dataDir: config.dataDir });
    return start(config, options, lock, store);
  } catch (error) {
    store?.close();
    lock.release();
    throw error;
  }
}

function start(config: DaemonConfig, options: StartOptions, lock: DataLock, store: Store): Daemon {
  const log = options.log ?? createLogger(config.dataDir, { echo: options.echoLog ?? false });
  if (store.migration.to !== store.migration.from) {
    log.info("store.migrated", {
      from: store.migration.from,
      to: store.migration.to,
      backup: store.migration.backup !== null,
    });
  }

  const tokens = new TokenIssuer();
  let mcpUrl = "";
  let origin = "";
  let mcp: McpRoute | null = null;
  // One registry for runs and for the connections service. A session start reads the
  // provider's launch arguments and variables from the connections service (T40).
  let launchSource: ConnectionService | null = null;
  const registry = createEngineRegistry({
    dev: config.dev,
    mockDelayScale: config.mockDelayScale,
    launch: (id) => launchSource?.launchFor(id) ?? { args: [], cwd: null, env: {} },
  });
  // Attachments and snapshots (T37), in <data>/attachments/.
  const attachmentFiles = new AttachmentFiles(config.dataDir);
  const runtime = new Runtime({
    store,
    clock: systemClock,
    adapters: registry,
    support: {
      issueToken: (botId, sessionId, scope) => tokens.issue(botId, sessionId, scope),
      // Revoking a token also closes the MCP sessions it opened (master plan 4.7).
      revokeToken: (token) => (mcp ? mcp.revoke(token) : tokens.revoke(token)),
      mcp: () => ({ url: mcpUrl, bridgeCommand: bridgeCommand() }),
      engineEnv: () => engineEnv(),
    },
    machine: {
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      memoryGb: Math.round(totalmem() / 1_073_741_824),
    },
    workspaceRoot: config.workspaceRoot,
    supervisor: systemSupervisorPorts(),
    memory: fileMemorySource(config.dataDir),
    limitsFile: limitsFile(config.dataDir),
    attachmentPath: (attachment) => attachmentFiles.fullPath(attachment),
    log,
  });
  attachAttachments(runtime, {
    files: attachmentFiles,
    snapshots: new Snapshotter(
      attachmentFiles,
      options.snapshots ??
        (config.dev ? fakeSnapshotPortsFromEnv(process.env) : null) ??
        systemSnapshotPorts(),
    ),
  });
  // Unsent uploads older than a day, and the folders of deleted bots, go at start. A bot's
  // folder goes when the bot is deleted.
  try {
    const swept = attachmentFiles.sweep((botId) => store.bots.get(botId) !== null);
    if (swept.uploads + swept.folders > 0) log.info("attachments.swept", swept);
  } catch (error) {
    log.warn("attachments.sweep_failed", { message: String(error) });
  }
  runtime.hub.subscribe({
    event: (_seq, event) => {
      if (event.type !== "bot.deleted") return;
      try {
        attachmentFiles.removeBot(event.botId);
      } catch (error) {
        log.warn("attachments.remove_bot_failed", { message: String(error) });
      }
    },
    live: () => {},
  });

  // Skills (T43): the library in <data>/skills/, the starter skills, and the Skills section of
  // each bot's instructions. Before any session opens.
  const skills = attachSkills(runtime, join(config.dataDir, "skills"));
  // Pages the bot can share (T50): the file store, and the pages origin on its own port.
  const lastPagesPort = Number(store.meta.get(PAGES_PORT_KEY) ?? "");
  const pages = startPages({
    runtime,
    dataDir: config.dataDir,
    log,
    ...(options.open ? { open: options.open } : {}),
    ...(Number.isInteger(lastPagesPort) && lastPagesPort > 0
      ? { preferredPort: lastPagesPort }
      : {}),
    // A test daemon (mock engines only) says what it would open instead of opening it.
    dryOpen: config.dev && config.noRealEngines,
  });
  store.meta.set(PAGES_PORT_KEY, String(pages.origin.port));
  const framePolicy = appFramePolicy(pages.origin.origin);

  // Older chat rows go into the search index in the background (T38).
  const searchIndexer = startSearchIndexer(store, log);

  if (config.dev) seedMockConnections(runtime, store);
  const route = createMcpRoute(runtime, tokens, {
    dataDir: config.dataDir,
    origin: () => origin || null,
  });
  mcp = route;
  const latestVersion = latestVersionReader(config);
  const connections = createConnectionService({
    runtime,
    store,
    registry,
    log,
    ...(connectionCatalog(config, options) ?? {}),
    ...(options.connectionCatalog ? {} : (devEngines(config) ?? {})),
    secrets: options.providerSecrets ?? providerSecrets(config),
    ...(latestVersion ? { latestVersion } : {}),
  });
  launchSource = connections;
  attachConnections(runtime, connections);
  // Updates for the agent programs (T51): only on the user's click. Its gate goes on now.
  const updates = createUpdates({
    runtime,
    config,
    connections,
    latestVersion,
    // The PATH the connections service finds programs on.
    path: options.connectionCatalog ? undefined : devEngines(config)?.path,
    version: VERSION,
    ...(options.updateSpawner ? { spawner: options.updateSpawner } : {}),
  });
  // Helpers (master plan 4.20). Before start, so the restart line is ready for the first turn.
  startHelpers(runtime);
  // The apps gateway (master plan 4.17). It makes no network call until an app is used.
  const apps = createAppGateway({
    runtime,
    store,
    log,
    dataDir: config.dataDir,
    // Dev only: the browser tests' fake registry lists servers on this Mac (T45).
    ...(config.registryUrl ? { registryLocalOk: true } : {}),
    ...options.apps,
  });
  // The MCP registry (T45). Searched only when the user asks.
  const appRegistry = options.apps?.registry ?? createRegistryClient(config.registryUrl ?? null);
  attachApps(runtime, apps, appRegistry);
  // This Mac apps (T21). Nothing runs until the user presses Connect or a bot calls a tool.
  // A test's own catalogue may leave them out.
  // Calendar and Reminders go through KivoBot's EventKit helper, built into <data>/bin on
  // first use, or AppleScript when it cannot be built (T44).
  const macApps = macProviders({
    eventKit: {
      dataDir: config.dataDir,
      onPath: (event) => log.info("apps.mac_path", event),
      ...options.eventKit,
    },
  });
  // Off a Mac the catalogue has no This Mac apps, so none is registered (T55).
  const catalog = options.apps?.catalog ?? systemCatalog();
  for (const provider of macApps) {
    if (catalogApp(provider.id, catalog)?.kind === "mac") {
      apps.registerProvider(provider);
    }
  }

  // A browser per bot (T42). Nothing starts until a bot opens a page.
  const screen = startScreen(runtime, { dataDir: config.dataDir, log, ...options.screen });
  // Web search and page reading for every bot (T52b). No network call until a bot searches.
  startWebSearch(runtime, { config, meta: store.meta, log, ...options.webSearch });

  const handlers = buildHandlers();
  const sockets = new SocketHub();
  runtime.hub.subscribe({
    event: (seq, event) => sockets.event(seq, event),
    live: (event) => sockets.live(event),
  });

  let auth: LocalAuth | null = null;
  const launchUrl = (ttlMs?: number) => `${origin}/#k=${auth?.issueLaunchKey(ttlMs)}`;
  const app = new Hono();
  app.use("*", async (c, next) => {
    // KivoBot's public client file (T45) is also answered for the host of its address in
    // Settings: an app's sign-in server reads it through the public address that leads to
    // this Mac. Every other host name is refused, as for every other route.
    const publicFile =
      c.req.method === "GET" &&
      c.req.path === CLIENT_FILE_PATH &&
      isClientFileHost(c.req.header("host"), runtime.settings().oauthClientFileUrl);
    if (!publicFile && !auth?.hostOk(c.req.raw)) return c.text("Forbidden", 403);
    await next();
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) c.header(key, value);
    // On every answer that has no policy of its own, so the app's document always has it,
    // and the dev server can copy it from /healthz (apps/web/vite.config.ts).
    if (!c.res.headers.has("content-security-policy")) {
      c.header("content-security-policy", framePolicy);
    }
  });
  app.get("/healthz", (c) => c.json({ ok: true, version: VERSION }));
  app.post("/auth/exchange", async (c) => {
    if (!auth?.originOk(c.req.raw)) return c.json({ ok: false }, 403);
    const body = (await c.req.json().catch(() => null)) as { key?: unknown } | null;
    const session = typeof body?.key === "string" ? auth.exchange(body.key) : null;
    if (session === null) {
      log.warn("auth.exchange_refused");
      return c.json({ ok: false }, 401);
    }
    c.header("set-cookie", auth.sessionCookie(session));
    log.info("auth.exchanged");
    return c.json({ ok: true });
  });
  // A fresh launch link for the Mac app when it finds this daemon already running (T36).
  // See http/launch-link.ts.
  let stopped = false;
  const launchSecret = randomToken();
  app.post("/auth/launch-link", (c) => {
    if (!launchRequestOk(c.req.raw, launchSecret)) {
      log.warn("auth.launch_link_refused");
      return c.json({ ok: false }, 403);
    }
    // A daemon that is stopping hands out no link: the app would show a page about to go.
    // The asking process waits for it to end and starts in its place (main.ts, T46).
    if (stopped) {
      log.info("auth.launch_link_stopping");
      return c.json({ ok: false }, 503);
    }
    log.info("auth.launch_link");
    return c.json({ ok: true, url: launchUrl(LAUNCH_LINK_TTL_MS) });
  });
  // App logos (T29). Signed-in pages only, so another site cannot make the daemon fetch.
  const icons = createAppIconRoute({
    dataDir: config.dataDir,
    log,
    logoFor: (appId) => {
      // A server in a registry search (T45), while this daemon runs.
      if (appId.startsWith("reg-")) return appRegistry.logoFor(appId);
      try {
        return resolveLogo(apps.get(appId), undefined, apps.logoHint(appId));
      } catch {
        return null;
      }
    },
  });
  app.get("/app-icons/:appId", async (c) => {
    if (!auth?.sessionOk(c.req.raw)) return c.text("Unauthorized", 401);
    return icons.handle(c.req.param("appId"));
  });
  // KivoBot's public client file (T45), for a Mac reachable at a public HTTPS address. See
  // packages/app-gateway/src/oauth/client-file.ts. Without an address set, there is none.
  app.get(CLIENT_FILE_PATH, (c) => {
    const url = runtime.settings().oauthClientFileUrl;
    if (!url) return c.text("Not found", 404);
    return new Response(clientDocumentText(url), {
      headers: {
        "content-type": "application/json",
        "cache-control": "public, max-age=3600",
      },
    });
  });
  // Attachments (T37). See http/attachments.ts.
  mountAttachmentRoutes(app, {
    files: attachmentFiles,
    auth: () => auth,
    botExists: (botId) => store.bots.get(botId) !== null,
    log,
    ...(options.open ? { open: options.open } : {}),
  });
  // The System Settings page for Calendar's or Reminders' privacy switch (T44).
  mountMacPrivacyRoute(app, {
    auth: () => auth,
    ...(options.open ? { open: options.open } : {}),
  });
  // Pages (T50). See http/pages.ts.
  mountPageRoutes(app, { pages: () => daemonPagesOf(runtime), auth: () => auth, launchSecret });
  mountSiteIconRoutes(app, { dataDir: config.dataDir, auth: () => auth, log });
  // The full output of a program's last update, for "Show all output" (T51).
  app.get("/updates/log/:rowId", (c) => {
    if (!auth?.sessionOk(c.req.raw)) return c.text("Unauthorized", 401);
    const path = updates.logPath(c.req.param("rowId"));
    if (!path) return c.text("Not found", 404);
    return updateLogResponse(path);
  });
  // Settings → Phone (T54): on this listener only. See phone/manage.ts.
  let phone: PhoneService | null = null;
  mountPhoneManageRoutes(app, { auth: () => auth, phone: () => phone });
  // KivoBot's MCP server for bots (master plan 4.7). See http/mcp.ts.
  app.all("/mcp", (c) => route.handle(c.req.raw));
  app.get(
    "*",
    (c) => staticResponse(config.webDir, new URL(c.req.url).pathname) ?? c.text("Not found", 404),
  );

  let nextSocketId = 1;
  // One abort signal per connection: a snapshot waiting on the user stops when its page closes.
  const closed = new Map<number, AbortController>();
  // The socket handlers, shared by the phone listener (T54), which passes a phone's handlers.
  const shared = {
    open(ws: Socket) {
      closed.set(ws.data.id, new AbortController());
      sockets.add(ws);
      hello(ws, runtime.hub.lastSeq());
    },
    message(ws: Socket, text: string, methods: typeof handlers, lines: Logger = log) {
      const ctx: RpcContext = {
        runtime,
        store,
        config,
        tokens,
        ...(closed.has(ws.data.id) ? { signal: closed.get(ws.data.id)?.signal } : {}),
        subscribe(sinceSeq) {
          const replay = runtime.hub.replay(sinceSeq);
          if (replay === "resync") {
            throw new RpcFailure(
              "resync_required",
              "Too much changed while you were away. Reloading.",
            );
          }
          // Through the socket's filter: a phone's replay is cut down as its live events are.
          for (const stored of replay) sendEvent(ws, stored.seq, stored.event);
          ws.data.subscribed = true;
          for (const live of runtime.orchestrator.liveStates()) {
            sendLive(ws, { type: "bot.activity", ...live });
          }
          runtime.orchestrator.flushStreaming();
          return { replayed: replay.length, lastSeq: runtime.hub.lastSeq() };
        },
      };
      void handleFrame(ws, text, methods, ctx, lines);
    },
    close(ws: Socket) {
      closed.get(ws.data.id)?.abort();
      closed.delete(ws.data.id);
      sockets.remove(ws);
    },
  };
  const server = listen(config, {
    fetch(req, srv) {
      const url = new URL(req.url);
      // A held tool call waits up to 4 minutes. Bun's idle timeout would cut it at about
      // 10 seconds (research/spike-results.md, Q4).
      if (url.pathname === "/mcp") srv.timeout(req, 0);
      if (url.pathname === "/ws") {
        if (!auth?.hostOk(req) || !auth.originOk(req)) {
          log.warn("ws.refused", { reason: "host_or_origin" });
          return new Response("Forbidden", { status: 403 });
        }
        if (!auth.sessionOk(req)) {
          log.warn("ws.refused", { reason: "cookie" });
          return new Response("Unauthorized", { status: 401 });
        }
        const data: SocketData = { id: nextSocketId++, subscribed: false };
        if (srv.upgrade(req, { data })) return undefined;
        return new Response("Upgrade failed", { status: 400 });
      }
      return app.fetch(req);
    },
    websocket: {
      maxPayloadLength: 1024 * 1024,
      idleTimeout: 960,
      sendPings: true,
      open: (ws) => shared.open(ws),
      message(ws, message) {
        const text = typeof message === "string" ? message : Buffer.from(message).toString("utf8");
        shared.message(ws, text, handlers);
      },
      close: (ws) => shared.close(ws),
    },
  });

  const port = server.port ?? config.port;
  auth = new LocalAuth(port, {
    devOrigins: config.devOrigins,
    sessions: store.meta,
    ...(options.now ? { now: options.now } : {}),
  });
  origin = `http://127.0.0.1:${port}`;
  mcpUrl = `${origin}/mcp`;
  pages.origin.setAncestors([origin, ...config.devOrigins]);
  // Phone access (T54). Opens its listener now only if the user turned it on before.
  const phoneService = startPhone(
    {
      dataDir: config.dataDir,
      webDir: config.webDir,
      meta: store.meta,
      log,
      handlers,
      sockets: shared,
      nextSocketId: () => nextSocketId++,
      mountRoutes(phoneApp, phoneAuth, phoneLog) {
        phoneApp.get("/app-icons/:appId", async (c) => {
          if (!phoneAuth.sessionOk(c.req.raw)) return c.text("Unauthorized", 401);
          return icons.handle(c.req.param("appId"));
        });
        mountAttachmentRoutes(phoneApp, {
          files: attachmentFiles,
          auth: () => phoneAuth,
          guard: phoneAuth.guard,
          botExists: (botId) => store.bots.get(botId) !== null,
          log: phoneLog,
        });
      },
    },
    { ...phoneOptionsFromEnv(process.env, config.dev), ...options.phone },
  );
  phone = phoneService;
  const info = writeDaemonInfo(config.dataDir, { pid: process.pid, port, secret: launchSecret });
  if (!info.written) log.warn("daemon.info_not_written", { message: info.error });
  // Before recovery: the paused-bot gate holds queued runs, and hand-off notes follow runs
  // (master plan 4.18 and 4.19).
  attentionOf(runtime);
  sharesOf(runtime);
  handoffOf(runtime);
  // Group chats (T41): their rows follow runs and cards, and a paused group's runs wait.
  groupsOf(runtime);
  // Undo and spending limits (T39): a checkpoint before each run, and the spending gate.
  const checkpoints = attachCheckpoints({ runtime, dataDir: config.dataDir });
  spendingOf(runtime);
  runtime.start();
  // Snoozes that ended while the daemon was off, grants that ran out, hand-off notes.
  attentionOf(runtime).start();
  sharesOf(runtime).start();
  handoffOf(runtime).start();
  groupsOf(runtime).start();
  spendingOf(runtime).start();
  // After recovery: starter memory files, and exchanges a restart cut off.
  route.bus.start();
  // Workflows (T43): before the scheduler starts, so a workflow's routine that fires at once
  // starts the workflow and not a plain run.
  workflowsOf(runtime).start();
  // Routines fire from here on (master plan 4.10).
  routinesOf(runtime).start();
  apps.start();
  // The daily check for program updates. It reads versions and never installs (T51).
  updates.start();
  // Detection at startup, then the background check (master plan 4.11).
  void connections.start().catch((error) => {
    log.error("connections.start_failed", { message: String(error) });
  });
  log.info("daemon.started", { port, dev: config.dev, cpus: cpus().length });

  return {
    port,
    origin,
    launchUrl,
    firstLaunchUrl: launchUrl(),
    store,
    runtime,
    auth,
    tokens,
    mcp: route,
    pagesOrigin: pages.origin.origin,
    phone: phoneService,
    log,
    async stop() {
      if (stopped) return;
      stopped = true;
      await phoneService.stop();
      sockets.closeAll();
      await screen.stop();
      await route.close();
      server.stop(true);
      await updates.stop();
      await connections.stop();
      await apps.stop();
      routinesOf(runtime).stop();
      workflowsOf(runtime).stop();
      skills.stop();
      pages.stop();
      stopHelpers(runtime);
      handoffOf(runtime).stop();
      groupsOf(runtime).stop();
      sharesOf(runtime).stop();
      attentionOf(runtime).stop();
      spendingOf(runtime).stop();
      checkpoints.stop();
      // A chat cleared in the last 10 seconds is deleted now, not brought back by a restart.
      finishClears(runtime);
      searchIndexer.stop();
      await runtime.stop();
      // A count or an undo that is still writing files finishes first.
      await checkpoints.idle();
      store.close();
      info.remove();
      lock.release();
      log.info("daemon.stopped");
    },
  };
}

/** Binds to 127.0.0.1 on the configured port, or the next free one (master plan 7.1). */
function listen(
  config: DaemonConfig,
  handlers: Pick<Parameters<typeof Bun.serve<SocketData, never>>[0], "fetch" | "websocket">,
): Server<SocketData> {
  const attempts = config.port === 0 ? 1 : config.portAttempts;
  let lastError: unknown = null;
  for (let i = 0; i < attempts; i++) {
    try {
      return Bun.serve<SocketData, never>({
        hostname: "127.0.0.1",
        port: config.port === 0 ? 0 : config.port + i,
        idleTimeout: 255,
        ...handlers,
      } as Parameters<typeof Bun.serve<SocketData, never>>[0]);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`No free port from ${config.port}: ${String(lastError)}`);
}

/**
 * The engines the connections service looks for: `StartOptions.connectionCatalog`, or none
 * when a dev daemon runs with KIVOBOT_ENGINES=none (tests that start `main.ts`). null means
 * every engine of this build.
 */
function connectionCatalog(
  config: DaemonConfig,
  options: StartOptions,
): { catalog: readonly CatalogEntry[] } | null {
  if (options.connectionCatalog) return { catalog: options.connectionCatalog };
  if (config.noRealEngines) return { catalog: [] };
  return null;
}

/** In dev mode the three mock connections exist (master plan 6.4). */
function seedMockConnections(runtime: Runtime, store: Store): void {
  const now = new Date().toISOString();
  runtime.hub.commit((emit) => {
    for (const def of MOCK_DEFINITIONS) {
      const next = mockConnection(def, now);
      const current = store.connections.get(def.id);
      if (current && current.state === next.state && current.label === next.label) continue;
      store.connections.upsert(next);
      emit({ type: "connection.updated", connection: next });
    }
  });
}

/** True when `host` (the Host header) is the host of the client file address in Settings. */
export function isClientFileHost(host: string | undefined, fileUrl: string | null): boolean {
  if (!host || !fileUrl) return false;
  try {
    return new URL(fileUrl).host === host.trim().toLowerCase();
  } catch {
    return false;
  }
}
