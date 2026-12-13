// Phone access over HTTP (T54). The Mac's page manages it through /phone/manage/*, which
// only the Mac's own listener answers. The phone's page asks /phone/info and posts
// /phone/pair on the phone listener. These answers are not RPC types: they never travel
// over the WebSocket. The daemon's side is apps/daemon/src/phone/service.ts.

export type PhoneAccess = "full" | "cards";
/** "paused": turned on, but not for the network the Mac is on now. */
export type PhoneState = "off" | "on" | "no_address" | "paused" | "failed";

/** Phone access was turned on, or a phone paired. Kept until the user dismisses it. */
export interface PhoneAlert {
  id: string;
  kind: "turned_on" | "paired";
  name: string | null;
  deviceId: string | null;
  at: string;
}

export interface PhoneDevice {
  id: string;
  name: string;
  pairedAt: string;
  lastSeenAt: string | null;
  access: PhoneAccess;
  online: boolean;
}

export interface PhoneStatus {
  enabled: boolean;
  state: PhoneState;
  url: string | null;
  address: string | null;
  port: number | null;
  fingerprint: string | null;
  code: string | null;
  codeExpiresAt: string | null;
  /** When a pairing code can first be shown: 10 seconds after turning on. null: now. */
  pairingReadyAt: string | null;
  /** Why this network cannot be allowed: the router could not be read, or there is none. */
  networkProblem: "unidentified" | "no_router" | null;
  devices: PhoneDevice[];
}

export interface PhoneInfo {
  paired: boolean;
  device: { name: string; access: PhoneAccess } | null;
  fingerprint: string | null;
}

/** "wrong" also covers a code that ended or was used: the Mac gives one answer for all. */
export type PairProblem = "wrong" | "locked" | "full" | "invalid" | "origin" | "network";

export type PairResult = { ok: true } | { ok: false; problem: PairProblem; lockedUntil?: string };

export class PhoneRequestError extends Error {
  constructor(
    readonly status: number,
    readonly problem: string,
  ) {
    super(problem === "network" ? "KivoBot did not answer." : `KivoBot said no (${status}).`);
  }
}

async function send<T = PhoneStatus>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/phone/manage${path}`, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: body === undefined ? {} : { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new PhoneRequestError(0, "network");
  }
  const json = (await res.json().catch(() => null)) as (T & { problem?: string }) | null;
  if (!res.ok || json === null) {
    throw new PhoneRequestError(res.status, json?.problem ?? "unknown");
  }
  return json;
}

export const phoneApi = {
  status: () => send("GET", "/status"),
  setEnabled: (on: boolean) => send("POST", "/enabled", { on }),
  newCode: () => send("POST", "/code"),
  cancelCode: () => send("DELETE", "/code"),
  revoke: (id: string) => send("POST", `/devices/${encodeURIComponent(id)}/revoke`),
  setAccess: (id: string, access: PhoneAccess) =>
    send("POST", `/devices/${encodeURIComponent(id)}/access`, { access }),
  allowNetwork: () => send("POST", "/network/allow"),
  alerts: () => send<{ alerts: PhoneAlert[] }>("GET", "/alerts").then((r) => r.alerts),
  dismissAlert: (id: string) =>
    send<{ alerts: PhoneAlert[] }>("POST", `/alerts/${encodeURIComponent(id)}/dismiss`).then(
      (r) => r.alerts,
    ),
};

/** The phone listener's /phone/info, or null when it does not answer. */
export async function phoneInfo(): Promise<PhoneInfo | null> {
  try {
    const res = await fetch("/phone/info", { cache: "no-store", credentials: "same-origin" });
    if (!res.ok) return null;
    return (await res.json()) as PhoneInfo;
  } catch {
    return null;
  }
}

export async function pairPhone(code: string, name: string): Promise<PairResult> {
  let res: Response;
  try {
    res = await fetch("/phone/pair", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, name }),
    });
  } catch {
    return { ok: false, problem: "network" };
  }
  const json = (await res.json().catch(() => null)) as {
    ok: boolean;
    problem?: PairProblem;
    lockedUntil?: string;
  } | null;
  if (res.ok && json?.ok) return { ok: true };
  return {
    ok: false,
    problem: json?.problem ?? "network",
    ...(json?.lockedUntil ? { lockedUntil: json.lockedUntil } : {}),
  };
}

/** True on the phone listener's page: it is the only one served over HTTPS. */
export function onPhoneListener(loc: Pick<Location, "protocol"> = window.location): boolean {
  return loc.protocol === "https:";
}

/** The fingerprint as four lines of eight pairs, for comparing by eye. */
export function fingerprintLines(fingerprint: string): string[] {
  const pairs = fingerprint.split(":");
  const lines: string[] = [];
  for (let i = 0; i < pairs.length; i += 8) lines.push(pairs.slice(i, i + 8).join(" "));
  return lines;
}

/** "12345678" as "1234 5678". */
export function spacedCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code;
}
