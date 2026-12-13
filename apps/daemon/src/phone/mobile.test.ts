import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RpcMethod } from "@kivobot/contracts";
import type { Logger } from "@kivobot/core/ports";
import type { Handler } from "../rpc";
import type { Socket } from "../ws/protocol";
import { bindable, candidateAddresses, classifyAddress, type InterfaceTable } from "./addresses";
import type { MetaKeeper } from "./devices";
import { PAIR_GRACE_MS, startPhone } from "./service";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function memoryMeta(): MetaKeeper {
  const map = new Map<string, string>();
  return {
    get: (k: string) => map.get(k) ?? null,
    set: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

const noopLogger: Logger = {
  info() {},
  warn() {},
  error() {},
};

function makePhoneService() {
  const dataDir = mkdtempSync(join(tmpdir(), "kivobot-mobile-phone-"));
  tempDirs.push(dataDir);
  let clock = 1_700_000_000_000;
  let nextId = 1;
  const openedSockets: Socket[] = [];
  const service = startPhone(
    {
      dataDir,
      webDir: dataDir,
      meta: memoryMeta(),
      log: noopLogger,
      handlers: new Map<RpcMethod, Handler<RpcMethod>>(),
      sockets: {
        open(ws) {
          openedSockets.push(ws);
        },
        message() {},
        close() {},
      },
      nextSocketId: () => nextId++,
      mountRoutes() {},
    },
    {
      port: 0,
      portAttempts: 1,
      testLoopback: true,
      notify: null,
      now: () => clock,
    },
  );
  return {
    service,
    openedSockets,
    advance(ms: number) {
      clock += ms;
    },
  };
}

describe("native mobile pairing, Bearer auth, and VPN opt-in", () => {
  test("Tailscale 100.64.0.0/10 is refused by default and allowed only with allowVpn", () => {
    expect(classifyAddress("100.64.10.2")).toBe("refused");
    expect(bindable("100.64.10.2")).toBe(false);

    expect(classifyAddress("100.64.10.2", { allowVpn: true })).toBe("vpn-v4");
    expect(bindable("100.64.10.2", { allowVpn: true })).toBe(true);
    // Public IPv4 outside 100.64.0.0/10 stays refused even with allowVpn.
    expect(bindable("100.128.0.1", { allowVpn: true })).toBe(false);
    expect(bindable("8.8.8.8", { allowVpn: true })).toBe(false);

    const table: InterfaceTable = {
      tailscale0: [
        {
          address: "100.88.1.5",
          netmask: "255.192.0.0",
          family: "IPv4",
          mac: "00:00:00:00:00:00",
          internal: false,
          cidr: "100.88.1.5/10",
        },
      ],
    };
    expect(candidateAddresses({ physical: new Set(["eth0"]), interfaces: table })).toHaveLength(0);
    const withVpn = candidateAddresses({
      physical: new Set(["eth0"]),
      interfaces: table,
      allowVpn: true,
    });
    expect(withVpn).toHaveLength(1);
    expect(withVpn[0]?.address).toBe("100.88.1.5");
    expect(withVpn[0]?.kind).toBe("vpn-v4");
  });

  test("native pair returns token, authenticates via Bearer header, and stops working after revoke", async () => {
    const { service, advance } = makePhoneService();
    try {
      await service.setEnabled(true);
      advance(PAIR_GRACE_MS + 100);
      const status = service.newCode();
      if (!status?.url || !status.code)
        throw new Error("Expected pairing status with url and code");
      const origin = status.url.replace(/\/$/, "");

      // Web pair never exposes token in JSON.
      const webRes = await fetch(`${origin}/phone/pair`, {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify({ code: status.code, name: "Safari" }),
        tls: { rejectUnauthorized: false },
      } as RequestInit);
      expect(webRes.status).toBe(200);
      const webJson = (await webRes.json()) as Record<string, unknown>;
      expect(webJson.ok).toBe(true);
      expect(webJson.token).toBeUndefined();

      // Native pair returns token under Cache-Control: no-store.
      const next = service.newCode();
      if (!next?.code) throw new Error("Expected next pairing code");
      const nativeRes = await fetch(`${origin}/phone/pair`, {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify({ code: next.code, name: "Pixel 9", client: "native" }),
        tls: { rejectUnauthorized: false },
      } as RequestInit);
      expect(nativeRes.status).toBe(200);
      expect(nativeRes.headers.get("cache-control")).toBe("no-store");
      const nativeJson = (await nativeRes.json()) as {
        ok: boolean;
        token?: string;
        device?: { id?: string; name: string; access: string };
      };
      expect(nativeJson.ok).toBe(true);
      if (!nativeJson.token || !nativeJson.device?.id) {
        throw new Error("Expected native pairing token and device id");
      }
      expect(nativeJson.token.length).toBeGreaterThan(20);

      // Bearer token authenticates /phone/info without any cookie.
      const infoRes = await fetch(`${origin}/phone/info`, {
        headers: { authorization: `Bearer ${nativeJson.token}` },
        tls: { rejectUnauthorized: false },
      } as RequestInit);
      const info = (await infoRes.json()) as { paired: boolean; device: { name: string } | null };
      expect(info.paired).toBe(true);
      expect(info.device?.name).toBe("Pixel 9");

      // Revoking the device immediately invalidates the Bearer token.
      expect(service.revoke(nativeJson.device.id)).toBe(true);
      const afterRevoke = await fetch(`${origin}/phone/info`, {
        headers: { authorization: `Bearer ${nativeJson.token}` },
        tls: { rejectUnauthorized: false },
      } as RequestInit);
      const afterJson = (await afterRevoke.json()) as { paired: boolean };
      expect(afterJson.paired).toBe(false);
    } finally {
      await service.stop();
    }
  });
});
