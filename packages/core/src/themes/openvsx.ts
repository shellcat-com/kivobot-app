import { CoreError } from "../errors";
import { listZip, readZipEntry, ZipError } from "./zip";

// Community themes from Open VSX (public, free, no account). The daemon searches the
// Themes category and reads the colour themes inside an extension's `.vsix`, all in memory.
// Only the files the extension names in `contributes.themes` are read, at most 2 MB in
// total. Each call has 15 seconds. Errors are plain words for the user.

export const OPENVSX_URL = "https://open-vsx.org";
export const OPENVSX_TIMEOUT_MS = 15_000;
/** All theme files of one extension together. */
export const THEME_FILES_MAX = 2 * 1024 * 1024;
/** The largest `.vsix` downloaded. Theme extensions are small; this stops a runaway. */
export const VSIX_MAX = 25 * 1024 * 1024;
const JSON_MAX = 2 * 1024 * 1024;
const CACHE_SIZE = 40;

export interface CommunityHit {
  /** `namespace.name`. */
  extensionId: string;
  version: string;
  name: string;
  publisher: string;
  description: string;
  downloads: number;
}

export interface ExtensionTheme {
  /** The theme's name inside the extension. */
  label: string;
  /** `vs` (light), `vs-dark`, `hc-black`, or `hc-light`. */
  uiTheme: string;
  /** The theme file's text, which may be JSON with comments. */
  text: string;
}

export interface OpenVsxDeps {
  fetch: (
    url: string,
    init?: { signal?: AbortSignal; redirect?: "manual" | "follow" | "error" },
  ) => Promise<Response>;
  baseUrl?: string;
  timeoutMs?: number;
}

const EXTENSION_ID = /^([A-Za-z0-9][A-Za-z0-9_-]{0,99})\.([A-Za-z0-9][A-Za-z0-9_.-]{0,99})$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,99}$/;

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** `./themes/a.json` inside the extension folder, or null for a path that leaves it. */
export function vsixPath(path: string): string | null {
  const parts: string[] = [];
  for (const part of path.replace(/\\/g, "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.length > 0 ? `extension/${parts.join("/")}` : null;
}

/**
 * The hosts a request may go to. open-vsx.org answers the API and sends a download on to
 * openvsx.eclipsecontent.org (checked live on 2026-11-23: a 302 from the `.vsix` address
 * there). Nothing else, HTTPS only.
 */
export const ALLOWED_HOSTS = ["open-vsx.org", "openvsx.eclipsecontent.org"];
/** How many redirects one request may follow. */
export const MAX_REDIRECTS = 3;
/** A search's preview reads skip extensions larger than this. */
export const PREVIEW_MAX = 5 * 1024 * 1024;

/** localhost, and IP addresses that point inside this Mac or its network. */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h === "0.0.0.0") return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (h.includes(":")) {
    return (
      h === "::1" ||
      h === "::" ||
      h.startsWith("fc") ||
      h.startsWith("fd") ||
      h.startsWith("fe80") ||
      h.startsWith("::ffff:")
    );
  }
  return false;
}

interface Flight {
  promise: Promise<ExtensionTheme[]>;
  controller: AbortController;
  /** Callers still waiting. A caller with no signal never leaves, so it is never stopped. */
  waiters: number;
}

function stopped(): CoreError {
  return new CoreError("internal", "The theme download was stopped.");
}

export class OpenVsxClient {
  private readonly base: string;
  private readonly baseOrigin: string;
  private readonly timeoutMs: number;
  private readonly cache = new Map<string, ExtensionTheme[]>();
  private readonly flights = new Map<string, Flight>();

  constructor(private readonly deps: OpenVsxDeps) {
    this.base = (deps.baseUrl ?? OPENVSX_URL).replace(/\/+$/, "");
    this.baseOrigin = new URL(this.base).origin;
    this.timeoutMs = deps.timeoutMs ?? OPENVSX_TIMEOUT_MS;
  }

  /**
   * True for an address a request may go to: the configured Open VSX itself, or an HTTPS
   * address on ALLOWED_HOSTS that is not private. (A test's fake Open VSX is the configured
   * one, and only in dev mode.)
   */
  allowed(url: URL): boolean {
    if (url.origin === this.baseOrigin) return true;
    return (
      url.protocol === "https:" &&
      ALLOWED_HOSTS.includes(url.hostname.toLowerCase()) &&
      !isPrivateHost(url.hostname) &&
      (url.port === "" || url.port === "443")
    );
  }

  /** Theme extensions that match `query`, most downloaded first. An empty query lists the top. */
  async search(query: string, size = 24): Promise<CommunityHit[]> {
    const params = new URLSearchParams({
      category: "Themes",
      size: String(size),
      sortBy: "downloadCount",
      sortOrder: "desc",
    });
    if (query.trim() !== "") params.set("query", query.trim());
    const signal = AbortSignal.timeout(this.timeoutMs);
    const body = await this.json(`${this.base}/api/-/search?${params}`, signal);
    const list = Array.isArray((body as { extensions?: unknown }).extensions)
      ? ((body as { extensions: unknown[] }).extensions as Record<string, unknown>[])
      : [];
    const hits: CommunityHit[] = [];
    for (const e of list) {
      const namespace = asString(e.namespace);
      const name = asString(e.name);
      const version = asString(e.version);
      const extensionId = `${namespace}.${name}`;
      if (!EXTENSION_ID.test(extensionId) || !VERSION.test(version)) continue;
      if (e.deprecated === true) continue;
      hits.push({
        extensionId,
        version,
        name: asString(e.displayName) || name,
        publisher: namespace,
        description: asString(e.description),
        downloads: Math.max(0, Math.floor(Number(e.downloadCount) || 0)),
      });
    }
    return hits;
  }

  /**
   * The colour themes inside one version of an extension. Kept for the next call. Callers
   * asking for the same one at once share one download. With `signal`, a caller can stop
   * waiting; the download stops when every caller has. `maxBytes` caps the `.vsix`.
   */
  async themes(
    extensionId: string,
    version: string,
    options: { signal?: AbortSignal; maxBytes?: number } = {},
  ): Promise<ExtensionTheme[]> {
    const id = EXTENSION_ID.exec(extensionId);
    if (!id || !VERSION.test(version)) {
      throw new CoreError("invalid", "That is not an Open VSX extension name.");
    }
    const key = `${extensionId}@${version}`;
    const cached = this.cache.get(key);
    if (cached) {
      // Most recently used goes last, so the oldest is dropped first.
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }
    const max = options.maxBytes ?? VSIX_MAX;
    const flightKey = `${key}#${max}`;
    let flight = this.flights.get(flightKey);
    if (!flight) {
      const controller = new AbortController();
      const promise = this.download(id[1] ?? "", id[2] ?? "", version, max, controller.signal)
        .then((themes) => {
          this.cache.set(key, themes);
          if (this.cache.size > CACHE_SIZE) {
            const oldest = this.cache.keys().next().value;
            if (oldest !== undefined) this.cache.delete(oldest);
          }
          return themes;
        })
        .finally(() => this.flights.delete(flightKey));
      // A flight nobody waits for any more must not report an unhandled rejection.
      promise.catch(() => {});
      flight = { promise, controller, waiters: 0 };
      this.flights.set(flightKey, flight);
    }
    flight.waiters++;
    const signal = options.signal;
    if (!signal) return flight.promise;
    const current = flight;
    const leave = () => {
      current.waiters--;
      if (current.waiters <= 0) current.controller.abort();
    };
    if (signal.aborted) {
      leave();
      throw stopped();
    }
    return await new Promise<ExtensionTheme[]>((resolve, reject) => {
      const onAbort = () => {
        leave();
        reject(stopped());
      };
      signal.addEventListener("abort", onAbort, { once: true });
      current.promise.then(
        (v) => {
          signal.removeEventListener("abort", onAbort);
          resolve(v);
        },
        (e) => {
          signal.removeEventListener("abort", onAbort);
          reject(e);
        },
      );
    });
  }

  /** Downloads in flight now, for tests. */
  get inFlight(): number {
    return this.flights.size;
  }

  private async download(
    namespace: string,
    name: string,
    version: string,
    max: number,
    stop: AbortSignal,
  ): Promise<ExtensionTheme[]> {
    const signal = AbortSignal.any([stop, AbortSignal.timeout(this.timeoutMs)]);
    const meta = (await this.json(
      `${this.base}/api/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/${encodeURIComponent(version)}`,
      signal,
    )) as { files?: { download?: unknown } };
    const download = asString(meta.files?.download);
    let url: URL | null = null;
    try {
      url = download ? new URL(download, this.base) : null;
    } catch {
      url = null;
    }
    if (!url || !this.allowed(url)) {
      throw new CoreError("internal", "Open VSX did not give a download for this theme.");
    }
    const zip = await this.bytes(url.toString(), signal, max);
    return readThemes(zip);
  }

  /** One request. Redirects are followed by hand, at most three, each to an allowed host. */
  private async get(start: string, signal: AbortSignal): Promise<Response> {
    let url = new URL(start);
    for (let hop = 0; ; hop++) {
      if (!this.allowed(url)) {
        throw new CoreError("internal", "Open VSX sent the request somewhere it may not go.");
      }
      let res: Response;
      try {
        res = await this.deps.fetch(url.toString(), { signal, redirect: "manual" });
      } catch {
        if (signal.aborted) {
          throw new CoreError("internal", "Open VSX took too long to answer. Try again.");
        }
        throw new CoreError(
          "internal",
          "Can't reach Open VSX. Check your internet connection and try again.",
        );
      }
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        await res.body?.cancel().catch(() => {});
        if (!location || hop >= MAX_REDIRECTS) {
          throw new CoreError("internal", "Open VSX sent too many redirects.");
        }
        url = new URL(location, url);
        continue;
      }
      if (res.status === 404) {
        throw new CoreError("not_found", "That theme was not found on Open VSX.");
      }
      if (!res.ok) {
        throw new CoreError(
          "internal",
          `Open VSX answered with an error (${res.status}). Try again later.`,
        );
      }
      return res;
    }
  }

  private async json(url: string, signal: AbortSignal): Promise<unknown> {
    const bytes = await this.bytes(url, signal, JSON_MAX);
    try {
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new CoreError("internal", "Open VSX sent an answer that could not be read.");
    }
  }

  private async bytes(url: string, signal: AbortSignal, max: number): Promise<Uint8Array> {
    const res = await this.get(url, signal);
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > max) {
      await res.body?.cancel().catch(() => {});
      throw tooLarge();
    }
    if (!res.body) {
      // No stream to count as it arrives, so the size is checked once it is all here.
      const all = new Uint8Array(await res.arrayBuffer());
      if (all.byteLength > max) throw tooLarge();
      return all;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > max) {
          await reader.cancel();
          throw tooLarge();
        }
        chunks.push(value);
      }
    } catch (error) {
      if (error instanceof CoreError) throw error;
      throw new CoreError(
        "internal",
        signal.aborted
          ? "Open VSX took too long to answer. Try again."
          : "The download from Open VSX stopped part way. Try again.",
      );
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) {
      out.set(chunk, at);
      at += chunk.byteLength;
    }
    return out;
  }
}

function tooLarge(): CoreError {
  return new CoreError("invalid", "This extension is too large to read as a theme.");
}

/** The themes a `.vsix` names in `contributes.themes`. Nothing else in it is read. */
export function readThemes(zip: Uint8Array): ExtensionTheme[] {
  try {
    const entries = listZip(zip);
    const manifest = entries.get("extension/package.json");
    if (!manifest) throw new CoreError("invalid", "This download has no extension manifest.");
    const decoder = new TextDecoder();
    let pkg: { contributes?: { themes?: unknown } };
    try {
      pkg = JSON.parse(decoder.decode(readZipEntry(zip, manifest, JSON_MAX)));
    } catch (error) {
      if (error instanceof ZipError) throw error;
      throw new CoreError("invalid", "This extension's manifest could not be read.");
    }
    const listed = Array.isArray(pkg.contributes?.themes)
      ? (pkg.contributes.themes as Record<string, unknown>[])
      : [];
    const out: ExtensionTheme[] = [];
    let budget = THEME_FILES_MAX;
    for (const theme of listed) {
      const path = vsixPath(asString(theme.path));
      const entry = path ? entries.get(path) : undefined;
      if (!entry) continue;
      if (entry.size > budget) {
        throw new CoreError(
          "invalid",
          "This extension's theme files are larger than 2 MB, so it can't be added.",
        );
      }
      budget -= entry.size;
      const text = decoder.decode(readZipEntry(zip, entry, entry.size));
      const label = asString(theme.label) || asString(theme.id) || path?.split("/").pop() || "";
      out.push({ label: label.slice(0, 200), uiTheme: asString(theme.uiTheme), text });
    }
    if (out.length === 0) throw new CoreError("invalid", "This extension has no colour themes.");
    return out;
  } catch (error) {
    if (error instanceof CoreError) throw error;
    if (error instanceof ZipError) throw new CoreError("invalid", error.message);
    throw new CoreError("internal", "This extension could not be read.");
  }
}
