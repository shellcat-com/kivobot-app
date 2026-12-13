import { isIP } from "node:net";
import type { ClientFileStatus } from "@kivobot/contracts";
import { AppGatewayError } from "../types";
import { classifyIp, isLoopbackName } from "../upstream/address";

// KivoBot's public client file (M2, T45): an OAuth Client ID Metadata Document
// (draft-ietf-oauth-client-id-metadata-document-03, and the MCP authorization spec's
// "Client ID Metadata Documents"). The client id is the HTTPS address of this file, and an
// app's sign-in server fetches it. The address is `settings.oauthClientFileUrl`. The daemon
// serves the same file at /oauth/client.json, for a Mac that is reachable at a public
// address. Before a sign-in uses the address, KivoBot reads the file there itself: a file on
// this Mac or a private network cannot be read by a sign-in server, so KivoBot says so and
// signs in another way.

/** The loopback address the sign-in page sends the browser back to. Any port matches it. */
export const CLIENT_FILE_REDIRECT = "http://127.0.0.1/callback";
/** The path the daemon serves the file at. */
export const CLIENT_FILE_PATH = "/oauth/client.json";
const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 8_000;

export interface ClientFileCheck {
  status: ClientFileStatus;
  message: string;
}

/** The file to publish at `url`. */
export function clientDocument(url: string): Record<string, unknown> {
  return {
    client_id: url,
    client_name: "KivoBot",
    redirect_uris: [CLIENT_FILE_REDIRECT],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    application_type: "native",
  };
}

/** The same file as text, the way the page offers it to copy. */
export function clientDocumentText(url: string): string {
  return `${JSON.stringify(clientDocument(url), null, 2)}\n`;
}

export const CLIENT_FILE_MESSAGES: Record<ClientFileStatus, string> = {
  not_set: "No client file address is set.",
  ok: "Sign-in servers can read KivoBot's client file at this address.",
  local:
    "This address is on this Mac or your own network, so an app's sign-in server cannot read it.",
  unreachable: "KivoBot could not read a file at this address. Publish the file there first.",
  mismatch: "The file at this address is not KivoBot's client file. Publish the file below as is.",
};

const result = (status: ClientFileStatus, message = CLIENT_FILE_MESSAGES[status]) => ({
  status,
  message,
});

/**
 * Whether the address can be a client id at all: HTTPS, a path other than "/", no user
 * name, no fragment, no dot segments. Null when it can, otherwise why not.
 */
export function clientFileShapeProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "That is not a web address.";
  }
  if (url.protocol !== "https:") return "The address must start with https://.";
  if (url.username || url.password || url.hash) return "The address cannot have a name or a #.";
  if (url.pathname === "/" || /(^|\/)\.\.?(\/|$)/.test(raw.replace(/^https:\/\/[^/]+/, ""))) {
    return "The address needs a path to the file, such as /kivobot/client.json.";
  }
  return null;
}

/** True when the host is this Mac or a private network, by name alone (no DNS). */
export function isLocalHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isLoopbackName(host) || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  return isIP(host) !== 0 && classifyIp(host) !== "public";
}

/**
 * Reads the file at `url` the way a sign-in server would: one GET, no redirects. `fetch`
 * is the sign-in fetch, so a name that points to this Mac or a private network is refused
 * before any request.
 */
export async function checkClientFile(
  url: string | null,
  fetch: typeof globalThis.fetch,
): Promise<ClientFileCheck> {
  if (!url) return result("not_set");
  const shape = clientFileShapeProblem(url);
  if (shape) return result("mismatch", shape);
  if (isLocalHost(new URL(url).hostname)) return result("local");
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof AppGatewayError && error.code === "invalid") return result("local");
    return result("unreachable");
  }
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => {});
    return result(
      "mismatch",
      "The address sends KivoBot elsewhere. Sign-in servers do not follow that.",
    );
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    return result("unreachable");
  }
  const text = await readCapped(response, MAX_BYTES).catch(() => undefined);
  if (text === undefined) return result("unreachable");
  if (text === null) return result("mismatch", "The file at this address is too large.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return result("mismatch");
  }
  return matches(body, url) ? result("ok") : result("mismatch");
}

/**
 * Reads a body up to `max` bytes, without holding more: null when it is larger. A declared
 * length over the cap stops before any read.
 */
async function readCapped(response: Response, max: number): Promise<string | null> {
  if (Number(response.headers.get("content-length") ?? "0") > max) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * The file names this address as its client id, has no secret, and sends the browser back
 * only to KivoBot's loopback callback: every redirect address must be that one.
 */
function matches(body: unknown, url: string): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const doc = body as Record<string, unknown>;
  if (doc.client_id !== url) return false;
  if ("client_secret" in doc || "client_secret_expires_at" in doc) return false;
  const method = doc.token_endpoint_auth_method;
  if (method !== undefined && method !== "none") return false;
  const redirects = Array.isArray(doc.redirect_uris) ? doc.redirect_uris : [];
  if (redirects.length === 0) return false;
  return redirects.every((r) => {
    if (typeof r !== "string") return false;
    try {
      const u = new URL(r);
      return (
        u.protocol === "http:" &&
        u.hostname === "127.0.0.1" &&
        u.pathname === "/callback" &&
        !u.search &&
        !u.hash &&
        !u.username &&
        !u.password
      );
    } catch {
      return false;
    }
  });
}
