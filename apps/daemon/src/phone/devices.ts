import { createHash } from "node:crypto";
import { randomToken } from "../tokens";

// Paired phones (T54), in the store's meta table. Each has a long random token that the
// phone holds in a cookie. Only the SHA-256 hash of the token is kept here, with the name
// the user gave, when it paired, when it was last seen, and what it may do. A phone stays
// paired until the user revokes it, even while phone access is off.

export const DEVICES_KEY = "phone_devices";
export const MAX_DEVICES = 20;
export const DEVICE_NAME_MAX = 40;
/** A last-seen time is written at most this often per phone. */
export const SEEN_EVERY_MS = 60_000;

export const PHONE_ACCESS = ["full", "cards"] as const;
export type PhoneAccess = (typeof PHONE_ACCESS)[number];

export interface StoredDevice {
  id: string;
  name: string;
  tokenHash: string;
  pairedAt: string;
  lastSeenAt: string | null;
  access: PhoneAccess;
}

export type PhoneDevice = Omit<StoredDevice, "tokenHash">;

export interface MetaKeeper {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A name fit to show: one line, no control characters, at most 40 characters. */
export function cleanDeviceName(input: unknown): string {
  const text = typeof input === "string" ? input : "";
  const clean = Array.from(
    text
      .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
      .replace(/\s+/g, " ")
      .trim(),
  )
    .slice(0, DEVICE_NAME_MAX)
    .join("")
    .trim();
  return clean.length > 0 ? clean : "Phone";
}

function isStored(value: unknown): value is StoredDevice {
  const d = value as Partial<StoredDevice> | null;
  return (
    typeof d === "object" &&
    d !== null &&
    typeof d.id === "string" &&
    typeof d.name === "string" &&
    typeof d.tokenHash === "string" &&
    /^[0-9a-f]{64}$/.test(d.tokenHash) &&
    typeof d.pairedAt === "string" &&
    (d.lastSeenAt === null || typeof d.lastSeenAt === "string") &&
    (PHONE_ACCESS as readonly unknown[]).includes(d.access)
  );
}

export class PhoneDevices {
  constructor(
    private readonly meta: MetaKeeper,
    private readonly now: () => number = Date.now,
  ) {}

  list(): PhoneDevice[] {
    return this.read().map(({ tokenHash: _hidden, ...device }) => device);
  }

  count(): number {
    return this.read().length;
  }

  /** Pairs a new phone. Returns its token once; only the hash is kept. Null when full. */
  add(name: string): { device: PhoneDevice; token: string } | null {
    const devices = this.read();
    if (devices.length >= MAX_DEVICES) return null;
    const token = randomToken();
    const stored: StoredDevice = {
      id: randomToken().slice(0, 16),
      name: cleanDeviceName(name),
      tokenHash: tokenHash(token),
      pairedAt: new Date(this.now()).toISOString(),
      lastSeenAt: null,
      access: "full",
    };
    this.write([...devices, stored]);
    const { tokenHash: _hidden, ...device } = stored;
    return { device, token };
  }

  /** The phone that holds this token, or null. */
  find(token: string | null): PhoneDevice | null {
    if (!token) return null;
    const hash = tokenHash(token);
    const found = this.read().find((d) => d.tokenHash === hash);
    if (!found) return null;
    const { tokenHash: _hidden, ...device } = found;
    return device;
  }

  get(id: string): PhoneDevice | null {
    return this.list().find((d) => d.id === id) ?? null;
  }

  /** Notes that the phone was seen now. Writes at most once a minute per phone. */
  touch(id: string): void {
    const now = this.now();
    const devices = this.read();
    const device = devices.find((d) => d.id === id);
    if (!device) return;
    if (device.lastSeenAt && now - Date.parse(device.lastSeenAt) < SEEN_EVERY_MS) return;
    device.lastSeenAt = new Date(now).toISOString();
    this.write(devices);
  }

  revoke(id: string): boolean {
    const devices = this.read();
    const next = devices.filter((d) => d.id !== id);
    if (next.length === devices.length) return false;
    this.write(next);
    return true;
  }

  setAccess(id: string, access: PhoneAccess): PhoneDevice | null {
    const devices = this.read();
    const device = devices.find((d) => d.id === id);
    if (!device) return null;
    device.access = access;
    this.write(devices);
    return this.get(id);
  }

  private read(): StoredDevice[] {
    try {
      const value = JSON.parse(this.meta.get(DEVICES_KEY) ?? "[]") as unknown;
      return Array.isArray(value) ? value.filter(isStored) : [];
    } catch {
      return [];
    }
  }

  private write(devices: StoredDevice[]): void {
    this.meta.set(DEVICES_KEY, JSON.stringify(devices));
  }
}
