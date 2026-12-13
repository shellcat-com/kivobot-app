// The connections service (master plan 4.11): finds the engines on this Mac, keeps one row per
// engine with its sign-in state, lists models, and runs the engine's own sign-in command.
// It reads no credential store and never signs an engine in or out (master plan 7.2).

import { homedir } from "node:os";
import {
  BillingKindSchema,
  type Connection,
  ConnectionSchema,
  type ConnectionState,
  type CustomAgent,
  EngineCapabilitiesSchema,
  type ModelInfo,
  PROVIDER_LAUNCH_LIMITS,
  type Settings,
} from "@kivobot/contracts";
import { CoreError, notFound } from "@kivobot/core/errors";
import type { EventHub } from "@kivobot/core/events";
import type { AdapterRegistry, Clock, CoreStore, Logger, TimerId } from "@kivobot/core/ports";
import type { EngineAdapter, ProbeResult } from "@kivobot/engine-kit";
import { BUILD_CATALOG, type CatalogEntry, catalogEntry } from "./catalog";
import { errorLine, type StartErrorCode, startErrorText } from "./errors";
import { checkLaunchArgs, envNameProblem, LaunchStore } from "./launch";
import { applyPref, cleanModels, mergePrefs, type ShortModelList, shortList } from "./models";
import { findBinary, resolvePath } from "./path";
import { holdsIdentity, plainLine, safeOrNull } from "./privacy";
import { inProcessProbe, type ProbeHandle, type ProbeRunner } from "./probe";
import type { ProviderSecrets } from "./secrets";
import { TerminalService } from "./terminal";
import { isTestedVersion } from "./tested-versions";
import { realBinaryPath, updateCommandFor, updateInfoFor, type VersionSource } from "./versions";

/** Each probe gets this long (master plan 4.11). */
export const PROBE_TIMEOUT_MS = 15_000;
/** A model list read gets this long. */
export const MODELS_TIMEOUT_MS = 30_000;
/** `connections.models` answers from memory for this long unless asked to refresh. */
export const MODEL_CACHE_MS = 5 * 60 * 1000;
/** Where removed rows are remembered, so detection does not bring them back. */
export const REMOVED_KEY = "connections.removed";
/** How long a registry's newest version is kept before it is read again (T40). */
export const LATEST_CACHE_MS = 12 * 60 * 60 * 1000;
/** How many custom agents Providers may hold (T40). */
export const CUSTOM_AGENTS_MAX = 8;

const PROBE_STATES = new Set(["connected", "needs_sign_in", "not_installed", "error"]);

export interface ConnectionServiceDeps {
  registry: AdapterRegistry;
  store: Pick<CoreStore, "connections" | "meta">;
  hub: Pick<EventHub, "commit" | "live" | "subscribe">;
  clock: Clock;
  log: Logger;
  settings(): Pick<Settings, "providerCheckSeconds">;
  /** The environment for engine processes, with API-key variables already removed. */
  env(): Record<string, string>;
  /** The user's real PATH. Default: `resolvePath()`. */
  path?(): Promise<string>;
  /** The engines this build looks for. Default: `BUILD_CATALOG`. */
  catalog?: readonly CatalogEntry[];
  terminals?: TerminalService;
  /**
   * How a probe runs. Default: in this process. The daemon passes `subprocessProbe`, so a
   * probe that times out can be ended with every process it started.
   */
  probe?: ProbeRunner;
  probeTimeoutMs?: number;
  modelsTimeoutMs?: number;
  modelCacheMs?: number;
  /** The folder the sign-in terminal starts in. Default: the home folder. */
  home?: string;
  /**
   * T40: where variable values live. Default: none, and `setEnv` is refused. The daemon passes
   * the Keychain, or values in memory for a dev daemon.
   */
  secrets?: ProviderSecrets;
  /**
   * T40: reads the newest version of a program from its registry. Default: none, so tests and
   * dev daemons make no network request.
   */
  latestVersion?: (source: VersionSource) => Promise<string | null>;
}

export interface ConnectionPatch {
  enabled?: boolean;
  displayName?: string | null;
  binaryPathOverride?: string | null;
  /** T40. ACP agents only. */
  launchArgs?: string[];
  /** T40. Custom agents only. */
  workingFolder?: string | null;
}

class TimedOut extends Error {}

export class ConnectionService {
  readonly terminals: TerminalService;
  private readonly catalog: readonly CatalogEntry[];
  private readonly probeTimeoutMs: number;
  private readonly modelsTimeoutMs: number;
  private readonly modelCacheMs: number;
  private readonly models = new Map<string, { list: ModelInfo[]; at: number }>();
  private chain: Promise<unknown> = Promise.resolve();
  private queued: Promise<Connection[]> | null = null;
  private timer: TimerId | null = null;
  private unsubscribe: (() => void) | null = null;
  private stopped = false;
  private probing: ProbeHandle | null = null;
  private checkSeconds: number | null = null;
  private readonly launch: LaunchStore;
  /**
   * Variable values last read from the Keychain or just saved, per provider (T40 review). A
   * session start reads the Keychain again; a background check uses these, so it does not
   * ask the Keychain every few minutes. Kept in memory only, like a running session's.
   */
  private readonly knownValues = new Map<string, Record<string, string>>();
  private readonly latestReading = new Map<string, Promise<void>>();

  constructor(private readonly deps: ConnectionServiceDeps) {
    this.catalog = deps.catalog ?? BUILD_CATALOG;
    this.probeTimeoutMs = deps.probeTimeoutMs ?? PROBE_TIMEOUT_MS;
    this.modelsTimeoutMs = deps.modelsTimeoutMs ?? MODELS_TIMEOUT_MS;
    this.modelCacheMs = deps.modelCacheMs ?? MODEL_CACHE_MS;
    this.launch = new LaunchStore(deps.store.meta);
    this.terminals =
      deps.terminals ??
      new TerminalService({ clock: deps.clock, log: deps.log, emit: (e) => deps.hub.live(e) });
  }

  // ---- lifecycle ----

  /** Detection at startup, then the background check every `providerCheckSeconds`. */
  start(): Promise<Connection[]> {
    this.stopped = false;
    this.unsubscribe = this.deps.hub.subscribe({
      event: (_seq, event) => {
        if (event.type !== "settings.updated") return;
        if (event.settings.providerCheckSeconds !== this.checkSeconds) this.schedule();
      },
    });
    const first = this.refresh();
    void first.catch(() => {}).finally(() => this.schedule());
    return first;
  }

  /** Stops the background check, ends a probe in progress, and closes the sign-in terminal. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer !== null) this.deps.clock.clearTimeout(this.timer);
    this.timer = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    await Promise.all([this.probing?.cancel().catch(() => {}), this.terminals.closeAll()]);
  }

  private schedule(): void {
    if (this.timer !== null) this.deps.clock.clearTimeout(this.timer);
    this.timer = null;
    const seconds = this.deps.settings().providerCheckSeconds;
    this.checkSeconds = seconds;
    if (this.stopped || seconds <= 0) return;
    this.timer = this.deps.clock.setTimeout(() => {
      this.timer = null;
      if (this.terminals.isOpen()) {
        this.deps.log.info("connections.check_skipped", { reason: "sign_in_open" });
        this.schedule();
        return;
      }
      void this.refresh()
        .catch(() => {})
        .finally(() => this.schedule());
    }, seconds * 1000);
  }

  // ---- reads ----

  list(): Connection[] {
    return this.deps.store.connections.list().map((c) => this.decorate(c));
  }

  get(id: string): Connection {
    const connection = this.deps.store.connections.get(id);
    if (!connection) throw notFound("That provider");
    return this.decorate(connection);
  }

  /**
   * A stored row with what T40 keeps beside it: launch arguments, the working folder, the
   * newest version, and the update command. The store's own row has none of these.
   */
  decorate(connection: Connection): Connection {
    const launch = this.launch.get(connection.id);
    const latest = this.launch.latest(connection.id);
    const catalogId = this.updateId(connection);
    const installed = connection.binaryPath !== null && connection.state !== "not_installed";
    return {
      ...connection,
      latestVersion: installed ? (latest?.version ?? null) : null,
      updateCommand:
        installed && catalogId
          ? updateCommandFor(catalogId, realBinaryPath(connection.binaryPath as string))
          : null,
      ...(connection.kind === "acp" ? { launchArgs: launch.args } : {}),
      ...(connection.preset === "custom" ? { workingFolder: launch.workingFolder } : {}),
    };
  }

  /**
   * What the engine process gets on top of the usual environment and arguments (T40). For a
   * session start: the values are read from the Keychain now, once.
   */
  launchFor(connectionId: string): {
    args: string[];
    cwd: string | null;
    env: Record<string, string>;
  } {
    const env = this.envValues(connectionId);
    this.knownValues.set(connectionId, env);
    return { ...this.launchSettings(connectionId), env };
  }

  /** The same for a check: values from memory, read from the Keychain only the first time. */
  private checkLaunch(connectionId: string): {
    args: string[];
    cwd: string | null;
    env: Record<string, string>;
  } {
    let env = this.knownValues.get(connectionId);
    if (!env) {
      env = this.envValues(connectionId);
      this.knownValues.set(connectionId, env);
    }
    return { ...this.launchSettings(connectionId), env: { ...env } };
  }

  private launchSettings(connectionId: string): { args: string[]; cwd: string | null } {
    const connection = this.deps.store.connections.get(connectionId);
    const launch = this.launch.get(connectionId);
    return {
      args: connection?.kind === "acp" ? launch.args : [],
      cwd: connection?.preset === "custom" ? launch.workingFolder : null,
    };
  }

  /** `text` with every known variable value of this provider replaced (error lines). */
  private hideValues(connectionId: string, text: string | null): string | null {
    if (!text) return text;
    let out = text;
    for (const value of Object.values(this.knownValues.get(connectionId) ?? {})) {
      // A very short value would hide ordinary words; values that short are not secrets.
      if (value.length >= 4) out = out.split(value).join("[hidden]");
    }
    return out;
  }

  // ---- environment variables (T40) ----

  /** The names of a provider's saved variables. Never their values. */
  envNames(connectionId: string): string[] {
    this.get(connectionId);
    return this.launch.envNames(connectionId);
  }

  /**
   * Saves values in the Keychain and their names in KivoBot's store, and deletes `remove`.
   * Returns the names. The values are never logged and never returned.
   */
  setEnv(connectionId: string, set: Record<string, string>, remove: string[]): string[] {
    const connection = this.get(connectionId);
    const secrets = this.deps.secrets;
    if (!secrets) throw new CoreError("not_implemented", "Saving variables is not available.");
    const names = new Set(this.launch.envNames(connectionId));
    for (const name of Object.keys(set)) {
      const problem = envNameProblem(name, connection.kind, connection.preset);
      if (problem) throw new CoreError("invalid", problem);
    }
    if (new Set([...names, ...Object.keys(set)]).size > PROVIDER_LAUNCH_LIMITS.envVars) {
      throw new CoreError(
        "invalid",
        `A provider can have at most ${PROVIDER_LAUNCH_LIMITS.envVars} variables.`,
      );
    }
    const known = { ...(this.knownValues.get(connectionId) ?? {}) };
    // The names are written however far this gets, so a value saved before a later failure is
    // never left in the Keychain without its name (and so without a way to remove it).
    try {
      for (const name of remove) {
        try {
          secrets.remove(connectionId, name);
        } catch {
          throw new CoreError("internal", `Could not delete ${name} from the Keychain.`);
        }
        names.delete(name);
        delete known[name];
      }
      for (const [name, value] of Object.entries(set)) {
        try {
          secrets.set(connectionId, name, value);
        } catch (error) {
          const reason = error instanceof Error ? error.message : "";
          throw new CoreError(
            "invalid",
            `Could not save ${name} in the Keychain. ${reason}`.trim(),
          );
        }
        names.add(name);
        known[name] = value;
      }
    } finally {
      this.launch.setEnvNames(connectionId, [...names].sort());
      this.knownValues.set(connectionId, known);
    }
    const list = [...names].sort();
    this.deps.log.info("connections.env_saved", {
      connectionId,
      count: list.length,
      changed: Object.keys(set).length,
      removed: remove.length,
    });
    // A new key may sign the provider in, or out: check it again in the background.
    if (connection.enabled) void this.check(connectionId).catch(() => {});
    return list;
  }

  /** The values, read from the Keychain now. Only for starting that provider. */
  private envValues(connectionId: string): Record<string, string> {
    const secrets = this.deps.secrets;
    const names = this.launch.envNames(connectionId);
    if (!secrets || names.length === 0) return {};
    const connection = this.deps.store.connections.get(connectionId);
    const env: Record<string, string> = {};
    for (const name of names) {
      // A name saved before a rule refused it is skipped, not passed on.
      if (connection && envNameProblem(name, connection.kind, connection.preset)) {
        this.deps.log.warn("connections.env_refused", { connectionId, name });
        continue;
      }
      let value: string | null = null;
      try {
        value = secrets.get(connectionId, name);
      } catch {
        value = null;
      }
      if (value === null) {
        this.deps.log.warn("connections.env_missing", { connectionId, name });
        continue;
      }
      env[name] = value;
    }
    return env;
  }

  /** The catalog id whose update info applies: the preset for an ACP agent, else the kind. */
  private updateId(connection: Connection): string | null {
    const id = connection.preset ?? connection.kind;
    return updateInfoFor(id) ? id : null;
  }

  /** Reads the newest version when the cached one is older than 12 hours. Never throws. */
  private async readLatest(connection: Connection): Promise<void> {
    const read = this.deps.latestVersion;
    const id = this.updateId(connection);
    const source = id ? updateInfoFor(id)?.source : null;
    if (!read || !source) return;
    const cached = this.launch.latest(connection.id);
    if (cached && this.deps.clock.now() - cached.at < LATEST_CACHE_MS) return;
    const running = this.latestReading.get(connection.id);
    if (running) return running;
    const job = (async () => {
      const version = await read(source).catch(() => null);
      // A failed read keeps the last known version, and tries again at the next check.
      if (version === null) return;
      this.launch.setLatest(connection.id, { version, at: this.deps.clock.now() });
    })().finally(() => this.latestReading.delete(connection.id));
    this.latestReading.set(connection.id, job);
    return job;
  }

  // ---- detection ----

  /**
   * Checks every engine of this build and every stored row with an adapter, one at a time.
   * A switched-off row is skipped. A call while a pass waits to start joins that pass. A call
   * while one runs queues a new pass, so a change made meanwhile is seen.
   */
  refresh(): Promise<Connection[]> {
    if (this.queued) return this.queued;
    const pass = this.serial(async () => {
      if (this.queued === pass) this.queued = null;
      const path = await this.path();
      for (const target of this.targets()) {
        if (this.stopped) break;
        // A row switched off or removed since the pass began is left alone.
        const stored = this.deps.store.connections.get(target.id);
        if (stored && !stored.enabled) continue;
        if (!stored && target.state !== "checking") continue;
        await this.checkRow(stored ?? target, path);
      }
      return this.list();
    });
    this.queued = pass;
    return pass;
  }

  /** Checks one connection now, after any check already running. A switched-off row is refused. */
  async check(id: string): Promise<Connection> {
    this.enabledRow(id);
    return this.serial(async () => {
      const connection = this.enabledRow(id);
      return this.checkRow(connection, await this.path());
    });
  }

  /** The row, or `not_found`. A switched-off row is refused with `invalid`. */
  private enabledRow(id: string): Connection {
    const connection = this.get(id);
    if (!connection.enabled) {
      throw new CoreError("invalid", `${connection.label} is switched off in Providers.`);
    }
    return connection;
  }

  /** The rows detection checks: the build's engines that were not removed, then other rows. */
  private targets(): Connection[] {
    const removed = this.removed();
    const stored = new Map(this.list().map((c) => [c.id, c]));
    const out: Connection[] = [];
    for (const entry of this.catalog) {
      const row = stored.get(entry.id);
      stored.delete(entry.id);
      if (row) out.push(row);
      else if (!removed.has(entry.id)) out.push(this.placeholder(entry));
    }
    for (const row of stored.values()) out.push(row);
    return out.filter((c) => c.enabled);
  }

  /** Probes one row, reads its models, stores it, and emits `connection.updated`. */
  private async checkRow(connection: Connection, path: string): Promise<Connection> {
    const adapter = this.deps.registry.adapterFor(connection);
    const entry = catalogEntry(connection.id, this.catalog);
    if (!adapter) {
      if (!entry) return connection;
      return this.save({
        ...connection,
        state: "error",
        error: `KivoBot cannot drive ${connection.label} in this build.`,
        lastCheckedAt: this.iso(),
      });
    }
    if (!this.deps.store.connections.get(connection.id)) this.save(connection);

    const started = this.deps.clock.now();
    let result: ProbeResult | null = null;
    let failure: unknown = null;
    const launch = this.checkLaunch(connection.id);
    const handle = (this.deps.probe ?? inProcessProbe)(adapter, connection, {
      preset: connection.preset,
      path,
      binaryPathOverride: connection.binaryPathOverride,
      env: { ...this.deps.env(), PATH: path, ...launch.env },
      timeoutMs: this.probeTimeoutMs,
      ...(launch.args.length > 0 ? { launchArgs: launch.args } : {}),
      ...(launch.cwd ? { launchCwd: launch.cwd } : {}),
    });
    handle.result.catch(() => {});
    this.probing = handle;
    try {
      result = await this.withTimeout(handle.result, this.probeTimeoutMs);
    } catch (error) {
      failure = error;
      // End the probe and its processes before the next probe starts.
      if (error instanceof TimedOut) await handle.cancel().catch(() => {});
    } finally {
      if (this.probing === handle) this.probing = null;
    }
    if (this.stopped) return connection;
    let next = this.fromProbe(connection, result, failure);
    if (next.state === "connected" || next.state === "untested_version") {
      await this.loadModels(adapter, next).catch(() => {});
    }
    if (next.state !== "not_installed" && next.state !== "checking") {
      await this.readLatest(next);
    }
    // The user may have removed or changed the row while it was being checked.
    const current = this.deps.store.connections.get(connection.id);
    if (!current) return next;
    next = {
      ...next,
      enabled: current.enabled,
      displayName: current.displayName,
      binaryPathOverride: current.binaryPathOverride,
    };
    this.deps.log.info("connections.checked", {
      connectionId: next.id,
      state: next.state,
      ms: this.deps.clock.now() - started,
      timedOut: failure instanceof TimedOut,
    });
    return this.save(next);
  }

  /** The row a probe result makes. Only known fields are kept, and none may name a person. */
  private fromProbe(
    connection: Connection,
    result: ProbeResult | null,
    failure: unknown,
  ): Connection {
    const base: Connection = { ...connection, lastCheckedAt: this.iso() };
    if (!result) {
      const error =
        failure instanceof TimedOut
          ? `${connection.label} did not answer in ${Math.round(this.probeTimeoutMs / 1000)} seconds.`
          : errorLine(failure, connection.label);
      return { ...base, state: "error", error };
    }
    // A custom agent keeps the name the user gave it (T40).
    const custom = connection.preset === "custom";
    const label = custom ? connection.label : (safeOrNull(result.label) ?? connection.label);
    const version = safeOrNull(result.version);
    const binaryPath = safeOrNull(result.binaryPath);
    const capabilities = EngineCapabilitiesSchema.safeParse(result.capabilities);
    let state: ConnectionState = PROBE_STATES.has(result.state)
      ? (result.state as ConnectionState)
      : "error";
    let error: string | null = null;
    // A custom agent has no version to test against. Providers marks it untested anyway.
    if (
      state === "connected" &&
      !custom &&
      !isTestedVersion(connection.preset ?? connection.kind, version)
    ) {
      state = "untested_version";
    }
    if (state === "not_installed" && connection.binaryPathOverride) {
      state = "error";
      error = "KivoBot cannot run the program at the binary path you set.";
    }
    if (state === "error" && error === null) {
      error = plainLine(result.error ?? "") || `${label} reported an error.`;
    }
    const installed = state !== "not_installed";
    return {
      ...base,
      label,
      binaryPath: installed ? binaryPath : null,
      version: installed ? version : null,
      state,
      signInMethod: safeOrNull(result.signInMethod),
      planLabel: safeOrNull(result.planLabel),
      billing: BillingKindSchema.catch("unknown").parse(result.billing),
      capabilities: capabilities.success ? capabilities.data : connection.capabilities,
      error,
    };
  }

  /**
   * Records why a session could not start, in plain words. `needs_sign_in` turns the row to
   * that state. `foreign_mcp` and `protocol_version` do not go away by retrying, so the row
   * becomes `error`. The other codes keep the state and only note the line. The next check
   * clears it. For the orchestrator to call when it is wired in.
   */
  noteStartError(connectionId: string, code: StartErrorCode): Connection | null {
    const current = this.deps.store.connections.get(connectionId);
    if (!current) return null;
    if (code === "needs_sign_in") {
      return this.save({ ...current, state: "needs_sign_in", error: null });
    }
    const error = startErrorText(code, current.label);
    if (code === "foreign_mcp" || code === "protocol_version") {
      return this.save({ ...current, state: "error", error });
    }
    return this.save({ ...current, error });
  }

  // ---- models ----

  /** The model list with favourites and hidden flags, from a 5-minute cache unless `refresh`. */
  async listModels(connectionId: string, options: { refresh?: boolean } = {}) {
    const connection = this.enabledRow(connectionId);
    const raw = await this.rawModels(connection, options.refresh ?? false);
    return mergePrefs(raw, this.deps.store.connections.getModelPrefs(connectionId));
  }

  /** For helpers (T25): favourites and the default, at most eight, or a search of the full list. */
  async shortModelList(connectionId: string, search?: string): Promise<ShortModelList> {
    return shortList(await this.listModels(connectionId), search);
  }

  async setModelPrefs(
    connectionId: string,
    modelId: string,
    change: { favorite?: boolean; hidden?: boolean },
  ): Promise<ModelInfo[]> {
    const connection = this.enabledRow(connectionId);
    const raw = await this.rawModels(connection, false).catch(() => [] as ModelInfo[]);
    // Only a model the engine listed, after cleaning, becomes a key in the stored prefs.
    const engine = raw.find((m) => m.id === modelId);
    if (!engine) {
      throw new CoreError("invalid", `${connection.label} does not list that model.`);
    }
    const prefs = applyPref(
      this.deps.store.connections.getModelPrefs(connectionId),
      modelId,
      change,
      engine,
    );
    this.deps.store.connections.setModelPrefs(connectionId, prefs);
    return mergePrefs(raw, prefs);
  }

  private async rawModels(connection: Connection, refresh: boolean): Promise<ModelInfo[]> {
    const cached = this.models.get(connection.id);
    if (!refresh && cached && this.deps.clock.now() - cached.at < this.modelCacheMs) {
      return cached.list;
    }
    if (connection.state !== "connected" && connection.state !== "untested_version") return [];
    const adapter = this.deps.registry.adapterFor(connection);
    if (!adapter) return [];
    try {
      return await this.loadModels(adapter, connection);
    } catch {
      if (cached) return cached.list;
      throw new CoreError(
        "engine_unavailable",
        `Could not read the model list from ${connection.label}.`,
      );
    }
  }

  private async loadModels(adapter: EngineAdapter, connection: Connection): Promise<ModelInfo[]> {
    try {
      const list = cleanModels(
        await this.withTimeout(adapter.listModels(connection), this.modelsTimeoutMs),
      );
      this.models.set(connection.id, { list, at: this.deps.clock.now() });
      return list;
    } catch (error) {
      this.deps.log.warn("connections.models_failed", {
        connectionId: connection.id,
        timedOut: error instanceof TimedOut,
      });
      throw error;
    }
  }

  // ---- changes ----

  async update(id: string, patch: ConnectionPatch): Promise<Connection> {
    const current = this.get(id);
    if (patch.displayName && holdsIdentity(patch.displayName)) {
      throw new CoreError(
        "invalid",
        "A display name cannot hold an email address, an account id, or a token.",
      );
    }
    let override = current.binaryPathOverride;
    if (patch.binaryPathOverride !== undefined) {
      if (patch.binaryPathOverride === null && current.preset === "custom") {
        throw new CoreError("invalid", "A custom agent needs the full path to its program.");
      }
      override = patch.binaryPathOverride === null ? null : this.absolute(patch.binaryPathOverride);
    }
    const launch = this.launch.get(id);
    let launchChanged = false;
    if (patch.launchArgs !== undefined) {
      if (current.kind !== "acp") {
        throw new CoreError(
          "invalid",
          `KivoBot cannot add launch arguments to ${current.label}. Use variables instead.`,
        );
      }
      const problem = checkLaunchArgs(current.preset, patch.launchArgs);
      if (problem) throw new CoreError("invalid", problem);
      launchChanged ||= patch.launchArgs.join("\u0000") !== launch.args.join("\u0000");
      launch.args = [...patch.launchArgs];
    }
    if (patch.workingFolder !== undefined) {
      if (current.preset !== "custom") {
        throw new CoreError("invalid", "Only a custom agent has a working folder.");
      }
      const folder =
        patch.workingFolder === null ? null : this.absolute(patch.workingFolder, "folder");
      launchChanged ||= folder !== launch.workingFolder;
      launch.workingFolder = folder;
    }
    if (launchChanged) this.launch.set(id, launch);
    const next: Connection = {
      ...current,
      enabled: patch.enabled ?? current.enabled,
      displayName: patch.displayName === undefined ? current.displayName : patch.displayName,
      binaryPathOverride: override,
    };
    this.save(next);
    this.deps.log.info("connections.updated", { connectionId: id, enabled: next.enabled });
    if (!next.enabled) {
      // A switched-off provider keeps no models in memory and no sign-in open.
      this.models.delete(id);
      if (this.terminals.openFor() === id) await this.terminals.closeAll();
      return this.decorate(next);
    }
    const pathChanged = override !== current.binaryPathOverride || launchChanged;
    const switchedOn = next.enabled && !current.enabled;
    if (pathChanged || switchedOn) {
      if (pathChanged) this.models.delete(id);
      return this.check(id);
    }
    return this.decorate(next);
  }

  /** Lists an engine of this build that is not listed, and checks it at once. */
  async add(preset: string, custom?: CustomAgent): Promise<Connection> {
    if (preset === "custom") return this.addCustom(custom);
    const entry = catalogEntry(preset, this.catalog);
    if (!entry) throw new CoreError("invalid", `This build has no provider called ${preset}.`);
    if (this.deps.store.connections.get(entry.id)) {
      throw new CoreError("conflict", `${entry.label} is already in Providers.`);
    }
    const removed = this.removed();
    removed.delete(entry.id);
    this.setRemoved(removed);
    this.save(this.placeholder(entry));
    this.deps.log.info("connections.added", { connectionId: entry.id });
    return this.check(entry.id);
  }

  /**
   * Adds an ACP agent the user describes (T40): its program, arguments, and working folder.
   * Ids are `custom`, `custom-2`, and on. It is checked at once, like any other.
   */
  private async addCustom(custom: CustomAgent | undefined): Promise<Connection> {
    if (!custom) throw new CoreError("invalid", "Say which program the custom agent runs.");
    if (holdsIdentity(custom.name)) {
      throw new CoreError(
        "invalid",
        "A name cannot hold an email address, an account id, or a token.",
      );
    }
    const command = this.absolute(custom.command);
    const folder =
      custom.workingFolder === null ? null : this.absolute(custom.workingFolder, "folder");
    const problem = checkLaunchArgs("custom", custom.args);
    if (problem) throw new CoreError("invalid", problem);
    const taken = new Set(this.deps.store.connections.list().map((c) => c.id));
    const customs = [...taken].filter((id) => id === "custom" || id.startsWith("custom-"));
    if (customs.length >= CUSTOM_AGENTS_MAX) {
      throw new CoreError(
        "invalid",
        `Providers can hold at most ${CUSTOM_AGENTS_MAX} custom agents.`,
      );
    }
    let id = "custom";
    for (let n = 2; taken.has(id); n++) id = `custom-${n}`;
    this.launch.set(id, { args: [...custom.args], workingFolder: folder });
    this.save({
      ...this.placeholder({ id, kind: "acp", preset: "custom", label: custom.name.trim() }),
      binaryPathOverride: command,
    });
    this.deps.log.info("connections.added", { connectionId: id, custom: true });
    return this.check(id);
  }

  /** Removes the row from KivoBot. It never runs a sign-out command. */
  remove(id: string): void {
    this.get(id);
    if (this.terminals.openFor() === id) void this.terminals.closeAll();
    const removed = this.removed();
    removed.add(id);
    this.deps.hub.commit((emit) => {
      this.deps.store.connections.remove(id);
      this.deps.store.meta.set(REMOVED_KEY, JSON.stringify([...removed]));
      emit({ type: "connection.removed", connectionId: id });
    });
    this.models.delete(id);
    this.dropLaunch(id);
    this.deps.log.info("connections.removed", { connectionId: id });
  }

  // ---- sign-in ----

  /** Opens the sign-in terminal on the engine's own command. Returns the terminal id. */
  async signIn(id: string): Promise<string> {
    const connection = this.get(id);
    if (!connection.enabled) {
      throw new CoreError("invalid", `${connection.label} is switched off in Providers.`);
    }
    if (connection.state === "not_installed") {
      throw new CoreError("invalid", `${connection.label} is not installed on this Mac.`);
    }
    const adapter = this.deps.registry.adapterFor(connection);
    if (!adapter) {
      throw new CoreError("engine_unavailable", `KivoBot cannot drive ${connection.label}.`);
    }
    const command = adapter.signInCommand(connection);
    if (!command || command.argv.length === 0) {
      throw new CoreError("invalid", `${connection.label} has no sign-in command.`);
    }
    const path = await this.path();
    const [program, ...args] = command.argv as [string, ...string[]];
    const resolved = program.includes("/") ? program : (findBinary(program, path) ?? program);
    return this.terminals.open({
      connectionId: id,
      argv: [resolved, ...args],
      env: { ...this.deps.env(), PATH: path, ...(command.env ?? {}) },
      cwd: this.deps.home ?? homedir(),
      onExit: () => {
        if (!this.deps.store.connections.get(id)?.enabled) return;
        void this.check(id).catch(() => {});
      },
    });
  }

  // ---- helpers ----

  /** Deletes a removed provider's variables from the Keychain and its launch settings. */
  private dropLaunch(id: string): void {
    const names = this.launch.envNames(id);
    for (const name of names) {
      try {
        this.deps.secrets?.remove(id, name);
      } catch {
        this.deps.log.warn("connections.env_delete_failed", { connectionId: id, name });
      }
    }
    this.launch.forget(id);
    this.knownValues.delete(id);
  }

  /** Stores the row, with unknown fields stripped, and emits `connection.updated`. */
  private save(next: Connection): Connection {
    const parsed = ConnectionSchema.parse(next);
    // An agent's error line may repeat a value it was given. It never reaches the store.
    const row = this.decorate({ ...parsed, error: this.hideValues(parsed.id, parsed.error) });
    this.deps.hub.commit((emit) => {
      this.deps.store.connections.upsert(row);
      emit({ type: "connection.updated", connection: row });
    });
    return row;
  }

  private placeholder(entry: CatalogEntry): Connection {
    return {
      id: entry.id,
      kind: entry.kind,
      preset: entry.preset,
      label: entry.label,
      enabled: true,
      displayName: null,
      binaryPathOverride: null,
      binaryPath: null,
      version: null,
      state: "checking",
      signInMethod: null,
      planLabel: null,
      billing: "unknown",
      capabilities: {
        resume: false,
        approvals: false,
        questions: false,
        interrupt: false,
        modelList: "none",
        effort: false,
        mcp: "none",
        images: false,
        usage: false,
        sandbox: false,
      },
      lastCheckedAt: null,
      error: null,
    };
  }

  private removed(): Set<string> {
    try {
      const raw = JSON.parse(this.deps.store.meta.get(REMOVED_KEY) ?? "[]");
      return new Set(Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : []);
    } catch {
      return new Set();
    }
  }

  private setRemoved(ids: Set<string>): void {
    this.deps.store.meta.set(REMOVED_KEY, JSON.stringify([...ids]));
  }

  private absolute(path: string, what: "binary" | "folder" = "binary"): string {
    const home = this.deps.home ?? homedir();
    const expanded = path === "~" ? home : path.startsWith("~/") ? `${home}${path.slice(1)}` : path;
    const noun = what === "binary" ? "A binary path" : "A working folder";
    if (holdsIdentity(expanded)) {
      throw new CoreError(
        "invalid",
        `${noun} cannot hold an email address, an account id, or a token.`,
      );
    }
    if (!expanded.startsWith("/")) {
      throw new CoreError(
        "invalid",
        what === "binary"
          ? "The binary path must be a full path, such as /opt/homebrew/bin/claude."
          : "The working folder must be a full path, such as ~/agents/my-agent.",
      );
    }
    return expanded;
  }

  private path(): Promise<string> {
    return this.deps.path ? this.deps.path() : resolvePath();
  }

  private iso(): string {
    return new Date(this.deps.clock.now()).toISOString();
  }

  /** Runs `fn` after every check already queued, so probes run one at a time. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => {});
    return next;
  }

  private withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    let timer: TimerId | null = null;
    const timeout = new Promise<never>((_, reject) => {
      timer = this.deps.clock.setTimeout(() => reject(new TimedOut()), ms);
    });
    return Promise.race([promise, timeout]).finally(() => {
      if (timer !== null) this.deps.clock.clearTimeout(timer);
    });
  }
}
