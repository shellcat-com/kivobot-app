import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RpcMethod } from "@kivobot/contracts";
import { PAIR_GRACE_MS, startPhone } from "../../daemon/src/phone/service";
import type { Handler } from "../../daemon/src/rpc";
import type { Socket } from "../../daemon/src/ws/protocol";
import {
  activeHostOf,
  daemonOrigin,
  daemonSocketUrl,
  fingerprintsMatch,
  HostStore,
  isAllowedCompanionHost,
  memorySecretStorage,
  normalizeFingerprint,
  pairWithDaemon,
  parsePairingQr,
  unpairFromDaemon,
} from "./index";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const noopLogger = {
  info() {},
  warn() {},
  error() {},
};

const SAMPLE_FP =
  "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99";

describe("mobile pairing and host validation", () => {
  test("parses https, custom kivobot://, and JSON QR payloads", () => {
    const fromHttps = parsePairingQr(
      `https://192.168.1.20:47150/?code=1234-5678&fp=${encodeURIComponent(SAMPLE_FP)}`,
    );
    expect(fromHttps).toEqual({
      host: "192.168.1.20",
      port: 47150,
      code: "12345678",
      fingerprint: SAMPLE_FP,
    });

    const fromCustom = parsePairingQr("kivobot://pair?host=100.88.1.5&port=47150&code=87654321");
    expect(fromCustom).toEqual({
      host: "100.88.1.5",
      port: 47150,
      code: "87654321",
      fingerprint: null,
    });

    const fromJson = parsePairingQr(
      JSON.stringify({ host: "10.0.0.5", port: 47150, code: "11223344", fingerprint: SAMPLE_FP }),
    );
    expect(fromJson?.host).toBe("10.0.0.5");
    expect(fromJson?.fingerprint).toBe(SAMPLE_FP);
  });

  test("blocks public internet IPv4 hosts while allowing LAN and Tailscale", () => {
    expect(isAllowedCompanionHost("192.168.1.20")).toBe(true);
    expect(isAllowedCompanionHost("10.0.0.4")).toBe(true);
    expect(isAllowedCompanionHost("172.16.0.1")).toBe(true);
    expect(isAllowedCompanionHost("100.64.10.2")).toBe(true);
    expect(isAllowedCompanionHost("my-linux.tailnet.ts.net")).toBe(true);
    expect(isAllowedCompanionHost("8.8.8.8")).toBe(false);
    expect(isAllowedCompanionHost("100.128.0.1")).toBe(false);
    expect(parsePairingQr("https://8.8.8.8:47150/?code=12345678")).toBeNull();
  });

  test("normalizes and compares SHA-256 certificate fingerprints strictly", () => {
    const compact = SAMPLE_FP.replace(/:/g, "").toLowerCase();
    expect(normalizeFingerprint(compact)).toBe(SAMPLE_FP);
    expect(fingerprintsMatch(SAMPLE_FP, compact)).toBe(true);
    expect(fingerprintsMatch(SAMPLE_FP, compact.replace(/^aa/, "ab"))).toBe(false);
    expect(normalizeFingerprint("short")).toBeNull();
  });

  test("formats origins and WebSocket URLs for IPv4 and IPv6", () => {
    expect(daemonOrigin("192.168.1.20", 47150)).toBe("https://192.168.1.20:47150");
    expect(daemonSocketUrl("192.168.1.20", 47150)).toBe("wss://192.168.1.20:47150/ws");
    expect(daemonOrigin("fd00::1", 47150)).toBe("https://[fd00::1]:47150");
    expect(daemonSocketUrl("fd00::1", 47150)).toBe("wss://[fd00::1]:47150/ws");
  });

  test("HostStore saves, loads, switches between LAN and Tailscale, and clears", async () => {
    const store = new HostStore(memorySecretStorage());
    expect(await store.load()).toBeNull();

    const saved = {
      host: "192.168.1.20",
      tailscaleHost: "100.88.1.5",
      activeEndpoint: "lan" as const,
      port: 47150,
      fingerprint: SAMPLE_FP,
      deviceId: "dev_1",
      deviceName: "Pixel 9",
      access: "full" as const,
      token: "secret-mobile-token",
    };
    await store.save(saved);
    const loaded = await store.load();
    expect(loaded).toEqual(saved);
    if (!loaded) throw new Error("Expected loaded host");
    expect(activeHostOf(loaded)).toBe("192.168.1.20");
    expect(activeHostOf({ ...loaded, activeEndpoint: "tailscale" })).toBe("100.88.1.5");

    await store.clear();
    expect(await store.load()).toBeNull();
  });

  test("end-to-end pairWithDaemon and unpairFromDaemon against real phone listener", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "kivobot-mobile-e2e-"));
    tempDirs.push(dataDir);
    const metaMap = new Map<string, string>();
    let clock = 1_700_000_000_000;
    const phone = startPhone(
      {
        dataDir,
        webDir: dataDir,
        meta: {
          get: (k) => metaMap.get(k) ?? null,
          set: (k, v) => {
            metaMap.set(k, v);
          },
        },
        log: noopLogger,
        handlers: new Map<RpcMethod, Handler<RpcMethod>>(),
        sockets: {
          open(_ws: Socket) {},
          message() {},
          close() {},
        },
        nextSocketId: () => 1,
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

    const testFetch = (input: string, init?: RequestInit) =>
      fetch(input, { ...init, tls: { rejectUnauthorized: false } } as RequestInit);

    try {
      await phone.setEnabled(true);
      clock += PAIR_GRACE_MS + 100;
      const status = phone.newCode();
      if (!status?.port || !status.code || !status.fingerprint) {
        throw new Error("Expected pairing status with port, code, and fingerprint");
      }

      // Mismatched fingerprint is rejected before sending the pairing code.
      await expect(
        pairWithDaemon({
          host: "127.0.0.1",
          port: status.port,
          code: status.code,
          deviceName: "Pixel 9",
          expectedFingerprint: SAMPLE_FP,
          fetchImpl: testFetch,
        }),
      ).rejects.toThrow("Certificate fingerprint did not match");

      // Matching fingerprint succeeds and returns a native bearer token.
      const paired = await pairWithDaemon({
        host: "127.0.0.1",
        port: status.port,
        code: status.code,
        deviceName: "Pixel 9",
        expectedFingerprint: status.fingerprint,
        fetchImpl: testFetch,
      });
      expect(paired.name).toBe("Pixel 9");
      expect(paired.access).toBe("full");
      expect(paired.token.length).toBeGreaterThan(20);
      expect(paired.fingerprint).toBe(normalizeFingerprint(status.fingerprint));

      // Unpairing revokes the device on the daemon.
      await unpairFromDaemon({
        host: "127.0.0.1",
        port: status.port,
        token: paired.token,
        fetchImpl: testFetch,
      });
      expect(phone.status().devices).toHaveLength(0);
    } finally {
      await phone.stop();
    }
  });
});
