// Pairing and TLS fingerprint validation for the KivoBot mobile companion app.
// Talks to the desktop daemon's T54 phone listener (`POST /phone/pair`, `GET /phone/info`,
// `POST /phone/forget`) using `client: "native"` so the daemon returns a bearer token that
// mobile stores in Keychain/Keystore.

export interface PairingPayload {
  host: string;
  port: number;
  code: string;
  fingerprint: string | null;
}

export interface PairedDeviceResult {
  id: string;
  name: string;
  access: "full" | "cards";
  token: string;
  fingerprint: string | null;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Normalizes a SHA-256 certificate fingerprint to uppercase colon-separated hex pairs. */
export function normalizeFingerprint(raw: string): string | null {
  const hex = raw.replace(/[^0-9a-fA-F]/g, "").toUpperCase();
  if (hex.length !== 64) return null;
  const pairs: string[] = [];
  for (let i = 0; i < 64; i += 2) {
    pairs.push(hex.slice(i, i + 2));
  }
  return pairs.join(":");
}

/** Constant-time equality check on normalized SHA-256 fingerprints. */
export function fingerprintsMatch(expected: string, actual: string): boolean {
  const a = normalizeFingerprint(expected);
  const b = normalizeFingerprint(actual);
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Checks that a host is local LAN, loopback (for dev), Tailscale (100.64.0.0/10),
 * or a `.local` / `.ts.net` local/mesh name. Blocks arbitrary public IPv4 addresses.
 */
export function isAllowedCompanionHost(host: string): boolean {
  const clean = host
    .trim()
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  if (!clean) return false;
  if (clean === "localhost" || clean === "127.0.0.1" || clean === "::1") return true;
  if (clean.endsWith(".local") || clean.endsWith(".ts.net")) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    const c = Number(v4[3]);
    const d = Number(v4[4]);
    if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (clean.startsWith("fc") || clean.startsWith("fd") || clean.startsWith("fe80:")) return true;
  return false;
}

/** Formats an origin (`https://host:port`) with IPv6 bracket handling. */
export function daemonOrigin(host: string, port: number): string {
  const bare = host.trim().replace(/^\[|\]$/g, "");
  const formatted = bare.includes(":") ? `[${bare}]` : bare;
  return `https://${formatted}:${port}`;
}

/** Formats the WebSocket URL (`wss://host:port/ws`). */
export function daemonSocketUrl(host: string, port: number): string {
  const bare = host.trim().replace(/^\[|\]$/g, "");
  const formatted = bare.includes(":") ? `[${bare}]` : bare;
  return `wss://${formatted}:${port}/ws`;
}

/**
 * Parses a QR code scanned from KivoBot Settings -> Phone.
 * Accepts:
 * - `https://192.168.1.20:47150/?code=12345678&fp=...`
 * - `kivobot://pair?host=192.168.1.20&port=47150&code=12345678&fp=...`
 * - JSON `{ host, port, code, fingerprint }`
 */
export function parsePairingQr(raw: string): PairingPayload | null {
  const text = raw.trim();
  if (!text) return null;

  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const host = typeof parsed.host === "string" ? parsed.host.trim() : "";
      const port = Number(parsed.port);
      const code = typeof parsed.code === "string" ? parsed.code.replace(/[\s-]/g, "") : "";
      const fp =
        typeof parsed.fingerprint === "string" ? normalizeFingerprint(parsed.fingerprint) : null;
      if (!isAllowedCompanionHost(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
        return null;
      }
      if (!/^\d{6,12}$/.test(code)) return null;
      return { host, port, code, fingerprint: fp };
    } catch {
      return null;
    }
  }

  try {
    const url = new URL(text);
    const isCustom = url.protocol === "kivobot:";
    const isHttps = url.protocol === "https:";
    if (!isCustom && !isHttps) return null;

    const host = (isCustom ? url.searchParams.get("host") : url.hostname) ?? "";
    const portStr = isCustom ? url.searchParams.get("port") : url.port || "47150";
    const port = Number(portStr);
    const code = (url.searchParams.get("code") ?? "").replace(/[\s-]/g, "");
    const rawFp = url.searchParams.get("fp") ?? url.searchParams.get("fingerprint");
    const fingerprint = rawFp ? normalizeFingerprint(rawFp) : null;

    if (!isAllowedCompanionHost(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
      return null;
    }
    if (!/^\d{6,12}$/.test(code)) return null;
    return { host: host.replace(/^\[|\]$/g, ""), port, code, fingerprint };
  } catch {
    return null;
  }
}

export interface PairInput {
  host: string;
  port: number;
  code: string;
  deviceName: string;
  expectedFingerprint?: string | null;
  fetchImpl?: FetchLike;
}

/**
 * Fetches `/phone/info` first to verify the daemon's TLS fingerprint matches what the user
 * scanned or confirmed, then exchanges the 8-digit pairing code for a native bearer token.
 */
export async function pairWithDaemon(input: PairInput): Promise<PairedDeviceResult> {
  if (!isAllowedCompanionHost(input.host)) {
    throw new Error("KivoBot only pairs with a computer on your local network or Tailscale.");
  }
  const doFetch = input.fetchImpl ?? fetch;
  const origin = daemonOrigin(input.host, input.port);

  const infoRes = await doFetch(`${origin}/phone/info`, {
    method: "GET",
    headers: { accept: "application/json" },
  });
  if (!infoRes.ok) {
    throw new Error(`Could not reach KivoBot (${infoRes.status}).`);
  }
  const info = (await infoRes.json()) as { fingerprint?: string | null };
  const serverFp = info.fingerprint ? normalizeFingerprint(info.fingerprint) : null;

  if (input.expectedFingerprint) {
    if (!serverFp || !fingerprintsMatch(input.expectedFingerprint, serverFp)) {
      throw new Error("Certificate fingerprint did not match. Refused to pair.");
    }
  }

  const pairRes = await doFetch(`${origin}/phone/pair`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
    },
    body: JSON.stringify({
      code: input.code.replace(/[\s-]/g, ""),
      name: input.deviceName.trim() || "KivoBot Mobile",
      client: "native",
    }),
  });
  const body = (await pairRes.json().catch(() => null)) as {
    ok?: boolean;
    problem?: string;
    token?: string;
    device?: { id?: string; name?: string; access?: "full" | "cards" };
  } | null;

  if (!pairRes.ok || !body?.ok || !body.token || !body.device) {
    const problem = body?.problem ?? `HTTP ${pairRes.status}`;
    if (problem === "locked") {
      throw new Error("Too many wrong codes. Wait 15 minutes and try again.");
    }
    if (problem === "wrong") {
      throw new Error("That pairing code did not work. Check the code on your computer.");
    }
    throw new Error(`Pairing failed (${problem}).`);
  }

  return {
    id: body.device.id ?? "mobile",
    name: body.device.name ?? input.deviceName,
    access: body.device.access === "cards" ? "cards" : "full",
    token: body.token,
    fingerprint: serverFp,
  };
}

/** Tells the desktop daemon to revoke this mobile device's token. Best effort if offline. */
export async function unpairFromDaemon(input: {
  host: string;
  port: number;
  token: string;
  fetchImpl?: FetchLike;
}): Promise<void> {
  const doFetch = input.fetchImpl ?? fetch;
  const origin = daemonOrigin(input.host, input.port);
  try {
    await doFetch(`${origin}/phone/forget`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${input.token}`,
        origin,
      },
    });
  } catch {
    // Clearing local secure storage still unpairs this device even when offline.
  }
}
