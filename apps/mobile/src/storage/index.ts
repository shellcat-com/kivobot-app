// Secure storage wrapper for paired desktop daemon credentials on iOS (Keychain) and Android (Keystore).

export interface SavedHost {
  /** Primary LAN IP or hostname. */
  host: string;
  /** Optional Tailscale or WireGuard IP/hostname for away-from-home use. */
  tailscaleHost?: string | null;
  /** Which endpoint is currently active. */
  activeEndpoint: "lan" | "tailscale";
  port: number;
  /** Normalized SHA-256 fingerprint of the daemon's self-signed P-256 certificate. */
  fingerprint: string | null;
  deviceId: string;
  deviceName: string;
  access: "full" | "cards";
  /** Long random bearer token stored only in secure storage, never logged. */
  token: string;
}

export interface MobileSecretStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

const HOST_KEY = "kivobot.mobile.paired_host.v1";

/** Returns the active host address (Tailscale if selected and configured, else LAN). */
export function activeHostOf(saved: SavedHost): string {
  if (saved.activeEndpoint === "tailscale" && saved.tailscaleHost?.trim()) {
    return saved.tailscaleHost.trim();
  }
  return saved.host;
}

/** In-memory secret storage for tests. */
export function memorySecretStorage(): MobileSecretStorage {
  const data = new Map<string, string>();
  return {
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
    async deleteItem(key) {
      data.delete(key);
    },
  };
}

export class HostStore {
  constructor(private readonly storage: MobileSecretStorage) {}

  async load(): Promise<SavedHost | null> {
    const raw = await this.storage.getItem(HOST_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<SavedHost>;
      if (
        typeof parsed.host !== "string" ||
        typeof parsed.port !== "number" ||
        typeof parsed.token !== "string" ||
        !parsed.token
      ) {
        return null;
      }
      return {
        host: parsed.host,
        tailscaleHost: typeof parsed.tailscaleHost === "string" ? parsed.tailscaleHost : null,
        activeEndpoint: parsed.activeEndpoint === "tailscale" ? "tailscale" : "lan",
        port: parsed.port,
        fingerprint: typeof parsed.fingerprint === "string" ? parsed.fingerprint : null,
        deviceId: typeof parsed.deviceId === "string" ? parsed.deviceId : "mobile",
        deviceName: typeof parsed.deviceName === "string" ? parsed.deviceName : "KivoBot Mobile",
        access: parsed.access === "cards" ? "cards" : "full",
        token: parsed.token,
      };
    } catch {
      return null;
    }
  }

  async save(host: SavedHost): Promise<void> {
    await this.storage.setItem(HOST_KEY, JSON.stringify(host));
  }

  async clear(): Promise<void> {
    await this.storage.deleteItem(HOST_KEY);
  }
}
