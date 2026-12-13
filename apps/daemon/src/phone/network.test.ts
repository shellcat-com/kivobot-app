import { describe, expect, test } from "bun:test";
import type { LanAddress } from "./addresses";
import {
  allowed,
  cleanMac,
  loopbackProbe,
  MAX_NETWORKS,
  type NetworkId,
  networkOf,
  parseArp,
  parseGateway,
  parseHardwarePorts,
  physicalFromPorts,
  readNetworks,
  readRoute,
  sameNetwork,
  systemProbe,
  withNetwork,
} from "./network";

// What `networksetup -listallhardwareports` prints on a Mac with a dock, a VPN, a virtual
// machine, and a tethered iPhone.
const PORTS = `
Hardware Port: Ethernet Adapter (en4)
Device: en4
Ethernet Address: 1a:2b:3c:4d:5e:6f

Hardware Port: USB 10/100/1000 LAN
Device: en7
Ethernet Address: 00:e0:4c:68:00:01

Hardware Port: Thunderbolt Bridge
Device: bridge0
Ethernet Address: 36:aa:bb:cc:dd:00

Hardware Port: Wi-Fi
Device: en0
Ethernet Address: a4:83:e7:00:11:22

Hardware Port: Thunderbolt 1
Device: en1
Ethernet Address: 36:aa:bb:cc:dd:01

Hardware Port: iPhone USB
Device: en9
Ethernet Address: 02:00:00:00:00:09

Hardware Port: Bluetooth PAN
Device: en10
Ethernet Address: a4:83:e7:00:11:23

Hardware Port: Wi-Fi
Device: utun9
Ethernet Address: N/A

VLAN Configurations
===================
`;

describe("which interfaces are physical Wi-Fi or Ethernet", () => {
  test("the hardware port list is read as port and device pairs", () => {
    const ports = parseHardwarePorts(PORTS);
    expect(ports).toHaveLength(8);
    expect(ports[3]).toEqual({ port: "Wi-Fi", device: "en0" });
    expect(parseHardwarePorts("")).toEqual([]);
    expect(parseHardwarePorts("Device: en0\n")).toEqual([]);
  });

  test("only Wi-Fi and Ethernet ports on en devices count", () => {
    const names = physicalFromPorts(parseHardwarePorts(PORTS));
    expect([...names].sort()).toEqual(["en0", "en4", "en7"]);
    // Bridges, Thunderbolt links, a tethered phone, Bluetooth, and anything that is not an
    // en device are left out, whatever the port is called.
    for (const out of ["bridge0", "en1", "en9", "en10", "utun9"]) {
      expect(names.has(out)).toBe(false);
    }
  });
});

describe("the router's address", () => {
  test("the gateway of the interface's own default route", () => {
    const text = "   route to: default\n    gateway: 192.168.1.1\n  interface: en0\n";
    expect(parseGateway(text, "en0")).toBe("192.168.1.1");
    // A default route through another interface, such as a VPN, is not this network's.
    expect(parseGateway(text, "en7")).toBeNull();
    expect(parseGateway("    gateway: router.example\n  interface: en0\n", "en0")).toBeNull();
    expect(parseGateway("", "en0")).toBeNull();
  });

  test("no router and a lookup that failed are told apart", () => {
    const route = "   route to: default\n    gateway: 192.168.1.1\n  interface: en0\n";
    expect(readRoute({ out: route, err: "" }, "en0")).toEqual({
      status: "found",
      gateway: "192.168.1.1",
    });
    // What route prints when the interface has no default route.
    const none = { out: "", err: "route: writing to routing socket: not in table\n" };
    expect(readRoute(none, "en0")).toEqual({ status: "none" });
    // A route with no IPv4 router on this interface.
    expect(readRoute({ out: "   route to: default\n  interface: en0\n", err: "" }, "en0")).toEqual({
      status: "none",
    });
    // The command did not run, timed out, or printed nothing it should have.
    expect(readRoute(null, "en0")).toEqual({ status: "failed" });
    expect(readRoute({ out: "", err: "" }, "en0")).toEqual({ status: "failed" });
    expect(readRoute({ out: "garbage", err: "route: bad interface name" }, "en0")).toEqual({
      status: "failed",
    });
  });

  test("Linux and Windows have no router lookup, and say so", () => {
    expect(systemProbe("linux").router("eth0")).toEqual({ status: "unchecked" });
    expect(systemProbe("win32").router("Ethernet")).toEqual({ status: "unchecked" });
    expect(loopbackProbe().router("lo0")).toEqual({ status: "unchecked" });
  });

  test("the hardware address from arp, in one form", () => {
    expect(parseArp("? (192.168.1.1) at 0:1B:2c:3d:4e:5f on en0 ifscope [ethernet]", "en0")).toBe(
      "00:1b:2c:3d:4e:5f",
    );
    expect(parseArp("? (192.168.1.1) at 0:1b:2c:3d:4e:5f on en7 ifscope", "en0")).toBeNull();
    expect(parseArp("? (192.168.1.1) at (incomplete) on en0 ifscope", "en0")).toBeNull();
    expect(parseArp("192.168.1.1 (192.168.1.1) -- no entry", "en0")).toBeNull();
    expect(cleanMac("ff:ff:ff:ff:ff:ff")).toBeNull();
    expect(cleanMac("0:0:0:0:0:0")).toBeNull();
    expect(cleanMac("not-a-mac")).toBeNull();
  });
});

describe("which network phone access was turned on for", () => {
  const home: NetworkId = {
    interface: "en0",
    subnet: "192.168.1.0/24",
    gatewayMac: "00:1b:2c:3d:4e:5f",
  };

  test("the same interface, subnet, and router is the same network", () => {
    expect(sameNetwork(home, { ...home })).toBe(true);
  });

  test("another router is another network, even with the same subnet", () => {
    const cafe = { ...home, gatewayMac: "11:22:33:44:55:66" };
    expect(sameNetwork(home, cafe)).toBe(false);
    expect(sameNetwork(home, { ...home, subnet: "10.0.0.0/24" })).toBe(false);
    expect(sameNetwork(home, { ...home, interface: "en7" })).toBe(false);
  });

  test("a missing router address never matches, not even another missing one", () => {
    const bare = { ...home, gatewayMac: null };
    expect(sameNetwork(home, bare)).toBe(false);
    expect(sameNetwork(bare, home)).toBe(false);
    // Two networks whose router could not be read are not thereby the same network.
    expect(sameNetwork(bare, { ...bare })).toBe(false);
    expect(allowed([bare], bare)).toBe(false);
    expect(allowed([bare], home)).toBe(false);
    expect(allowed([home], bare)).toBe(false);
  });

  test("a network is made only from a lookup that named a router", () => {
    const address: LanAddress = {
      address: "192.168.1.20",
      family: "IPv4",
      kind: "private-v4",
      interface: "en0",
      mac: "a4:83:e7:00:11:22",
      subnet: "192.168.1.0/24",
    };
    expect(networkOf(address, { status: "found", mac: "00:1b:2c:3d:4e:5f" })).toEqual(home);
    expect(networkOf(address, { status: "failed" })).toBeNull();
    expect(networkOf(address, { status: "none" })).toBeNull();
  });

  test("a system with no router lookup matches by interface and subnet, and only itself", () => {
    const address = { interface: "eth0", subnet: "192.168.1.0/24" } as LanAddress;
    const linux = networkOf(address, { status: "unchecked" });
    expect(linux).toEqual({
      interface: "eth0",
      subnet: "192.168.1.0/24",
      gatewayMac: null,
      unchecked: true,
    });
    if (linux === null) throw new Error("no network");
    expect(sameNetwork(linux, { ...linux })).toBe(true);
    expect(sameNetwork(linux, { ...linux, subnet: "10.0.0.0/24" })).toBe(false);
    // Never against a network without the mark: a Mac's failed lookup cannot pass as one.
    const { unchecked: _mark, ...unmarked } = linux;
    expect(sameNetwork(linux, unmarked)).toBe(false);
    expect(sameNetwork(unmarked, linux)).toBe(false);
    expect(readNetworks(JSON.stringify([linux]))).toEqual([linux]);
    expect(readNetworks(JSON.stringify([{ ...linux, unchecked: "yes" }]))).toEqual([]);
  });

  test("allowed networks: yes or no", () => {
    const cafe = { ...home, gatewayMac: "11:22:33:44:55:66" };
    expect(allowed([], home)).toBe(false);
    expect(allowed([home], home)).toBe(true);
    expect(allowed([home], cafe)).toBe(false);
    expect(allowed([cafe, home], home)).toBe(true);
  });

  test("the stored list keeps the newest 8, each network once", () => {
    let list: NetworkId[] = [];
    for (let i = 0; i < MAX_NETWORKS + 3; i++) {
      list = withNetwork(list, { ...home, subnet: `10.0.${i}.0/24` });
    }
    expect(list).toHaveLength(MAX_NETWORKS);
    expect(list[0]?.subnet).toBe("10.0.3.0/24");
    expect(withNetwork([home], home)).toEqual([home]);
  });

  test("stored text that is damaged reads as no networks", () => {
    expect(readNetworks(null)).toEqual([]);
    expect(readNetworks("not json")).toEqual([]);
    expect(readNetworks('[{"interface":"en0"}, 3, null]')).toEqual([]);
    expect(readNetworks(JSON.stringify([home]))).toEqual([home]);
  });
});
