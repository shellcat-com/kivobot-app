import { createHash, randomBytes } from "node:crypto";

// A fake OAuth 2.1 authorization server on 127.0.0.1, for tests. It offers dynamic client
// registration, PKCE with S256 only, `resource`, `iss` on the redirect, and refresh. Tokens
// carry a known prefix so a test can search for their text. Nothing here talks to a real
// service.

export interface FakeAuthOptions {
  /** Seconds an access token lives. Default 3600. */
  expiresIn?: number;
  /** Advertise PKCE methods. Default ["S256"]. */
  codeChallengeMethods?: string[] | null;
  /** Offer dynamic client registration. Default true. */
  registration?: boolean;
  /** Accept an HTTPS client id as a client metadata document (CIMD). Default false. */
  clientFiles?: boolean;
  /** Client ids registered by hand, as a user does on the provider's site. Any loopback redirect. */
  preRegistered?: string[];
}

export interface FakeAuthServer {
  readonly url: string;
  readonly issuer: string;
  /** True when `token` is a live access token. */
  isValid(token: string): boolean;
  /** Every access and refresh token issued so far, for leak searches. */
  readonly issued: string[];
  readonly registrations: Array<Record<string, unknown>>;
  readonly authorizeRequests: URLSearchParams[];
  readonly tokenRequests: URLSearchParams[];
  /** Refuse every refresh from now on, with `invalid_grant`. */
  refuseRefresh: boolean;
  /** Answer the next authorization with `error=access_denied`. */
  denyNext: boolean;
  /** While set, a refresh request waits for this promise before it is answered. */
  holdRefresh: Promise<void> | null;
  /** Revoke every token, as if the user removed the app on the provider's side. */
  revokeAll(): void;
  stop(): Promise<void>;
}

interface Client {
  id: string;
  redirectUris: string[];
}

interface Grant {
  clientId: string;
  redirectUri: string;
  challenge: string;
  resource: string | null;
  scope: string | null;
}

export function startFakeAuthServer(options: FakeAuthOptions = {}): FakeAuthServer {
  const clients = new Map<string, Client>();
  const codes = new Map<string, Grant>();
  const access = new Set<string>();
  const refresh = new Map<string, { clientId: string; access: string }>();
  let counter = 0;
  const token = (kind: string) =>
    `kivotest-${kind}-${++counter}-${randomBytes(12).toString("hex")}`;

  const state: FakeAuthServer = {
    url: "",
    issuer: "",
    isValid: (t) => access.has(t),
    issued: [],
    registrations: [],
    authorizeRequests: [],
    tokenRequests: [],
    refuseRefresh: false,
    denyNext: false,
    holdRefresh: null,
    revokeAll() {
      access.clear();
      refresh.clear();
    },
    stop: async () => {
      await server.stop(true);
    },
  };

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });

  const issue = (clientId: string) => {
    const a = token("access");
    const r = token("refresh");
    access.add(a);
    refresh.set(r, { clientId, access: a });
    state.issued.push(a, r);
    return json({
      access_token: a,
      token_type: "Bearer",
      expires_in: options.expiresIn ?? 3600,
      refresh_token: r,
      scope: "read write",
    });
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/.well-known/oauth-authorization-server") {
        const methods =
          options.codeChallengeMethods === undefined ? ["S256"] : options.codeChallengeMethods;
        return json({
          issuer: state.issuer,
          authorization_endpoint: `${state.url}/authorize`,
          token_endpoint: `${state.url}/token`,
          ...(options.registration === false
            ? {}
            : { registration_endpoint: `${state.url}/register` }),
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          token_endpoint_auth_methods_supported: ["none"],
          ...(methods ? { code_challenge_methods_supported: methods } : {}),
          ...(options.clientFiles ? { client_id_metadata_document_supported: true } : {}),
          authorization_response_iss_parameter_supported: true,
          scopes_supported: ["read", "write"],
        });
      }
      if (url.pathname === "/register" && req.method === "POST") {
        const body = (await req.json()) as Record<string, unknown>;
        state.registrations.push(body);
        const id = `client-${clients.size + 1}`;
        const redirectUris = Array.isArray(body.redirect_uris)
          ? (body.redirect_uris as string[])
          : [];
        clients.set(id, { id, redirectUris });
        return json(
          { ...body, client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000) },
          201,
        );
      }
      if (url.pathname === "/authorize" && req.method === "GET") {
        const p = url.searchParams;
        state.authorizeRequests.push(p);
        const clientId = p.get("client_id") ?? "";
        const redirectUri = p.get("redirect_uri") ?? "";
        // A client file is not fetched here: any loopback redirect is accepted for it, and
        // for a client registered by hand.
        const byHand = options.preRegistered?.includes(clientId) === true;
        if (
          (byHand || (options.clientFiles && clientId.startsWith("https://"))) &&
          !clients.has(clientId) &&
          redirectUri.startsWith("http://127.0.0.1:")
        ) {
          clients.set(clientId, { id: clientId, redirectUris: [redirectUri] });
        }
        const client = clients.get(clientId);
        if (!client?.redirectUris.includes(redirectUri)) {
          return new Response("unknown client or redirect", { status: 400 });
        }
        const back = new URL(redirectUri);
        back.searchParams.set("state", p.get("state") ?? "");
        back.searchParams.set("iss", state.issuer);
        if (state.denyNext) {
          state.denyNext = false;
          back.searchParams.set("error", "access_denied");
          return Response.redirect(back.href, 302);
        }
        if (p.get("code_challenge_method") !== "S256" || !p.get("code_challenge")) {
          back.searchParams.set("error", "invalid_request");
          return Response.redirect(back.href, 302);
        }
        const code = token("code");
        codes.set(code, {
          clientId: client.id,
          redirectUri,
          challenge: p.get("code_challenge") ?? "",
          resource: p.get("resource"),
          scope: p.get("scope"),
        });
        back.searchParams.set("code", code);
        return Response.redirect(back.href, 302);
      }
      if (url.pathname === "/token" && req.method === "POST") {
        const p = new URLSearchParams(await req.text());
        state.tokenRequests.push(p);
        const grant = p.get("grant_type");
        if (grant === "authorization_code") {
          const g = codes.get(p.get("code") ?? "");
          if (!g) return json({ error: "invalid_grant" }, 400);
          codes.delete(p.get("code") ?? "");
          const verifier = p.get("code_verifier") ?? "";
          const challenge = createHash("sha256").update(verifier).digest("base64url");
          if (
            challenge !== g.challenge ||
            p.get("redirect_uri") !== g.redirectUri ||
            p.get("client_id") !== g.clientId ||
            p.get("resource") !== g.resource
          ) {
            return json({ error: "invalid_grant" }, 400);
          }
          return issue(g.clientId);
        }
        if (grant === "refresh_token") {
          await state.holdRefresh;
          const old = refresh.get(p.get("refresh_token") ?? "");
          if (state.refuseRefresh || !old || old.clientId !== p.get("client_id")) {
            return json({ error: "invalid_grant", error_description: "refresh refused" }, 400);
          }
          refresh.delete(p.get("refresh_token") ?? "");
          access.delete(old.access);
          return issue(old.clientId);
        }
        return json({ error: "unsupported_grant_type" }, 400);
      }
      return new Response("Not found", { status: 404 });
    },
  });
  const url = `http://127.0.0.1:${server.port}`;
  Object.assign(state, { url, issuer: url });
  return state;
}
