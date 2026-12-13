import { createHash, timingSafeEqual } from "node:crypto";
import { randomToken } from "../tokens";

// Local access (master plan 7.1). The daemon prints a one-time key in its launch address.
// The web app trades it for an HttpOnly, SameSite=Strict cookie. The WebSocket upgrade
// needs that cookie, an Origin equal to the daemon's own, and a Host of 127.0.0.1:<port>
// or localhost:<port>. The Host check runs on every request, which blocks DNS rebinding.
//
// Sessions outlive a daemon restart, so an open tab keeps working (master plan 17). The
// meta table keeps the SHA-256 hash of each session cookie with its expiry. The raw cookie
// is never stored.

export const SESSION_COOKIE = "kivobot_session";
/** The meta key that holds the session hashes. */
export const SESSIONS_KEY = "web_sessions";
/** How long a session lasts after sign-in. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Where session hashes are kept: the store's meta table. */
export interface SessionKeeper {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export interface LocalAuthOptions {
  devOrigins?: readonly string[];
  sessions: SessionKeeper;
  now?: () => number;
}

/** The hash stored for a session cookie value. */
export function sessionHash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export class LocalAuth {
  /** Each launch key with when it stops working, or null for never. */
  private launchKeys = new Map<string, number | null>();
  private readonly hosts: Set<string>;
  private readonly origins: Set<string>;
  private readonly sessions: SessionKeeper;
  private readonly now: () => number;

  constructor(port: number, options: LocalAuthOptions) {
    this.hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
    this.origins = new Set([
      `http://127.0.0.1:${port}`,
      `http://localhost:${port}`,
      ...(options.devOrigins ?? []),
    ]);
    this.sessions = options.sessions;
    this.now = options.now ?? Date.now;
  }

  /** A new one-time key. Each works once, and only for `ttlMs` when that is given. */
  issueLaunchKey(ttlMs?: number): string {
    const key = randomToken();
    this.launchKeys.set(key, ttlMs === undefined ? null : this.now() + ttlMs);
    return key;
  }

  /**
   * Trades a launch key for a session cookie value, or null when the key is wrong, used, or
   * expired.
   */
  exchange(key: string): string | null {
    const now = this.now();
    for (const [candidate, expiresAt] of this.launchKeys) {
      if (expiresAt !== null && expiresAt <= now) this.launchKeys.delete(candidate);
    }
    for (const candidate of this.launchKeys.keys()) {
      if (safeEqual(candidate, key)) {
        this.launchKeys.delete(candidate);
        const session = randomToken();
        const known = this.liveSessions(now);
        known[sessionHash(session)] = new Date(now + SESSION_TTL_MS).toISOString();
        this.sessions.set(SESSIONS_KEY, JSON.stringify(known));
        return session;
      }
    }
    return null;
  }

  hostOk(req: Request): boolean {
    const host = req.headers.get("host");
    return host !== null && this.hosts.has(host.toLowerCase());
  }

  originOk(req: Request): boolean {
    const origin = req.headers.get("origin");
    return origin !== null && this.origins.has(origin);
  }

  /** True when the request carries a session cookie that was issued and has not expired. */
  sessionOk(req: Request): boolean {
    const value = readCookie(req.headers.get("cookie"), SESSION_COOKIE);
    if (value === null || value.length === 0) return false;
    const now = this.now();
    const stored = this.stored();
    const live = this.liveSessions(now, stored);
    if (Object.keys(live).length !== Object.keys(stored).length) {
      this.sessions.set(SESSIONS_KEY, JSON.stringify(live));
    }
    return Object.hasOwn(live, sessionHash(value));
  }

  sessionCookie(value: string): string {
    const maxAge = Math.floor(SESSION_TTL_MS / 1000);
    return `${SESSION_COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
  }

  private stored(): Record<string, string> {
    try {
      const value = JSON.parse(this.sessions.get(SESSIONS_KEY) ?? "{}") as unknown;
      return typeof value === "object" && value !== null ? (value as Record<string, string>) : {};
    } catch {
      return {};
    }
  }

  /** The stored sessions that have not expired. */
  private liveSessions(now: number, stored = this.stored()): Record<string, string> {
    return Object.fromEntries(
      Object.entries(stored).filter(([, expiresAt]) => Date.parse(expiresAt) > now),
    );
  }
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
