import { createHash } from "node:crypto";
import { isIP } from "node:net";
import {
  LIMITS,
  type RegistryPackage,
  type RegistryRemote,
  type RegistryServer,
} from "@kivobot/contracts";
import type { AppLogo } from "../catalog/logos";
import { AppGatewayError } from "../types";
import { classifyIp, isLoopbackName } from "../upstream/address";

// The official MCP registry (M2, T45): search it, and turn its entries into what the Apps
// screen shows. Only the daemon talks to the registry; the page never does. The API is the
// frozen v0.1 one (docs/plans/m2/t45-notes.md):
//   GET /v0.1/servers?search=<name part>&limit=<n>&version=latest&cursor=<next>
//   GET /v0.1/servers/<name>/versions/latest
// Everything in an entry is someone else's text. It is trimmed, capped, and never run: a
// local package gets a command for the user to copy only when every part of it is plain.

export const REGISTRY_URL = "https://registry.modelcontextprotocol.io";
/** One request, from the DNS lookup to the last byte. */
export const REGISTRY_TIMEOUT_MS = 10_000;
/** The most of an answer that is read. A page of 30 entries is far smaller. */
export const REGISTRY_MAX_BYTES = 2 * 1024 * 1024;
/** How long a search answer is reused. */
export const REGISTRY_CACHE_MS = 5 * 60_000;
const CACHE_SEARCHES = 50;
const CACHE_ENTRIES = 1_000;
const OFFICIAL = "io.modelcontextprotocol.registry/official";

/** A registry server as KivoBot keeps it: what the page sees, and where its logo comes from. */
export interface RegistryEntry {
  server: Omit<RegistryServer, "addedAppId">;
  /** The icon file to show, an HTTPS address that is not SVG, or null. */
  iconUrl: string | null;
}

export interface RegistrySearch {
  entries: RegistryEntry[];
  nextCursor: string | null;
}

export interface RegistryClientOptions {
  /** Default: REGISTRY_URL. Dev and tests point it at a fake registry. */
  baseUrl?: string;
  /** The fetch under every request. The daemon passes one that checks each address. */
  fetch?: typeof fetch;
  /** Sent as the user agent. */
  clientVersion?: string;
  now?: () => number;
  timeoutMs?: number;
  /**
   * Dev and tests only: a remote on this Mac or a private network may be added, because the
   * fake servers run on 127.0.0.1. The daemon sets it only with KIVOBOT_REGISTRY_URL.
   */
  allowLocalRemotes?: boolean;
}

/** The registry, through one fetch, with a small cache. */
export class RegistryClient {
  private readonly base: string;
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private readonly searches = new Map<string, { at: number; result: RegistrySearch }>();
  private readonly byName = new Map<string, RegistryEntry>();
  private readonly byLogo = new Map<string, RegistryEntry>();

  constructor(private readonly options: RegistryClientOptions = {}) {
    this.base = (options.baseUrl ?? REGISTRY_URL).replace(/\/+$/, "");
    this.fetcher = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }

  /** One page of servers whose name holds `query`, newest version of each. */
  async search(query: string, cursor?: string): Promise<RegistrySearch> {
    const q = query.trim().slice(0, LIMITS.registryQuery);
    const key = `${q}\n${cursor ?? ""}`;
    const hit = this.searches.get(key);
    if (hit && this.now() - hit.at < REGISTRY_CACHE_MS) return hit.result;
    const url = new URL(`${this.base}/v0.1/servers`);
    if (q) url.searchParams.set("search", q);
    url.searchParams.set("limit", String(LIMITS.registryPage));
    url.searchParams.set("version", "latest");
    if (cursor) url.searchParams.set("cursor", cursor);
    const body = await this.getJson(url);
    const list = (body as { servers?: unknown } | null)?.servers;
    if (!Array.isArray(list)) throw unexpected();
    const entries: RegistryEntry[] = [];
    const seen = new Set<string>();
    for (const raw of list) {
      const entry = parseEntry(raw, this.parseOptions());
      if (!entry || seen.has(entry.server.name)) continue;
      seen.add(entry.server.name);
      entries.push(entry);
      this.remember(entry);
      if (entries.length >= LIMITS.registryPage) break;
    }
    const next = (body as { metadata?: { nextCursor?: unknown } }).metadata?.nextCursor;
    const result: RegistrySearch = {
      entries,
      nextCursor:
        typeof next === "string" && next.length > 0 && next.length <= LIMITS.registryName + 120
          ? next
          : null,
    };
    if (this.searches.size >= CACHE_SEARCHES) {
      const oldest = this.searches.keys().next().value;
      if (oldest !== undefined) this.searches.delete(oldest);
    }
    this.searches.set(key, { at: this.now(), result });
    return result;
  }

  /** One server by its registry name: from a recent search, or asked for again. */
  async get(name: string): Promise<RegistryEntry | null> {
    if (!NAME.test(name)) return null;
    const known = this.byName.get(name);
    if (known) return known;
    const [namespace, rest] = name.split("/") as [string, string];
    const url = new URL(
      `${this.base}/v0.1/servers/${encodeURIComponent(`${namespace}/${rest}`)}/versions/latest`,
    );
    let body: unknown;
    try {
      body = await this.getJson(url);
    } catch (error) {
      if (error instanceof AppGatewayError && error.code === "not_found") return null;
      throw error;
    }
    const entry = parseEntry(body, this.parseOptions());
    if (!entry || entry.server.name !== name) return null;
    this.remember(entry);
    return entry;
  }

  /** The logo of a server seen in a search, by its `logoId`. Null when unknown. */
  logoFor(logoId: string): AppLogo | null {
    const entry = this.byLogo.get(logoId);
    return entry ? logoOf(entry) : null;
  }

  private parseOptions(): ParseOptions {
    return { allowLocalRemotes: this.options.allowLocalRemotes === true };
  }

  private remember(entry: RegistryEntry): void {
    if (this.byName.size >= CACHE_ENTRIES) {
      this.byName.clear();
      this.byLogo.clear();
    }
    this.byName.set(entry.server.name, entry);
    if (entry.server.logoId) this.byLogo.set(entry.server.logoId, entry);
  }

  /**
   * One GET, from the address check's DNS lookup to the last byte, under one deadline. The
   * lookup does not watch an abort signal, so the deadline also races it.
   */
  private async getJson(url: URL): Promise<unknown> {
    const ms = this.options.timeoutMs ?? REGISTRY_TIMEOUT_MS;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new AppGatewayError("unreachable", "The MCP registry cannot be reached right now."));
      }, ms);
    });
    const job = this.read(url, controller.signal);
    // After the deadline nobody waits for the job, so its late failure is dropped here.
    job.catch(() => {});
    try {
      return await Promise.race([job, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async read(url: URL, signal: AbortSignal): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetcher(url, {
        headers: {
          accept: "application/json",
          "user-agent": `KivoBot/${this.options.clientVersion ?? "0.0.0"}`,
        },
        signal,
      });
    } catch (error) {
      if (error instanceof AppGatewayError && error.code === "invalid") throw error;
      throw new AppGatewayError("unreachable", "The MCP registry cannot be reached right now.");
    }
    if (response.status === 404) {
      await response.body?.cancel().catch(() => {});
      throw new AppGatewayError("not_found", "The MCP registry has no server with that name.");
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw unexpected();
    }
    let text: string | null;
    try {
      text = await readCapped(response, REGISTRY_MAX_BYTES);
    } catch {
      throw new AppGatewayError("unreachable", "The MCP registry cannot be reached right now.");
    }
    if (text === null) throw unexpected();
    try {
      return JSON.parse(text);
    } catch {
      throw unexpected();
    }
  }
}

function unexpected(): AppGatewayError {
  return new AppGatewayError("refused", "The MCP registry did not answer as expected.");
}

/** Where a registry server's logo comes from: its icon file, then its website's icon. */
export function logoOf(entry: RegistryEntry): AppLogo | null {
  const site = entry.server.websiteUrl ? hostname(entry.server.websiteUrl) : null;
  if (entry.iconUrl) return { kind: "icon", url: entry.iconUrl, fallbackDomain: site };
  return site ? { kind: "site", domain: site, custom: false } : null;
}

// ---------- parsing ----------

/** A registry name: a reverse-DNS namespace, one slash, and a server name. */
const NAME = /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/;

type Json = Record<string, unknown>;

const obj = (v: unknown): Json | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null;
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export interface ParseOptions {
  /** Dev and tests only (see RegistryClientOptions.allowLocalRemotes). */
  allowLocalRemotes?: boolean;
}

/** One `{ server, _meta }` from the registry, or null when it cannot be shown. */
export function parseEntry(raw: unknown, options: ParseOptions = {}): RegistryEntry | null {
  const wrapper = obj(raw);
  const server = obj(wrapper?.server);
  if (!server) return null;
  const name = str(server.name);
  if (!name || name.length < 3 || name.length > LIMITS.registryName || !NAME.test(name)) {
    return null;
  }
  const status = str(obj(obj(wrapper?._meta)?.[OFFICIAL])?.status);
  if (status === "deleted" || status === "deprecated") return null;
  const remote = pickRemote(arr(server.remotes), options.allowLocalRemotes === true);
  const packages = arr(server.packages)
    .map(parsePackage)
    .filter((p): p is RegistryPackage => p !== null)
    .slice(0, 8);
  if (!remote && packages.length === 0) return null;
  const iconUrl = pickIcon(arr(server.icons));
  const websiteUrl = httpsUrl(str(server.websiteUrl));
  return {
    server: {
      name,
      title: clean(str(server.title) ?? "", 100) || titleFrom(name),
      publisher: publisherOf(name),
      description: clean(str(server.description) ?? "", 300),
      version: clean(str(server.version) ?? "", 100),
      websiteUrl,
      logoId: iconUrl || websiteUrl ? logoIdOf(name) : null,
      remote,
      packages,
    },
    iconUrl,
  };
}

/** A stable id for `/app-icons/:id`: "reg-" and twelve hex characters of the name's hash. */
export function logoIdOf(name: string): string {
  return `reg-${createHash("sha256").update(name).digest("hex").slice(0, 12)}`;
}

/**
 * Who published a server, from its namespace: `com.notion` is notion.com, and
 * `io.github.someone` is github.com/someone.
 */
export function publisherOf(name: string): string {
  const namespace = name.split("/")[0] ?? "";
  const labels = namespace.split(".").filter(Boolean);
  if (labels[0] === "io" && labels[1] === "github" && labels[2]) {
    return `github.com/${labels.slice(2).join(".")}`;
  }
  return labels.reverse().join(".").slice(0, 200);
}

const GENERIC = new Set(["mcp", "server", "mcp-server", "mcpserver", "remote", "api"]);

/** A short name when a server has no title: its own name, or its publisher's. */
export function titleFrom(name: string): string {
  const [namespace = "", tail = ""] = name.split("/");
  const labels = namespace.split(".");
  const word = GENERIC.has(tail.toLowerCase())
    ? (labels[labels.length - 1] ?? tail)
    : tail.replace(/[-_.]+/g, " ");
  const text = word.trim() || name;
  return (text.charAt(0).toUpperCase() + text.slice(1)).slice(0, 100);
}

/**
 * True for a host on this Mac or a private network, by its name alone: localhost and other
 * loopback names, `.local`, `.localhost` and `.internal` names, and an IP address that is
 * not public. A registry entry is someone else's text, so it never points KivoBot at one.
 */
export function isLocalRemoteHost(hostname: string): boolean {
  const host = hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase();
  if (isLoopbackName(host)) return true;
  if (host.endsWith(".local") || host.endsWith(".localhost") || host.endsWith(".internal")) {
    return true;
  }
  return isIP(host) !== 0 && classifyIp(host) !== "public";
}

/** The first web remote, Streamable HTTP before SSE. */
function pickRemote(remotes: unknown[], allowLocal: boolean): RegistryRemote | null {
  const parsed = remotes
    .map(obj)
    .filter((r): r is Json => r !== null)
    .filter((r) => r.type === "streamable-http" || r.type === "sse");
  parsed.sort(
    (a, b) => Number(b.type === "streamable-http") - Number(a.type === "streamable-http"),
  );
  for (const remote of parsed) {
    const url = str(remote.url);
    if (!url || url.length > 2_000) continue;
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      continue;
    }
    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") continue;
    const headers = arr(remote.headers)
      .map(obj)
      .filter((h): h is Json => h !== null);
    const required = headers.filter((h) => h.isRequired === true);
    const needsToken = headers.some(
      (h) => str(h.name)?.toLowerCase() === "authorization" && h.isRequired !== false,
    );
    const others = required
      .map((h) => clean(str(h.name) ?? "", 60))
      .filter((n) => n && n.toLowerCase() !== "authorization");
    let problem: string | null = null;
    const local = isLocalRemoteHost(parsedUrl.hostname);
    if (local && !allowLocal) {
      problem = "Its address points to this Mac or a private network.";
    } else if (
      parsedUrl.protocol !== "https:" &&
      !(allowLocal && isLoopbackName(parsedUrl.hostname))
    ) {
      problem = "Its address is not HTTPS.";
    } else if (others.length > 0) {
      problem = `It needs a header KivoBot cannot send yet: ${others.slice(0, 3).join(", ")}.`;
    }
    return {
      url: parsedUrl.href.slice(0, 2_000),
      transport: remote.type as RegistryRemote["transport"],
      needsToken,
      problem,
    };
  }
  return null;
}

// Every part of a command must be plain, because the user pastes it into Terminal.
const NPM_NAME = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const OCI_NAME = /^[a-z0-9][a-z0-9._/-]*(:[A-Za-z0-9._-]+)?(@sha256:[a-f0-9]{64})?$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9.+_-]*$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function parsePackage(raw: unknown): RegistryPackage | null {
  const pkg = obj(raw);
  if (!pkg) return null;
  const registryType = str(pkg.registryType)?.toLowerCase() ?? "";
  const identifier = clean(str(pkg.identifier) ?? "", 500);
  if (!/^[a-z0-9-]{1,40}$/.test(registryType) || !identifier) return null;
  const rawVersion = str(pkg.version);
  const version = rawVersion && VERSION.test(rawVersion) ? rawVersion.slice(0, 100) : null;
  const envNames = arr(pkg.environmentVariables)
    .map((e) => str(obj(e)?.name))
    .filter((n): n is string => !!n && ENV_NAME.test(n) && n.length <= 100)
    .slice(0, 20);
  return {
    registryType,
    identifier,
    version,
    command: officialSource(registryType, identifier, str(pkg.registryBaseUrl))
      ? commandFor(registryType, identifier, version, str(pkg.runtimeHint))
      : null,
    envNames,
  };
}

/** Each package type's public registry. A command is shown only for a package from it. */
const OFFICIAL_BASES: Readonly<Record<string, readonly string[]>> = {
  npm: ["https://registry.npmjs.org"],
  pypi: ["https://pypi.org"],
  nuget: ["https://api.nuget.org", "https://api.nuget.org/v3/index.json"],
  oci: ["https://docker.io", "https://registry-1.docker.io", "https://index.docker.io"],
};

/**
 * Whether a package comes from its type's public registry. The commands KivoBot shows
 * (npx, uvx, dnx, docker run) fetch from the public registry, so a package the registry
 * says lives elsewhere would get someone else's package of the same name. An image names
 * its own host (`ghcr.io/...`), so for `oci` a base on that same host is fine too.
 */
export function officialSource(
  registryType: string,
  identifier: string,
  base: string | null,
): boolean {
  if (base === null || base === "") return true;
  const trimmed = base.trim().replace(/\/+$/, "").toLowerCase();
  if (registryType !== "oci") return OFFICIAL_BASES[registryType]?.includes(trimmed) === true;
  const host = imageHost(identifier);
  if (OFFICIAL_BASES.oci?.includes(trimmed)) return host === null || host === "docker.io";
  return host !== null && trimmed === `https://${host}`;
}

/** The registry host an image names (`ghcr.io` in `ghcr.io/a/b`), or null for Docker Hub. */
function imageHost(identifier: string): string | null {
  const first = identifier.split("/")[0] ?? "";
  return identifier.includes("/") && /[.:]/.test(first) ? first.toLowerCase() : null;
}

/** The command that starts a package, for the user to copy. Null when there is none. */
export function commandFor(
  registryType: string,
  identifier: string,
  version: string | null,
  runtimeHint: string | null,
): string | null {
  if (version !== null && !VERSION.test(version)) return null;
  switch (registryType) {
    case "npm":
      if (!NPM_NAME.test(identifier) || (runtimeHint && runtimeHint !== "npx")) return null;
      return `npx -y ${identifier}${version ? `@${version}` : ""}`;
    case "pypi":
      if (!PLAIN_NAME.test(identifier) || (runtimeHint && runtimeHint !== "uvx")) return null;
      return `uvx ${identifier}${version ? `==${version}` : ""}`;
    case "oci": {
      if (!OCI_NAME.test(identifier) || (runtimeHint && runtimeHint !== "docker")) return null;
      const tagged = /[:@]/.test(identifier.split("/").pop() ?? "");
      return `docker run -i --rm ${identifier}${!tagged && version ? `:${version}` : ""}`;
    }
    case "nuget":
      if (!PLAIN_NAME.test(identifier) || (runtimeHint && runtimeHint !== "dnx")) return null;
      return `dnx ${identifier}${version ? `@${version}` : ""} --yes`;
    default:
      return null;
  }
}

/** The best icon a server lists: HTTPS, and a picture the icon route can draw (not SVG). */
function pickIcon(icons: unknown[]): string | null {
  let best: { url: string; size: number } | null = null;
  for (const raw of icons) {
    const icon = obj(raw);
    const url = httpsUrl(str(icon?.src));
    if (!icon || !url) continue;
    const type = str(icon.mimeType)?.toLowerCase() ?? "";
    if (type.includes("svg") || /\.svgz?$/i.test(new URL(url).pathname)) continue;
    const size = Math.max(
      0,
      ...arr(icon.sizes).map((s) => Number(/^(\d+)x\d+$/.exec(str(s) ?? "")?.[1] ?? 0)),
    );
    // 128 px or a little more draws best; anything is better than nothing.
    const score = size === 0 ? 1 : size >= 96 && size <= 512 ? 10_000 - size : size;
    if (!best || score > best.size) best = { url, size: score };
  }
  return best?.url ?? null;
}

function httpsUrl(value: string | null): string | null {
  if (!value || value.length > 2_000) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function hostname(value: string): string | null {
  try {
    return new URL(value).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** Text from the registry, on one line, without control characters, at most `max` long. */
export function clean(value: string, max: number): string {
  const text = value
    // Control characters, invisible format characters (soft hyphen, bidi marks, zero-width
    // and word-joiner characters: Unicode's Cf class), and line separators become a space.
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

async function readCapped(response: Response, max: number): Promise<string | null> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > max) {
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
