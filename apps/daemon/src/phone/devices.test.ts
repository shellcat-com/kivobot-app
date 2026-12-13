import { describe, expect, test } from "bun:test";
import {
  cleanDeviceName,
  DEVICES_KEY,
  MAX_DEVICES,
  PhoneDevices,
  SEEN_EVERY_MS,
  tokenHash,
} from "./devices";

function meta() {
  const map = new Map<string, string>();
  return {
    map,
    get: (k: string) => map.get(k) ?? null,
    set: (k: string, v: string) => void map.set(k, v),
  };
}

describe("paired phones", () => {
  test("only the token's hash is stored", () => {
    const m = meta();
    const devices = new PhoneDevices(m);
    const added = devices.add("My phone");
    expect(added?.token.length).toBeGreaterThanOrEqual(43);
    const stored = m.map.get(DEVICES_KEY) ?? "";
    expect(stored).not.toContain(added?.token ?? "?");
    expect(stored).toContain(tokenHash(added?.token ?? ""));
    expect(devices.find(added?.token ?? null)?.name).toBe("My phone");
    expect(devices.find("not-a-token")).toBeNull();
    expect(devices.find(null)).toBeNull();
    // The list never carries the hash.
    expect(JSON.stringify(devices.list())).not.toContain(tokenHash(added?.token ?? ""));
  });

  test("new phones get full access, and access can change", () => {
    const devices = new PhoneDevices(meta());
    const added = devices.add("Phone");
    expect(added?.device.access).toBe("full");
    devices.setAccess(added?.device.id ?? "", "cards");
    expect(devices.get(added?.device.id ?? "")?.access).toBe("cards");
  });

  test("revoke removes the phone and its token stops working", () => {
    const devices = new PhoneDevices(meta());
    const added = devices.add("Phone");
    expect(devices.revoke(added?.device.id ?? "")).toBe(true);
    expect(devices.find(added?.token ?? null)).toBeNull();
    expect(devices.revoke(added?.device.id ?? "")).toBe(false);
  });

  test("at most 20 phones", () => {
    const devices = new PhoneDevices(meta());
    for (let i = 0; i < MAX_DEVICES; i++) expect(devices.add(`P${i}`)).not.toBeNull();
    expect(devices.add("one more")).toBeNull();
  });

  test("last seen is written at most once a minute", () => {
    let now = 1_000_000;
    const m = meta();
    const devices = new PhoneDevices(m, () => now);
    const id = devices.add("Phone")?.device.id ?? "";
    devices.touch(id);
    const first = devices.get(id)?.lastSeenAt;
    expect(first).toBe(new Date(now).toISOString());
    now += SEEN_EVERY_MS - 1;
    devices.touch(id);
    expect(devices.get(id)?.lastSeenAt).toBe(first ?? "");
    now += 1;
    devices.touch(id);
    expect(devices.get(id)?.lastSeenAt).toBe(new Date(now).toISOString());
  });

  test("damaged storage reads as no phones", () => {
    const m = meta();
    m.set(DEVICES_KEY, "{not json");
    expect(new PhoneDevices(m).list()).toEqual([]);
    m.set(DEVICES_KEY, JSON.stringify([{ id: 1 }, null, "x"]));
    expect(new PhoneDevices(m).list()).toEqual([]);
  });

  test("names are one clean line of at most 40 characters", () => {
    expect(cleanDeviceName("  Alex's\niPhone\u0000 ")).toBe("Alex's iPhone");
    expect(cleanDeviceName("x".repeat(100))).toHaveLength(40);
    expect(cleanDeviceName("")).toBe("Phone");
    expect(cleanDeviceName(42)).toBe("Phone");
    expect(cleanDeviceName("‮evil")).toBe("evil");
  });
});
