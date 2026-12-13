import type { Clock } from "@kivobot/core/ports";
import {
  type AuthorizationServerMetadata,
  type AuthProvider,
  OAuthError,
  OAuthErrorCode,
  type OAuthTokens,
  refreshAuthorization,
  type StoredOAuthClientInformation,
} from "@modelcontextprotocol/client";
import { type SecretStore, secretNames } from "../secrets";
import type { SecretFilter } from "../secrets/filter";
import { AppGatewayError } from "../types";

/**
 * What KivoBot keeps about an app's sign-in server. All of it is public metadata, so it is
 * stored in the app's row. Tokens and the client registration go to the secret store.
 */
export interface OAuthDiscovery {
  authorizationServerUrl: string;
  resourceMetadataUrl: string | null;
  /** The `resource` value sent with every token request (RFC 8707). */
  resource: string | null;
  authorizationServerMetadata: AuthorizationServerMetadata | null;
}

/** Tokens as KivoBot stores them: the server's answer with an absolute expiry time. */
export interface StoredTokens {
  access_token: string;
  token_type: string;
  refresh_token?: string;
  scope?: string;
  /** Milliseconds since the epoch, or absent when the server gave no lifetime. */
  expires_at?: number;
  /** When KivoBot received the token, in milliseconds since the epoch. */
  issued_at?: number;
}

export type RefreshOutcome = "ok" | "refused" | "unreachable" | "none";

/** The most a token is refreshed ahead of its expiry. Short tokens refresh at half-life. */
export const REFRESH_AHEAD_MS = 5 * 60_000;

/** Converts a token answer for storage. A missing refresh token keeps the one before. */
export function storeTokens(
  tokens: OAuthTokens,
  now: number,
  previous: StoredTokens | null,
): StoredTokens {
  const out: StoredTokens = {
    access_token: tokens.access_token,
    token_type: tokens.token_type,
    issued_at: now,
  };
  const refresh = tokens.refresh_token ?? previous?.refresh_token;
  if (refresh) out.refresh_token = refresh;
  if (tokens.scope ?? previous?.scope) out.scope = tokens.scope ?? previous?.scope;
  if (typeof tokens.expires_in === "number" && tokens.expires_in > 0) {
    out.expires_at = now + tokens.expires_in * 1000;
  }
  return out;
}

/** When to refresh: five minutes before expiry, or at half-life for a shorter token. */
export function refreshAt(tokens: StoredTokens): number | null {
  if (tokens.expires_at === undefined) return null;
  const lifetime = Math.max(0, tokens.expires_at - (tokens.issued_at ?? tokens.expires_at));
  return tokens.expires_at - Math.min(REFRESH_AHEAD_MS, lifetime / 2);
}

export interface OAuthAccessOptions {
  appId: string;
  appName: string;
  secrets: SecretStore;
  clock: Clock;
  discovery(): OAuthDiscovery | null;
  /** Shared by every OAuthAccess of one gateway: one refresh at a time per app. */
  guard: RefreshGuard;
  /** Learns each token and client secret, so whatever the app returns can be cleaned. */
  filter: SecretFilter;
  /** The fetch for token requests. It checks each address first. */
  fetch?: typeof fetch;
}

/**
 * One refresh at a time per app, across every OAuthAccess the gateway makes for it, and a
 * generation per app. Disconnect and a new sign-in move the generation on, so a refresh
 * that was already running cannot store its tokens afterwards.
 */
export class RefreshGuard {
  private readonly apps = new Map<
    string,
    { generation: number; running: Promise<RefreshOutcome> | null }
  >();

  generation(appId: string): number {
    return this.entry(appId).generation;
  }

  isCurrent(appId: string, generation: number): boolean {
    return this.entry(appId).generation === generation;
  }

  /** Runs `refresh`, or waits for the refresh of this app that is already running. */
  run(
    appId: string,
    refresh: (generation: number) => Promise<RefreshOutcome>,
  ): Promise<RefreshOutcome> {
    const entry = this.entry(appId);
    if (!entry.running) {
      entry.running = refresh(entry.generation).finally(() => {
        entry.running = null;
      });
    }
    return entry.running;
  }

  /** Moves the generation on, then waits for a refresh in flight. It stores nothing. */
  async invalidate(appId: string): Promise<void> {
    const entry = this.entry(appId);
    entry.generation++;
    await entry.running?.catch(() => {});
  }

  private entry(appId: string) {
    let entry = this.apps.get(appId);
    if (!entry) {
      entry = { generation: 0, running: null };
      this.apps.set(appId, entry);
    }
    return entry;
  }
}

/**
 * One app's OAuth tokens after sign-in: gives the access token to each request, refreshes
 * it ahead of expiry, and refreshes or gives up when the server answers 401.
 */
export class OAuthAccess {
  private tokens: StoredTokens | null | undefined;

  constructor(private readonly options: OAuthAccessOptions) {}

  /** The stored tokens, read once from the secret store. */
  async load(): Promise<StoredTokens | null> {
    if (this.tokens !== undefined) return this.tokens;
    const raw = await this.options.secrets.get(secretNames(this.options.appId).oauth);
    this.tokens = raw ? parseTokens(raw) : null;
    this.options.filter.add(this.tokens?.access_token);
    this.options.filter.add(this.tokens?.refresh_token);
    return this.tokens;
  }

  /** Reads the tokens and the client registration, so the filter knows every secret. */
  async loadSecrets(): Promise<void> {
    await this.load();
    await this.client();
  }

  /** Whether there are tokens to use or refresh. */
  async hasTokens(): Promise<boolean> {
    return (await this.load()) !== null;
  }

  /** When the access token is due for a refresh, or null when it has no lifetime. */
  refreshDueAt(): number | null {
    return this.tokens ? refreshAt(this.tokens) : null;
  }

  /** The same, read from the store when this copy was dropped after a refresh. */
  async dueAt(): Promise<number | null> {
    const tokens = await this.load();
    return tokens ? refreshAt(tokens) : null;
  }

  /** Saves a fresh token answer to the secret store. */
  async save(answer: OAuthTokens): Promise<void> {
    const previous = (await this.load()) ?? null;
    const now = this.options.clock.now();
    const next = storeTokens(answer, now, previous);
    this.options.filter.add(next.access_token);
    this.options.filter.add(next.refresh_token);
    await this.options.secrets.set(secretNames(this.options.appId).oauth, JSON.stringify(next));
    this.tokens = next;
  }

  /** Forgets the tokens here and in the secret store. */
  async clear(): Promise<void> {
    this.tokens = null;
    await this.options.secrets.delete(secretNames(this.options.appId).oauth);
  }

  /**
   * The access token for the next request, refreshed first when it is due. Throws
   * `needs_reconnect` when the refresh is refused, and `unreachable` when the sign-in server
   * cannot be reached and the token has already expired.
   */
  async accessToken(): Promise<string | undefined> {
    const tokens = await this.load();
    if (!tokens) return undefined;
    const due = this.refreshDueAt();
    const now = this.options.clock.now();
    if (due !== null && now >= due) {
      const outcome = await this.refresh();
      if (outcome === "refused") throw this.needsReconnect();
      const expired = tokens.expires_at !== undefined && now >= tokens.expires_at;
      if (outcome === "unreachable" && expired) throw this.unreachable();
      if (outcome === "none" && expired) throw this.needsReconnect();
    }
    return (await this.load())?.access_token;
  }

  /**
   * Refreshes the tokens. One refresh runs at a time per app: a second caller waits for the
   * first. A refused refresh deletes the tokens. `force` refreshes a token that is not due
   * yet, after the server refused it.
   */
  async refresh(options: { force?: boolean } = {}): Promise<RefreshOutcome> {
    const { appId } = this.options;
    const outcome = await this.options.guard.run(appId, (generation) =>
      this.doRefresh(generation, options.force === true),
    );
    // Another OAuthAccess of this app may have run it. Read the result from the store.
    this.tokens = undefined;
    return outcome;
  }

  /** For the transport: on a 401, refresh once, or report that a new sign-in is needed. */
  authProvider(): AuthProvider {
    return {
      token: () => this.accessToken(),
      onUnauthorized: async () => {
        const outcome = await this.refresh({ force: true });
        if (outcome === "ok") return;
        if (outcome === "unreachable") throw this.unreachable();
        throw this.needsReconnect();
      },
    };
  }

  private async doRefresh(generation: number, force: boolean): Promise<RefreshOutcome> {
    const { appId } = this.options;
    // Read the store, not this copy: another OAuthAccess may have rotated the tokens.
    this.tokens = undefined;
    const tokens = await this.load();
    if (!tokens?.refresh_token) return "none";
    const due = refreshAt(tokens);
    if (!force && due !== null && this.options.clock.now() < due) return "ok";
    const discovery = this.options.discovery();
    const client = await this.client();
    if (!discovery || !client) return "none";
    try {
      const answer = await refreshAuthorization(discovery.authorizationServerUrl, {
        ...(discovery.authorizationServerMetadata
          ? { metadata: discovery.authorizationServerMetadata }
          : {}),
        clientInformation: client,
        refreshToken: tokens.refresh_token,
        ...(discovery.resource ? { resource: discovery.resource } : {}),
        ...(this.options.fetch ? { fetchFn: this.options.fetch } : {}),
      });
      // Disconnect or a new sign-in came first. These tokens belong to nobody now.
      if (!this.options.guard.isCurrent(appId, generation)) return "none";
      await this.save(answer);
      return "ok";
    } catch (error) {
      if (
        error instanceof OAuthError &&
        error.code !== OAuthErrorCode.ServerError &&
        error.code !== OAuthErrorCode.TemporarilyUnavailable
      ) {
        if (this.options.guard.isCurrent(appId, generation)) await this.clear();
        return "refused";
      }
      return "unreachable";
    }
  }

  /** The client registration, from the secret store. */
  private async client(): Promise<StoredOAuthClientInformation | null> {
    const raw = await this.options.secrets.get(secretNames(this.options.appId).client);
    if (!raw) return null;
    try {
      const client = JSON.parse(raw) as StoredOAuthClientInformation;
      this.options.filter.add(client.client_secret);
      return client;
    } catch {
      return null;
    }
  }

  private needsReconnect(): AppGatewayError {
    return new AppGatewayError(
      "needs_reconnect",
      `${this.options.appName} needs you to sign in again. Open Apps and press Reconnect.`,
    );
  }

  private unreachable(): AppGatewayError {
    return new AppGatewayError(
      "unreachable",
      `${this.options.appName}'s sign-in server cannot be reached right now.`,
    );
  }
}

function parseTokens(raw: string): StoredTokens | null {
  try {
    const value = JSON.parse(raw) as Partial<StoredTokens>;
    if (typeof value.access_token !== "string" || typeof value.token_type !== "string") return null;
    return value as StoredTokens;
  } catch {
    return null;
  }
}
