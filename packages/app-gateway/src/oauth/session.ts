import { randomBytes, timingSafeEqual } from "node:crypto";
import type {
  OAuthClientMetadata,
  OAuthClientProvider,
  OAuthDiscoveryState,
  OAuthTokens,
  StoredOAuthClientInformation,
  StoredOAuthTokens,
} from "@modelcontextprotocol/client";
import type { OAuthDiscovery } from "./access";

/** Why KivoBot stopped a sign-in before the browser opened. */
export type SignInRefusal = "no_pkce" | "bad_authorization_url";

export class SignInRefused extends Error {
  constructor(readonly reason: SignInRefusal) {
    super(`The sign-in was stopped: ${reason}.`);
    this.name = "SignInRefused";
  }
}

/** A fresh `state` value: 32 random bytes, URL-safe. */
export function newState(): string {
  return randomBytes(32).toString("base64url");
}

/** Compares two `state` values in constant time. */
export function sameState(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export interface SignInSessionOptions {
  /** The loopback address the app sends the browser back to. */
  redirectUrl: string;
  /**
   * KivoBot's public client file (`settings.oauthClientFileUrl`), only when a check found
   * that a sign-in server can read it (M2, T45).
   */
  clientMetadataUrl: string | null;
  /** A client id the user registered with the app and pasted. It comes first (M2, T45). */
  clientId?: string | null;
  /** The `state` value this sign-in sends and later checks. */
  state: string;
  /** Checks the sign-in page's address: public HTTPS (master plan section 17). */
  checkUrl(url: URL): Promise<void>;
}

/**
 * One sign-in, held in memory from Connect until the browser comes back. It gives the MCP
 * SDK what its OAuth code needs: discovery, dynamic registration or the client file, PKCE
 * with S256, the `resource` parameter, and the code exchange. KivoBot makes and checks the
 * `state` value itself, because the SDK does not check it. Nothing here is written to disk:
 * the gateway saves the tokens and the registration to the secret store when the sign-in
 * completes.
 */
export class SignInSession implements OAuthClientProvider {
  /** The app's sign-in page, set when the SDK has built it. */
  authorizationUrl: URL | null = null;
  private client: StoredOAuthClientInformation | undefined;
  private tokenAnswer: StoredOAuthTokens | undefined;
  private verifier: string | null = null;
  private discovery: OAuthDiscoveryState | undefined;
  private resource: string | undefined;

  constructor(private readonly options: SignInSessionOptions) {}

  get redirectUrl(): string {
    return this.options.redirectUrl;
  }

  get clientMetadataUrl(): string | undefined {
    return this.options.clientMetadataUrl ?? undefined;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "KivoBot",
      redirect_uris: [this.options.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  state(): string {
    return this.options.state;
  }

  clientInformation(): StoredOAuthClientInformation | undefined {
    if (this.client) return this.client;
    return this.options.clientId ? { client_id: this.options.clientId } : undefined;
  }

  saveClientInformation(info: StoredOAuthClientInformation): void {
    this.client = info;
  }

  tokens(): StoredOAuthTokens | undefined {
    return this.tokenAnswer;
  }

  saveTokens(tokens: StoredOAuthTokens): void {
    this.tokenAnswer = tokens;
  }

  /**
   * The SDK hands over the finished sign-in address here. KivoBot does not open it: the
   * address goes back to the UI. The app must advertise PKCE with S256 (the SDK only refuses
   * when the app lists other methods), and the address must carry this sign-in's `state`.
   */
  async redirectToAuthorization(url: URL): Promise<void> {
    const methods = this.discovery?.authorizationServerMetadata?.code_challenge_methods_supported;
    if (!methods?.includes("S256")) throw new SignInRefused("no_pkce");
    const stateOk = sameState(url.searchParams.get("state") ?? "", this.options.state);
    const pkceOk =
      url.searchParams.get("code_challenge_method") === "S256" &&
      Boolean(url.searchParams.get("code_challenge"));
    if (!stateOk || !pkceOk) throw new SignInRefused("bad_authorization_url");
    await this.options.checkUrl(url);
    this.authorizationUrl = url;
  }

  saveCodeVerifier(codeVerifier: string): void {
    this.verifier = codeVerifier;
  }

  codeVerifier(): string {
    if (!this.verifier) throw new Error("No sign-in is in progress.");
    return this.verifier;
  }

  saveDiscoveryState(state: OAuthDiscoveryState): void {
    this.discovery = state;
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    return this.discovery;
  }

  saveResourceUrl(resourceUrl: string): void {
    this.resource = resourceUrl;
  }

  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): void {
    if (scope === "all" || scope === "client") this.client = undefined;
    if (scope === "all" || scope === "tokens") this.tokenAnswer = undefined;
    if (scope === "all" || scope === "verifier") this.verifier = null;
    if (scope === "all" || scope === "discovery") this.discovery = undefined;
  }

  /** What the gateway keeps after the sign-in: the client registration and the tokens. */
  result(): { client: StoredOAuthClientInformation; tokens: OAuthTokens } | null {
    if (!this.client || !this.tokenAnswer) return null;
    return { client: this.client, tokens: this.tokenAnswer };
  }

  /** The public metadata to store in the app's row for later refreshes. */
  discoveryRecord(): OAuthDiscovery | null {
    if (!this.discovery) return null;
    return {
      authorizationServerUrl: String(this.discovery.authorizationServerUrl),
      resourceMetadataUrl: this.discovery.resourceMetadataUrl ?? null,
      resource: this.resource ?? null,
      authorizationServerMetadata: this.discovery.authorizationServerMetadata ?? null,
    };
  }
}
