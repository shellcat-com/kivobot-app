import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AppGatewayError, guardedFetch } from "@kivobot/app-gateway";
import type { AppLogo } from "@kivobot/app-gateway/catalog";
import { type Logger, silentLogger } from "@kivobot/core/ports";
import { featuresOf, hostSystem } from "@kivobot/engine-kit/platform";
import { glyphTile } from "./app-glyphs";

// GET /app-icons/:appId (UI round 1, T29): an app's real logo.
// - A brand glyph from simple-icons, drawn as an SVG tile.
// - A site's own icon: apple-touch-icon, then the largest <link rel="icon">, then
//   /favicon.ico. Fetched once by the daemon, never by the browser. Each file is capped at
//   256 KB and 2048 px a side, must look like an image, and is redrawn by sips as a 96 px
//   PNG, so the browser never gets bytes straight from another site. The page shows it
//   inside the tile with a margin.
// - One icon file a custom connector's MCP registry entry names (M2, T45), fetched and
//   redrawn the same way, then its website's icon when the file cannot be drawn.
// - A Mac app's icon, read from the installed app and turned into a 128 px PNG by sips.
// The PNGs are kept in <data>/app-icons/. A failure answers 404, so the page keeps its letter
// tile, and is tried again after FAILURE_RETRY_MS, or NETWORK_RETRY_MS when the network failed.

export const ICON_MAX_BYTES = 256 * 1024;
/** The widest or tallest picture sips is asked to draw. */
export const ICON_MAX_PIXELS = 2048;
/** How much of a home page is read while looking for its icon links. */
export const PAGE_MAX_BYTES = 1024 * 1024;
/** One fetch, from the address check's DNS lookup to the last byte. */
export const FETCH_TIMEOUT_MS = 8_000;
/** The whole lookup for one site: its page and every icon tried. */
export const LOOKUP_TIMEOUT_MS = 20_000;
/** Icon links tried from a page, before /favicon.ico. */
export const PAGE_ICONS_MAX = 4;
export const FAILURE_RETRY_MS = 10 * 60 * 1000;
/** The wait after a network error, which often clears soon. */
export const NETWORK_RETRY_MS = 60 * 1000;
/** A site's icon is smaller than the tile, and the page centres it with a margin. */
export const SITE_ICON_SIZE = 96;
const TILE_SIZE = 128;
const REDIRECTS = [301, 302, 303, 307, 308];
const REDIRECTS_MAX = 5;

/** Some sites send a script-only page to an unknown client, so this reads like a browser. */
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) KivoBot";

export interface CommandResult {
  code: number;
  stdout: string;
}

export interface AppIconRouteOptions {
  dataDir: string;
  /** The logo source for an app id, or null when it has none. */
  logoFor(appId: string): AppLogo | null;
  /**
   * The fetch under the custom rule (private addresses allowed) or the public-only rule.
   * Default: the gateway's address rules. The route asks for the custom one only for a
   * custom connector's own host.
   */
  fetchFor?(custom: boolean): typeof fetch;
  /** Runs a command (sips, plutil). Default: Bun.spawn. */
  run?(argv: string[]): Promise<CommandResult>;
  /** The Node platform name. Default: process.platform. Off macOS only glyph tiles are drawn. */
  platform?: string;
  now?(): number;
  log?: Logger;
  /** Tests only: shorter waits than FETCH_TIMEOUT_MS and LOOKUP_TIMEOUT_MS. */
  fetchTimeoutMs?: number;
  lookupTimeoutMs?: number;
}

export interface AppIconRoute {
  handle(appId: string): Promise<Response>;
}

const APP_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** How making an icon ended. "network" is a failure that is tried again sooner. */
type Made = "ok" | "none" | "network";

export function createAppIconRoute(options: AppIconRouteOptions): AppIconRoute {
  const dir = join(options.dataDir, "app-icons");
  const now = options.now ?? Date.now;
  const log = options.log ?? silentLogger;
  const run = options.run ?? runCommand;
  const redraws = featuresOf(hostSystem(options.platform)).iconRedraw;
  const fetchFor =
    options.fetchFor ?? ((custom: boolean) => guardedFetch(custom ? "custom" : "app"));
  const fetchTimeoutMs = options.fetchTimeoutMs ?? FETCH_TIMEOUT_MS;
  const lookupTimeoutMs = options.lookupTimeoutMs ?? LOOKUP_TIMEOUT_MS;
  /** When a failed key may be tried again. */
  const retryAt = new Map<string, number>();
  const pending = new Map<string, Promise<string | null>>();

  /** Makes the cached PNG once. Calls for the same key share one attempt. */
  function cached(key: string, make: (out: string) => Promise<Made>): Promise<string | null> {
    const file = join(dir, `${key}.png`);
    if (existsSync(file)) return Promise.resolve(file);
    const retry = retryAt.get(key);
    if (retry !== undefined && now() < retry) return Promise.resolve(null);
    const running = pending.get(key);
    if (running) return running;
    const attempt = (async () => {
      mkdirSync(dir, { recursive: true });
      const tmp = join(dir, `.${key}-${randomBytes(6).toString("hex")}.png`);
      let made: Made = "none";
      try {
        made = await make(tmp);
        if (made === "ok") {
          renameSync(tmp, file);
          retryAt.delete(key);
          return file;
        }
      } catch (error) {
        log.warn("app_icon.failed", { key, message: String(error) });
      } finally {
        rmSync(tmp, { force: true });
      }
      retryAt.set(key, now() + (made === "network" ? NETWORK_RETRY_MS : FAILURE_RETRY_MS));
      return null;
    })().finally(() => pending.delete(key));
    pending.set(key, attempt);
    return attempt;
  }

  const { draw, siteLookup, siteIcon } = siteIconSteps({
    run,
    fetchFor,
    fetchTimeoutMs,
    lookupTimeoutMs,
  });

  /** One icon file at a public address, then the fallback site's own icon. */
  async function iconFile(url: string, fallback: string | null, out: string): Promise<Made> {
    const { lookup, network } = siteLookup(null, false);
    const bytes = await fetchIcon(lookup, url);
    if (bytes && (await draw(bytes, out))) return "ok";
    if (fallback) return siteIcon(fallback, false, out);
    return network() ? "network" : "none";
  }

  async function macIcon(appPath: string, out: string): Promise<Made> {
    const icns = await macIconFile(run, appPath);
    if (!icns) return "none";
    const result = await run([
      "sips",
      "-s",
      "format",
      "png",
      "--resampleHeightWidthMax",
      String(TILE_SIZE),
      icns,
      "--out",
      out,
    ]);
    return result.code === 0 && isPng(out) ? "ok" : "none";
  }

  return {
    async handle(appId) {
      if (!APP_ID.test(appId)) return notFound();
      const logo = options.logoFor(appId);
      if (!logo) return notFound();
      if (logo.kind === "glyph") {
        const svg = glyphTile(logo.slug);
        return svg ? found(svg, "image/svg+xml") : notFound();
      }
      // Off a Mac there is no sips to redraw an icon, so nothing is fetched and the page keeps
      // the letter tile (T55).
      if (!redraws) return notFound();
      // The cached file can go away between the check and the read. That is a cache miss,
      // so the icon is made once more.
      for (let tries = 0; tries < 2; tries++) {
        const file =
          logo.kind === "mac"
            ? await cached(`mac-${appId}`, (out) => macIcon(logo.path, out))
            : logo.kind === "icon"
              ? await cached(`icon-${hashOf(logo.url)}`, (out) =>
                  iconFile(logo.url, logo.fallbackDomain, out),
                )
              : await cached(`site-${logo.domain.replace(/[^a-z0-9.-]/g, "_")}`, (out) =>
                  siteIcon(logo.domain, logo.custom, out),
                );
        if (!file) break;
        try {
          return found(new Uint8Array(readFileSync(file)), "image/png");
        } catch (error) {
          log.warn("app_icon.cache_read_failed", { appId, message: String(error) });
        }
      }
      return notFound();
    },
  };
}

interface SiteIconContext {
  run: NonNullable<AppIconRouteOptions["run"]>;
  fetchFor(custom: boolean): typeof fetch;
  fetchTimeoutMs: number;
  lookupTimeoutMs: number;
}

/** The steps that find and draw a site's own icon, shared by the route and lookupSiteIcon. */
function siteIconSteps(ctx: SiteIconContext) {
  const { run, fetchFor, fetchTimeoutMs, lookupTimeoutMs } = ctx;

  /** Draws fetched icon bytes into `out`. */
  async function draw(bytes: Uint8Array, out: string): Promise<boolean> {
    const raw = `${out}.src`;
    try {
      writeFileSync(raw, bytes);
      return await drawSiteIcon(run, raw, out);
    } finally {
      rmSync(raw, { force: true });
    }
  }

  /**
   * Fetching for one site's icon: who may be fetched, and for how long. Only `domain`, a
   * custom connector's own host when `custom`, may be on a private network.
   */
  function siteLookup(
    domain: string | null,
    custom: boolean,
  ): { lookup: SiteLookup; network: () => boolean } {
    const endsAt = Date.now() + lookupTimeoutMs;
    let network = false;
    const lookup: SiteLookup = {
      async get(href, accept, signal) {
        let url = new URL(href);
        for (let hops = 0; ; hops++) {
          // Only the connector's own host may be on a private network. A page or a redirect
          // that names another host is held to the public-only rule.
          const get = fetchFor(custom && url.hostname === domain);
          const response = await get(url.href, {
            headers: { "user-agent": USER_AGENT, accept },
            redirect: "manual",
            signal,
          });
          const location = response.headers.get("location");
          if (!REDIRECTS.includes(response.status) || !location || hops >= REDIRECTS_MAX) {
            return { response, url };
          }
          await response.body?.cancel().catch(() => {});
          url = new URL(location, url);
        }
      },
      async attempt(work) {
        try {
          return await within(Math.min(fetchTimeoutMs, endsAt - Date.now()), work);
        } catch (error) {
          // A refused address is final. Anything else (no DNS, no route, too slow) may pass.
          if (!(error instanceof AppGatewayError && error.code === "invalid")) network = true;
          return null;
        }
      },
    };
    return { lookup, network: () => network };
  }

  async function siteIcon(domain: string, custom: boolean, out: string): Promise<Made> {
    const endsAt = Date.now() + lookupTimeoutMs;
    const { lookup, network } = siteLookup(domain, custom);
    const base = new URL(`https://${domain}/`);
    const named = [...new Set(await pageIcons(lookup, base))].slice(0, PAGE_ICONS_MAX);
    for (const href of new Set([...named, new URL("/favicon.ico", base).href])) {
      if (Date.now() >= endsAt) break;
      const bytes = await fetchIcon(lookup, href);
      if (bytes && (await draw(bytes, out))) return "ok";
    }
    return network() ? "network" : "none";
  }

  return { draw, siteLookup, siteIcon };
}

export interface SiteIconLookupOptions {
  /** The fetch under the public-only rule. Default: the gateway's. */
  fetch?: typeof fetch;
  /** Runs sips. Default: Bun.spawn. */
  run?(argv: string[]): Promise<CommandResult>;
  fetchTimeoutMs?: number;
  lookupTimeoutMs?: number;
}

/**
 * A public site's own icon, found as the app tiles find one (M2, T52, for /site-icons): its
 * apple-touch-icon, its largest icon link, then /favicon.ico, redrawn by sips as a 96 px PNG
 * into `out`. Every address, redirects too, is held to the public-only rule. "network" is a
 * failure that may pass, such as no DNS or a timeout.
 */
export function lookupSiteIcon(
  domain: string,
  out: string,
  options: SiteIconLookupOptions = {},
): Promise<"ok" | "none" | "network"> {
  const publicFetch = options.fetch ?? guardedFetch("app");
  return siteIconSteps({
    run: options.run ?? runCommand,
    fetchFor: () => publicFetch,
    fetchTimeoutMs: options.fetchTimeoutMs ?? FETCH_TIMEOUT_MS,
    lookupTimeoutMs: options.lookupTimeoutMs ?? LOOKUP_TIMEOUT_MS,
  }).siteIcon(domain, false, out);
}

function hashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** One site's lookup: who may be fetched, and for how long. */
interface SiteLookup {
  /** Fetches an address and follows its redirects, each host under its own address rule. */
  get(href: string, accept: string, signal: AbortSignal): Promise<{ response: Response; url: URL }>;
  /** Runs one try under the per-try timeout and what is left of the lookup. Null on failure. */
  attempt<T>(work: (signal: AbortSignal) => Promise<T | null>): Promise<T | null>;
}

/**
 * Runs `work` with a signal that aborts after `ms`, and gives up at `ms` even when `work`
 * does not watch the signal, as a DNS lookup does not.
 */
async function within<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (ms <= 0) throw new Error("timed out");
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("timed out"));
    }, ms);
  });
  const job = work(controller.signal);
  // After a timeout nobody waits for the job, so its late failure is dropped here.
  job.catch(() => {});
  try {
    return await Promise.race([job, late]);
  } finally {
    clearTimeout(timer);
  }
}

function found(body: string | Uint8Array<ArrayBuffer>, type: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": type,
      "cache-control": "private, max-age=86400",
      // A tile is an image. Opened as a page, it may not run or load anything.
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
}

function notFound(): Response {
  return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
}

// ---------- Site icons ----------

interface IconLink {
  href: string;
  touch: boolean;
  size: number;
}

/**
 * The icon addresses a home page names: apple-touch-icon first, then rel="icon", each
 * largest first. SVG icons are skipped, since they are drawn by sips as PNG.
 */
export function iconLinks(html: string, base: URL): string[] {
  const links: IconLink[] = [];
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    const rel = (attrs.rel ?? "").toLowerCase().split(/\s+/);
    const touch = rel.includes("apple-touch-icon") || rel.includes("apple-touch-icon-precomposed");
    if (!touch && !rel.includes("icon")) continue;
    if (!attrs.href || attrs.type?.toLowerCase().includes("svg")) continue;
    let href: URL;
    try {
      href = new URL(attrs.href, base);
    } catch {
      continue;
    }
    if (href.protocol !== "https:" || /\.svgz?$/i.test(href.pathname)) continue;
    links.push({ href: href.href, touch, size: largestSize(attrs.sizes) });
  }
  links.sort((a, b) => Number(b.touch) - Number(a.touch) || b.size - a.size);
  return links.map((l) => l.href);
}

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    const name = m[1]?.toLowerCase();
    if (name) out[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&#x2F;/gi, "/")
    .replace(/&#47;/g, "/");
}

/** "16x16 32x32" gives 32. No sizes counts as 0, so a sized icon wins. */
function largestSize(sizes: string | undefined): number {
  let best = 0;
  for (const part of (sizes ?? "").split(/\s+/)) {
    const m = /^(\d+)x(\d+)$/i.exec(part);
    if (m) best = Math.max(best, Number(m[1]));
  }
  return best;
}

async function pageIcons(lookup: SiteLookup, base: URL): Promise<string[]> {
  const links = await lookup.attempt(async (signal) => {
    const { response, url } = await lookup.get(base.href, "text/html", signal);
    // A refused page (Canva answers 403) can still name its icons, so the status is not checked.
    if (!(response.headers.get("content-type") ?? "").includes("html")) {
      await response.body?.cancel().catch(() => {});
      return [];
    }
    const bytes = await readCapped(response, PAGE_MAX_BYTES, { stopAt: "</head>" });
    const html = new TextDecoder().decode(bytes ?? new Uint8Array());
    return iconLinks(html, url);
  });
  return links ?? [];
}

function fetchIcon(lookup: SiteLookup, href: string): Promise<Uint8Array | null> {
  return lookup.attempt(async (signal) => {
    const { response } = await lookup.get(href, "image/*", signal);
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > ICON_MAX_BYTES) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    const bytes = await readCapped(response, ICON_MAX_BYTES);
    return bytes && isImage(bytes) && fitsPixels(bytes) ? bytes : null;
  });
}

/**
 * Reads a body up to `max` bytes. Over the cap: null, or with `stopAt` the bytes read so far
 * (a page is read only until its head ends).
 */
async function readCapped(
  response: Response,
  max: number,
  options: { stopAt?: string } = {},
): Promise<Uint8Array | null> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const decoder = new TextDecoder();
  let tail = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return options.stopAt ? concatBytes(chunks) : null;
    }
    chunks.push(value);
    if (options.stopAt) {
      tail = (tail + decoder.decode(value, { stream: true })).slice(-4096);
      if (tail.toLowerCase().includes(options.stopAt)) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
  }
  return concatBytes(chunks);
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/** PNG, ICO, JPEG, GIF, or WebP, by the first bytes. Anything else is not drawn. */
export function isImage(bytes: Uint8Array): boolean {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  return (
    starts(0x89, 0x50, 0x4e, 0x47) ||
    starts(0x00, 0x00, 0x01, 0x00) ||
    starts(0xff, 0xd8, 0xff) ||
    starts(0x47, 0x49, 0x46, 0x38) ||
    (starts(0x52, 0x49, 0x46, 0x46) &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50)
  );
}

export interface PixelSize {
  width: number;
  height: number;
}

/**
 * The width and height a PNG, GIF, JPEG, WebP, or ICO file states in its header, or null
 * when the header cannot be read. An ICO gives its largest picture.
 */
export function imageSize(bytes: Uint8Array): PixelSize | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const length = bytes.byteLength;
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (length < 12) return null;

  if (bytes[0] === 0x89 && tag(1) === "PNG\r") {
    // Signature (8), chunk length (4), "IHDR" (4), width (4), height (4).
    if (length < 24 || tag(12) !== "IHDR") return null;
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (tag(0) === "GIF8") {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpegSize(view);
  if (tag(0) === "RIFF" && tag(8) === "WEBP") {
    if (length < 30) return null;
    const kind = tag(12);
    if (kind === "VP8X") {
      const side = (at: number) => 1 + (view.getUint16(at, true) | (view.getUint8(at + 2) << 16));
      return { width: side(24), height: side(27) };
    }
    if (kind === "VP8L") {
      if (bytes[20] !== 0x2f) return null;
      const bits = view.getUint32(21, true);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
    if (kind === "VP8 ") {
      return {
        width: view.getUint16(26, true) & 0x3fff,
        height: view.getUint16(28, true) & 0x3fff,
      };
    }
    return null;
  }
  if (view.getUint32(0) === 0x00000100) return icoSize(bytes, view);
  return null;
}

/** A JPEG's size is in its frame header, after the segments that come first. */
function jpegSize(view: DataView): PixelSize | null {
  let at = 2;
  while (at + 4 <= view.byteLength) {
    if (view.getUint8(at) !== 0xff) return null;
    const marker = view.getUint8(at + 1);
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    // The picture's data or its end, with no frame header before it.
    if (marker === 0xd9 || marker === 0xda) return null;
    const frame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (frame) {
      if (at + 9 > view.byteLength) return null;
      return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
    }
    const segment = view.getUint16(at + 2);
    if (segment < 2) return null;
    at += 2 + segment;
  }
  return null;
}

/**
 * An ICO lists its pictures with one byte a side, so each picture's own PNG or bitmap
 * header is read as well, where the file holds it.
 */
function icoSize(bytes: Uint8Array, view: DataView): PixelSize | null {
  const count = view.getUint16(4, true);
  if (count === 0 || bytes.byteLength < 6 + count * 16) return null;
  const size = { width: 0, height: 0 };
  const grow = (width: number, height: number) => {
    size.width = Math.max(size.width, width);
    size.height = Math.max(size.height, height);
  };
  for (let i = 0; i < count; i++) {
    const entry = 6 + i * 16;
    grow(view.getUint8(entry) || 256, view.getUint8(entry + 1) || 256);
    const offset = view.getUint32(entry + 12, true);
    if (offset + 24 > bytes.byteLength) continue;
    if (view.getUint32(offset) === 0x89504e47) {
      const inner = imageSize(bytes.subarray(offset));
      if (!inner) return null;
      grow(inner.width, inner.height);
    } else if (view.getUint32(offset, true) === 40) {
      // A bitmap header. Its height counts the picture and its mask.
      grow(
        Math.abs(view.getInt32(offset + 4, true)),
        Math.abs(view.getInt32(offset + 8, true)) / 2,
      );
    }
  }
  return size;
}

/** True when the file states a size, and no side is over ICON_MAX_PIXELS. */
function fitsPixels(bytes: Uint8Array): boolean {
  const size = imageSize(bytes);
  if (!size || size.width < 1 || size.height < 1) return false;
  return size.width <= ICON_MAX_PIXELS && size.height <= ICON_MAX_PIXELS;
}

function isPng(file: string): boolean {
  try {
    const head = readFileSync(file).subarray(0, 4);
    return head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
  } catch {
    return false;
  }
}

/**
 * A site's icon as a PNG, 96 px on its longer side. sips adds no border here: its padding
 * is black on a picture with no alpha. The page gives the icon its margin.
 */
async function drawSiteIcon(
  run: NonNullable<AppIconRouteOptions["run"]>,
  input: string,
  out: string,
): Promise<boolean> {
  const result = await run([
    "sips",
    "-s",
    "format",
    "png",
    "--resampleHeightWidthMax",
    String(SITE_ICON_SIZE),
    input,
    "--out",
    out,
  ]);
  return result.code === 0 && isPng(out);
}

// ---------- Mac icons ----------

/** The .icns file an installed app names in its Info.plist, or null. */
async function macIconFile(
  run: NonNullable<AppIconRouteOptions["run"]>,
  appPath: string,
): Promise<string | null> {
  if (!/^\/[^\0]*\.app$/.test(appPath) || !existsSync(appPath)) return null;
  const resources = join(appPath, "Contents", "Resources");
  const plist = await run([
    "plutil",
    "-extract",
    "CFBundleIconFile",
    "raw",
    "-o",
    "-",
    join(appPath, "Contents", "Info.plist"),
  ]);
  const named = plist.code === 0 ? plist.stdout.trim() : "";
  const candidates = [
    ...(named && !named.includes("/") ? [named.endsWith(".icns") ? named : `${named}.icns`] : []),
    "AppIcon.icns",
  ];
  for (const name of candidates) {
    const file = join(resources, name);
    if (existsSync(file)) return file;
  }
  return null;
}

async function runCommand(argv: string[]): Promise<CommandResult> {
  const proc = Bun.spawn(argv, { stdout: "pipe", stderr: "ignore", stdin: "ignore" });
  const timer = setTimeout(() => proc.kill(), 15_000);
  try {
    const stdout = await new Response(proc.stdout).text();
    const code = await proc.exited;
    return { code, stdout };
  } finally {
    clearTimeout(timer);
  }
}
