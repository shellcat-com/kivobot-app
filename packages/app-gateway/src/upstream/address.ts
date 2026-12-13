import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { AppGatewayError } from "../types";

// Which addresses KivoBot connects to (master plan section 17, "App addresses"). Catalogue
// apps and every sign-in address must be public HTTPS after DNS resolution. A custom
// connector may use a private network address, because the user added it behind a warning,
// and plain HTTP only on this Mac. Link-local, cloud metadata, 0.0.0.0, and multicast are
// always refused. The check runs before every request, so a name that later resolves
// somewhere else is caught too. The request then goes to the addresses the check approved,
// not to the name again (M2, T45, as T42's browser proxy does), so a name cannot pass the
// check and then resolve somewhere else for the connection.

/** What an address is for. */
export type AddressUse =
  /** A catalogue app's MCP server. */
  | "app"
  /** A custom connector's MCP server. */
  | "custom"
  /** OAuth discovery, metadata, registration, token, and sign-in page addresses. */
  | "sign_in";

export type AddressClass = "public" | "private" | "loopback" | "forbidden";

export interface AddressOptions {
  /** Resolves a host name to its addresses. Default: the system resolver. */
  lookup?: (host: string) => Promise<string[]>;
  /**
   * Tests only: catalogue apps and sign-in servers may run on 127.0.0.1 over plain HTTP,
   * because every fake server does. The daemon never sets it.
   */
  testLoopback?: boolean;
}

const LOOPBACK_NAMES = new Set(["127.0.0.1", "localhost", "::1"]);

/** A host written as 127.0.0.1, localhost, or ::1. */
export function isLoopbackName(hostname: string): boolean {
  return LOOPBACK_NAMES.has(bare(hostname).toLowerCase());
}

/** Names in a query string that look like they carry a credential. */
const CREDENTIAL_PARAM = /token|key|secret|passw|auth|signature|sig$|credential|session/i;

/**
 * Checks an address without the network: HTTPS (plain HTTP only on this Mac, and only where
 * `use` allows it), and no credential in the user name, password, or query string.
 */
export function checkUrlShape(url: URL, use: AddressUse, options: AddressOptions = {}): void {
  if (url.username || url.password) refuse("Put the token in the token field, not in the address.");
  for (const name of url.searchParams.keys()) {
    if (CREDENTIAL_PARAM.test(name.replace(/[-_]/g, ""))) {
      refuse("Put the token in the token field, not in the address.");
    }
  }
  if (url.protocol === "https:") return;
  if (url.protocol === "http:" && isLoopbackName(url.hostname) && loopbackAllowed(use, options)) {
    return;
  }
  refuse("The address must start with https://.");
}

/**
 * Checks an address, then the addresses its host resolves to. Throws an `AppGatewayError`
 * with code `invalid` and a plain reason when KivoBot must not connect. Returns the checked
 * IP addresses, in the resolver's order.
 */
export async function checkAddress(
  url: URL,
  use: AddressUse,
  options: AddressOptions = {},
): Promise<string[]> {
  checkUrlShape(url, use, options);
  const host = bare(url.hostname);
  let addresses: string[];
  if (isIP(host)) addresses = [host];
  else {
    try {
      addresses = await (options.lookup ?? systemLookup)(host);
    } catch {
      throw new AppGatewayError("unreachable", `${host} cannot be found.`);
    }
    if (addresses.length === 0)
      throw new AppGatewayError("unreachable", `${host} cannot be found.`);
  }
  for (const address of addresses) {
    const kind = classifyIp(address);
    if (kind === "forbidden") {
      refuse(
        `KivoBot does not connect to ${host}: it is a link-local, metadata, or broadcast address.`,
      );
    }
    if (kind === "loopback" && !(isLoopbackName(host) && loopbackAllowed(use, options))) {
      refuse(`KivoBot does not connect to ${host}: it points to this Mac.`);
    }
    if (kind === "private" && use !== "custom") {
      refuse(`KivoBot does not connect to ${host}: it is a private network address.`);
    }
  }
  return addresses;
}

/**
 * A fetch that checks each address before it connects, then connects to the addresses it
 * checked (see `pinnedFetch`). A redirect is followed by hand, and its target is checked the
 * same way, for GET and HEAD only. The MCP transport sends `redirect: "manual"` and follows
 * redirects itself, through this same fetch.
 */
export function guardedFetch(
  use: AddressUse,
  options: AddressOptions & { fetch?: typeof fetch } = {},
): typeof fetch {
  const base = options.fetch ?? fetch;
  const guarded = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = asInit(input, init);
    let url = request.url;
    const first = await checkAddress(url, use, options);
    if (request.init.redirect === "manual" || request.init.redirect === "error") {
      return pinnedFetch(base, url, first, request.init);
    }
    const method = (request.init.method ?? "GET").toUpperCase();
    let response = await pinnedFetch(base, url, first, { ...request.init, redirect: "manual" });
    const origin = url.origin;
    let crossed = false;
    for (let hops = 0; hops < 5; hops++) {
      const location = response.headers.get("location");
      if (![301, 302, 303, 307, 308].includes(response.status) || !location) return response;
      if (method !== "GET" && method !== "HEAD") return response;
      url = new URL(location, url);
      const next = await checkAddress(url, use, options);
      await response.body?.cancel().catch(() => {});
      // Once a redirect leaves the first origin, none of the caller's headers go with it,
      // so a token or a cookie meant for one server never reaches another.
      crossed ||= url.origin !== origin;
      const { headers, ...rest } = request.init;
      response = await pinnedFetch(base, url, next, {
        ...rest,
        ...(crossed ? {} : { headers }),
        redirect: "manual",
      });
    }
    return response;
  };
  return guarded as typeof fetch;
}

/** Bun's fetch options: `tls.serverName` is the name sent for SNI and checked on the certificate. */
type PinnedInit = RequestInit & { tls?: Record<string, unknown> };

/**
 * Sends one request to `url` over the IP addresses `checkAddress` approved, tried in order
 * while a connection is refused. The request keeps the host name in its Host header, and
 * for HTTPS in `tls.serverName`, so the server and its certificate are checked for that
 * name. The response reports `url`, so a relative redirect resolves against the name.
 */
export async function pinnedFetch(
  base: typeof fetch,
  url: URL,
  addresses: readonly string[],
  init: RequestInit = {},
): Promise<Response> {
  const host = bare(url.hostname);
  if (isIP(host) || addresses.length === 0) return base(url, init);
  const headers = new Headers(init.headers);
  headers.set("host", url.host);
  const tls =
    url.protocol === "https:" ? { ...(init as PinnedInit).tls, serverName: host } : undefined;
  let lastError: unknown;
  for (const [index, address] of addresses.entries()) {
    const target = new URL(url);
    target.hostname = isIP(address) === 6 ? `[${address}]` : address;
    try {
      const response = await base(target, {
        ...init,
        headers,
        ...(tls ? { tls } : {}),
      } as PinnedInit);
      Object.defineProperty(response, "url", { value: url.href, configurable: true });
      return response;
    } catch (error) {
      lastError = error;
      const another = index + 1 < addresses.length;
      if (!another || !connectRefused(error) || !replayable(init.body)) throw error;
    }
  }
  throw lastError;
}

/** The address and the options of a request, from either form fetch takes. */
function asInit(
  input: string | URL | Request,
  init?: RequestInit,
): { url: URL; init: RequestInit } {
  if (!(input instanceof Request)) return { url: new URL(String(input)), init: init ?? {} };
  return {
    url: new URL(input.url),
    init: {
      method: input.method,
      headers: input.headers,
      ...(input.body ? { body: input.body } : {}),
      signal: input.signal,
      redirect: input.redirect,
      ...init,
    },
  };
}

/** A connection that never opened, so trying the next address cannot send anything twice. */
function connectRefused(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return (
    code === "ConnectionRefused" ||
    code === "ECONNREFUSED" ||
    code === "EHOSTUNREACH" ||
    code === "ENETUNREACH" ||
    code === "FailedToOpenSocket"
  );
}

/** A body that can be sent again: none, text, or bytes. A stream is read once. */
function replayable(body: RequestInit["body"]): boolean {
  return (
    body === undefined ||
    body === null ||
    typeof body === "string" ||
    body instanceof Uint8Array ||
    body instanceof ArrayBuffer ||
    body instanceof URLSearchParams
  );
}

/** Sorts one IP address into public, private, loopback, or forbidden. */
export function classifyIp(raw: string): AddressClass {
  const ip = bare(raw);
  if (isIP(ip) === 4) return classifyV4(v4Parts(ip));
  if (isIP(ip) === 6) {
    const words = v6Words(ip);
    // An IPv4 address written as IPv6 (::ffff:a.b.c.d) is judged as IPv4.
    if (words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff) {
      const [hi = 0, lo = 0] = words.slice(6);
      return classifyV4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
    }
    return classifyV6(words);
  }
  return "forbidden";
}

function classifyV4([a = 0, b = 0, c = 0, d = 0]: number[]): AddressClass {
  if (a === 0) return "forbidden"; // 0.0.0.0/8
  if (a === 169 && b === 254) return "forbidden"; // link-local, cloud metadata
  if (a === 100 && b === 100 && c === 100 && d === 200) return "forbidden"; // Alibaba metadata
  if (a >= 224) return "forbidden"; // multicast, reserved, broadcast
  if (a === 127) return "loopback";
  if (a === 10) return "private";
  if (a === 172 && b >= 16 && b <= 31) return "private";
  if (a === 192 && b === 168) return "private";
  if (a === 100 && b >= 64 && b <= 127) return "private"; // carrier-grade NAT
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return "private"; // IETF, documentation
  if (a === 198 && (b === 18 || b === 19)) return "private"; // benchmarking
  if (a === 198 && b === 51 && c === 100) return "private"; // documentation
  if (a === 203 && b === 0 && c === 113) return "private"; // documentation
  return "public";
}

function classifyV6(w: number[]): AddressClass {
  if (w.every((x) => x === 0)) return "forbidden"; // ::
  if (w.slice(0, 7).every((x) => x === 0) && w[7] === 1) return "loopback"; // ::1
  const first = w[0] ?? 0;
  if ((first & 0xffc0) === 0xfe80) return "forbidden"; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return "forbidden"; // ff00::/8 multicast
  // fd00:ec2::254, the AWS metadata address.
  if (
    first === 0xfd00 &&
    w[1] === 0x0ec2 &&
    w.slice(2, 7).every((x) => x === 0) &&
    w[7] === 0x254
  ) {
    return "forbidden";
  }
  if ((first & 0xfe00) === 0xfc00) return "private"; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfec0) return "private"; // fec0::/10 site-local
  if (first === 0x2001 && w[1] === 0x0db8) return "private"; // documentation
  if (w.slice(0, 6).every((x) => x === 0)) return "forbidden"; // ::a.b.c.d, deprecated
  // An address that carries an IPv4 address is judged by it: a gateway turns it back into
  // that IPv4 address, so 64:ff9b::127.0.0.1 would reach this Mac and 2002:c0a8:0101:: the
  // local network.
  if (first === 0x0064 && w[1] === 0xff9b) {
    // NAT64, 64:ff9b::/96. The local-use range 64:ff9b:1::/48 is a private network's own.
    if (w.slice(2, 6).every((x) => x === 0)) return classifyV4(embeddedV4(w[6], w[7]));
    if (w[2] === 1) return "private";
  }
  if (first === 0x2002) return classifyV4(embeddedV4(w[1], w[2])); // 6to4, 2002::/16
  return "public";
}

/** The IPv4 address two 16-bit words hold. */
function embeddedV4(hi = 0, lo = 0): number[] {
  return [hi >> 8, hi & 255, lo >> 8, lo & 255];
}

function v4Parts(ip: string): number[] {
  return ip.split(".").map(Number);
}

function v6Words(ip: string): number[] {
  let text = ip.toLowerCase().split("%")[0] as string;
  // A trailing IPv4 part becomes two words.
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (v4) {
    const [a = 0, b = 0, c = 0, d = 0] = v4Parts(v4[1] as string);
    text = `${text.slice(0, -(v4[1] as string).length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = "", tail] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const fill = tail === undefined ? 0 : 8 - left.length - right.length;
  return [...left, ...Array<string>(fill).fill("0"), ...right].map(
    (h) => Number.parseInt(h, 16) || 0,
  );
}

function loopbackAllowed(use: AddressUse, options: AddressOptions): boolean {
  return use === "custom" || options.testLoopback === true;
}

function bare(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, "");
}

function refuse(message: string): never {
  throw new AppGatewayError("invalid", message);
}

async function systemLookup(host: string): Promise<string[]> {
  const found = await dnsLookup(host, { all: true, verbatim: true });
  return found.map((entry) => entry.address);
}
