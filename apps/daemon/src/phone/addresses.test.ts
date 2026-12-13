import { describe, expect, test } from "bun:test";
import type { NetworkInterfaceInfo } from "node:os";
import {
  bindable,
  bindHost,
  candidateAddresses,
  chooseAddress,
  classifyAddress,
  type InterfaceTable,
  lanAddresses,
  sameAddress,
  TEST_LOOPBACK,
  urlHost,
} from "./addresses";

function v4(address: string, internal = false): NetworkInterfaceInfo {
  return { address, family: "IPv4", internal, netmask: "255.255.255.0", mac: "", cidr: null };
}
function v6(address: string, scopeid = 0): NetworkInterfaceInfo {
  return {
    address,
    family: "IPv6",
    internal: false,
    netmask: "ffff::",
    mac: "",
    cidr: null,
    scopeid,
  };
}

describe("which addresses the phone listener may bind", () => {
  test("private IPv4 ranges are allowed", () => {
    for (const a of ["10.0.0.1", "10.255.255.254", "172.16.0.1", "172.31.255.1", "192.168.1.20"]) {
      expect(classifyAddress(a)).toBe("private-v4");
      expect(bindable(a)).toBe(true);
    }
  });

  test("IPv6 unique-local and link-local are allowed", () => {
    expect(classifyAddress("fd12:3456:789a::1")).toBe("unique-local-v6");
    expect(classifyAddress("fc00::1")).toBe("unique-local-v6");
    expect(classifyAddress("fe80::1c2b:3a4d:5e6f:7a8b")).toBe("link-local-v6");
    expect(classifyAddress("fe80::1%en0")).toBe("link-local-v6");
    expect(bindable("fd12::1")).toBe(true);
  });

  test("public and other addresses are refused", () => {
    for (const a of [
      "8.8.8.8",
      "1.1.1.1",
      "172.15.0.1",
      "172.32.0.1",
      "192.169.0.1",
      "11.0.0.1",
      // Shared address space: carrier NAT and some VPNs.
      "100.64.0.1",
      // IPv4 link-local.
      "169.254.10.10",
      "0.0.0.0",
      "255.255.255.255",
      "224.0.0.1",
      "2001:4860:4860::8888",
      "2606:4700::1111",
      "::",
      "::ffff:192.168.1.1",
      "ff02::1",
      "not an address",
      "",
      "192.168.1",
      "192.168.1.300",
    ]) {
      expect({ a, ok: bindable(a) }).toEqual({ a, ok: false });
    }
  });

  test("loopback only in test mode, and only 127.0.0.1", () => {
    expect(bindable("127.0.0.1")).toBe(false);
    expect(bindable("::1")).toBe(false);
    expect(bindable("127.0.0.1", { testLoopback: true })).toBe(true);
    expect(bindable("127.0.0.2", { testLoopback: true })).toBe(false);
    expect(bindable("::1", { testLoopback: true })).toBe(false);
    expect(bindable("8.8.8.8", { testLoopback: true })).toBe(false);
  });
});

describe("choosing the address", () => {
  const table: InterfaceTable = {
    lo0: [v4("127.0.0.1", true), v6("::1")],
    utun3: [v4("10.8.0.2")],
    bridge100: [v4("192.168.64.1")],
    en7: [v4("203.0.113.9")],
    en0: [v4("192.168.1.20"), v6("fe80::aa:bb", 11), v6("fd00::20")],
    en1: [v4("10.0.0.5")],
  };

  // What the system names as physical Wi-Fi and Ethernet. en1 here is not one of them.
  const physical = new Set(["en0", "en7"]);

  test("only the physical interfaces are read, private IPv4 first", () => {
    const list = lanAddresses(physical, table).map((a) => `${a.interface} ${a.address}`);
    expect(list).toEqual(["en0 192.168.1.20", "en0 fd00::20", "en0 fe80::aa:bb"]);
    expect(chooseAddress({ physical, interfaces: table })?.address).toBe("192.168.1.20");
    const both = lanAddresses(new Set(["en0", "en1"]), table).map((a) => a.address);
    expect(both.slice(0, 2)).toEqual(["192.168.1.20", "10.0.0.5"]);
  });

  test("an interface is never picked by its name", () => {
    // Names a deny-list of tunnel names would let through.
    const odd: InterfaceTable = {
      en9: [v4("10.9.0.2")],
      eth0: [v4("192.168.50.2")],
      feth0: [v4("10.7.0.1")],
      vpn0: [v4("10.6.0.1")],
      "en0 ": [v4("192.168.9.9")],
    };
    expect(lanAddresses(new Set(["en0"]), odd)).toEqual([]);
    expect(chooseAddress({ physical: new Set(["en0"]), interfaces: odd })).toBeNull();
    // With no answer from the system, nothing is physical.
    expect(chooseAddress({ physical: null, interfaces: table })).toBeNull();
    expect(chooseAddress({ physical: new Set(), interfaces: table })).toBeNull();
  });

  test("no private address: nothing to bind", () => {
    const publicOnly: InterfaceTable = {
      lo0: [v4("127.0.0.1", true)],
      en0: [v4("198.51.100.7"), v6("2001:db8::7")],
      utun0: [v4("10.1.1.1")],
    };
    const all = new Set(["lo0", "en0", "utun0"]);
    expect(lanAddresses(new Set(["en0"]), publicOnly)).toEqual([]);
    expect(chooseAddress({ physical: new Set(["en0"]), interfaces: publicOnly })).toBeNull();
    // Loopback is refused even when it is named.
    expect(lanAddresses(all, publicOnly).map((a) => a.address)).toEqual(["10.1.1.1"]);
    expect(chooseAddress({ physical, interfaces: {} })).toBeNull();
  });

  test("test mode picks 127.0.0.1 whatever the interfaces say", () => {
    expect(candidateAddresses({ testLoopback: true, physical: null, interfaces: table })).toEqual([
      TEST_LOOPBACK,
    ]);
    expect(TEST_LOOPBACK.address).toBe("127.0.0.1");
  });

  test("each address carries its subnet and its interface's hardware address", () => {
    const withMac: InterfaceTable = {
      en0: [
        { ...v4("192.168.1.20"), mac: "aa:bb:cc:00:11:22" },
        { ...v4("10.20.30.40"), netmask: "255.255.0.0" },
        v6("fd00:0:0:1:aaaa::20"),
        v6("fe80::aa:bb", 11),
      ],
    };
    const list = lanAddresses(new Set(["en0"]), withMac);
    expect(list.map((a) => a.subnet)).toEqual([
      "192.168.1.0/24",
      "10.20.0.0/16",
      "fd00:0:0:1::/64",
      "fe80:0:0:0::/64",
    ]);
    const first = list.find((a) => a.address === "192.168.1.20");
    expect(first?.mac).toBe("aa:bb:cc:00:11:22");
    // The same address on another card is a different address to the listener.
    expect(first && sameAddress(first, { ...first, mac: "aa:bb:cc:00:11:99" })).toBe(false);
    expect(first && sameAddress(first, { ...first, interface: "en5" })).toBe(false);
    expect(first && sameAddress(first, { ...first })).toBe(true);
  });

  test("URL hosts and bind hosts", () => {
    const [v4First, ula, linkLocal] = lanAddresses(physical, table);
    expect(v4First && urlHost(v4First)).toBe("192.168.1.20");
    expect(ula && urlHost(ula)).toBe("[fd00::20]");
    expect(linkLocal && bindHost(linkLocal)).toBe("fe80::aa:bb%en0");
  });
});
