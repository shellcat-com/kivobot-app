import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import { type Logger, silentLogger } from "@kivobot/core/ports";
import { featuresOf, hostSystem } from "@kivobot/engine-kit/platform";
import type { Hono } from "hono";
import { FAILURE_RETRY_MS, lookupSiteIcon, NETWORK_RETRY_MS } from "./app-icons";
import type { LocalAuth } from "./auth";

// GET /site-icons/:host (M2, T52): the icon of a site a bot used as a source, for the chips
// under a reply. It needs the session cookie, so another site cannot make the daemon fetch.
// Only public hosts: a name that is an IP address, has no dot, or ends in a local suffix is
// refused before anything is fetched, and every fetch (redirects too) goes through the
// gateway's public-only rule, which refuses a name that resolves to a private address. The
// icon is found as the app tiles find one and redrawn by sips as a 96 px PNG, so the browser
// never gets bytes straight from another site. PNGs are kept in <data>/site-icons/ for
// CACHE_MS. After that the icon is fetched again, and the old one is kept if that fails. A
// failure answers 404, so the chip keeps its letter tile. The folder holds at most
// MAX_ICON_FILES icons and the list of failed hosts at most MAX_RETRY_HOSTS; the oldest go
// first. The web app asks only for hosts a web tool of the run fetched a page from.

export const CACHE_MS = 7 * 24 * 60 * 60 * 1000;

/** The most icons kept in <data>/site-icons/. When there are more, the oldest go. */
export const MAX_ICON_FILES = 500;
/** The most hosts remembered as failed. When there are more, the oldest go. */
export const MAX_RETRY_HOSTS = 1_000;

/** Names that never point at a public site. */
const LOCAL_SUFFIXES = [
  ".localhost",
  ".local",
  ".localdomain",
  ".internal",
  ".intranet",
  ".lan",
  ".home",
  ".corp",
  ".home.arpa",
  ".arpa",
  ".test",
  ".invalid",
  ".example",
];

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/**
 * The host as the cache names it, or null when it is not a public host name: lower case, at
 * most 253 characters, at least two labels of letters, digits, and inner hyphens, not an IP
 * address, and not a local name.
 */
export function publicHost(raw: string): string | null {
  const host = raw.trim().toLowerCase().replace(/\.$/, "");
  if (host.length === 0 || host.length > 253) return null;
  if (isIP(host) !== 0 || host.startsWith("[")) return null;
  const labels = host.split(".");
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) return null;
  // An all-number last label is an address written another way, such as 0x7f.1.
  if (/^(0x)?[0-9a-f]*[0-9]$/.test(labels.at(-1) as string)) return null;
  if (host === "localhost" || LOCAL_SUFFIXES.some((s) => host.endsWith(s))) return null;
  return host;
}

export interface SiteIconRouteOptions {
  dataDir: string;
  auth: () => Pick<LocalAuth, "sessionOk"> | null;
  /** Finds and draws the icon into `out`. Default: the app tiles' site lookup. */
  lookup?(host: string, out: string): Promise<"ok" | "none" | "network">;
  /** The Node platform name. Off macOS there is no sips, so nothing is fetched. */
  platform?: string;
  now?(): number;
  log?: Logger;
  /** For tests: the caps. Default `MAX_ICON_FILES` and `MAX_RETRY_HOSTS`. */
  maxFiles?: number;
  maxRetryHosts?: number;
}

export interface SiteIconRoute {
  handle(req: Request, host: string): Promise<Response>;
}

export function createSiteIconRoute(options: SiteIconRouteOptions): SiteIconRoute {
  const dir = join(options.dataDir, "site-icons");
  const now = options.now ?? Date.now;
  const log = options.log ?? silentLogger;
  const lookup = options.lookup ?? ((host: string, out: string) => lookupSiteIcon(host, out));
  const redraws = featuresOf(hostSystem(options.platform)).iconRedraw;
  /** When a host that failed may be tried again. */
  const retryAt = new Map<string, number>();
  const pending = new Map<string, Promise<boolean>>();

  const maxFiles = options.maxFiles ?? MAX_ICON_FILES;
  const maxRetryHosts = options.maxRetryHosts ?? MAX_RETRY_HOSTS;

  /** Keeps the newest `maxFiles` icons and removes the rest, oldest first. */
  function trimFolder(): void {
    try {
      const icons = readdirSync(dir)
        .filter((name) => name.endsWith(".png") && !name.startsWith("."))
        .map((name) => {
          const path = join(dir, name);
          return { path, at: statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0 };
        });
      if (icons.length <= maxFiles) return;
      icons.sort((a, b) => a.at - b.at);
      for (const icon of icons.slice(0, icons.length - maxFiles))
        rmSync(icon.path, { force: true });
    } catch (error) {
      log.warn("site_icon.trim_failed", { message: String(error) });
    }
  }

  /** Fetches and draws the icon once; calls for the same host share one attempt. */
  function refresh(host: string, file: string): Promise<boolean> {
    const running = pending.get(host);
    if (running) return running;
    const attempt = (async () => {
      mkdirSync(dir, { recursive: true });
      const tmp = join(dir, `.${host}-${randomBytes(6).toString("hex")}.png`);
      let made: "ok" | "none" | "network" = "none";
      try {
        made = await lookup(host, tmp);
        if (made === "ok") {
          renameSync(tmp, file);
          retryAt.delete(host);
          trimFolder();
          return true;
        }
      } catch (error) {
        log.warn("site_icon.failed", { host, message: String(error) });
      } finally {
        rmSync(tmp, { force: true });
      }
      // Set again so the host moves to the end: the first entry is the oldest.
      retryAt.delete(host);
      retryAt.set(host, now() + (made === "network" ? NETWORK_RETRY_MS : FAILURE_RETRY_MS));
      while (retryAt.size > maxRetryHosts) {
        const oldest = retryAt.keys().next().value;
        if (oldest === undefined) break;
        retryAt.delete(oldest);
      }
      return false;
    })().finally(() => pending.delete(host));
    pending.set(host, attempt);
    return attempt;
  }

  /** The cached PNG's age in ms, or null when there is none. */
  function ageOf(file: string): number | null {
    try {
      return now() - statSync(file).mtimeMs;
    } catch {
      return null;
    }
  }

  return {
    async handle(req, raw) {
      if (options.auth()?.sessionOk(req) !== true)
        return new Response("Unauthorized", { status: 401 });
      const host = publicHost(raw);
      if (!host || !redraws) return notFound();
      const file = join(dir, `${host}.png`);
      const age = ageOf(file);
      const retry = retryAt.get(host);
      const mayTry = retry === undefined || now() >= retry;
      if ((age === null || age > CACHE_MS) && mayTry) await refresh(host, file);
      try {
        return found(new Uint8Array(readFileSync(file)));
      } catch {
        return notFound();
      }
    },
  };
}

export function mountSiteIconRoutes(app: Hono, options: SiteIconRouteOptions): void {
  const route = createSiteIconRoute(options);
  app.get("/site-icons/:host", (c) => route.handle(c.req.raw, c.req.param("host")));
}

function found(body: Uint8Array<ArrayBuffer>): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "image/png",
      "cache-control": "private, max-age=86400",
      "x-content-type-options": "nosniff",
      // An icon is an image. Opened as a page, it may not run or load anything.
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}

function notFound(): Response {
  return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
}
