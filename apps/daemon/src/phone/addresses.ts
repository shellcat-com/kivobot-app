import { isIPv4, isIPv6 } from "node:net";
import { type NetworkInterfaceInfo, networkInterfaces } from "node:os";

// Which address the phone listener may bind (T54). Only a local network address of this
// computer: a private IPv4 address (10/8, 172.16/12, 192.168/16), or an IPv6 unique-local
// (fc00::/7) or link-local (fe80::/10) address. Anything else is refused: public addresses,
// shared address space (100.64/10, used by carrier NAT and some VPNs), IPv4 link-local
// (169.254/16), loopback, and the wildcard.
//
// The address must also belong to a physical Wi-Fi or Ethernet interface. The caller passes
// the names of those, which come from the system (network.ts). An interface that is not in
// that set is never used, so a VPN, a tunnel, or a virtual machine's network cannot be
// picked by having an unusual name.
//
// Tests pass `testLoopback`, and only then is 127.0.0.1 allowed.

export type AddressKind =
  | "private-v4"
  | "unique-local-v6"
  | "link-local-v6"
  | "vpn-v4"
  | "loopback"
  | "refused";

export interface LanAddress {
  address: string;
  family: "IPv4" | "IPv6";
  kind: AddressKind;
  /** The interface the address belongs to, such as en0. */
  interface: string;
  /** The interface's hardware address as the system reports it. "" when it reports none. */
  mac: string;
  /** The address's network, such as 192.168.1.0/24 or fd00:0:0:1::/64. */
  subnet: string;
  /** For an IPv6 link-local address: the interface's scope id. */
  scopeId?: number;
}

/** The network of an IPv4 address and its mask, such as 192.168.1.0/24. */
function v4Subnet(address: string, netmask: string): string {
  const a = address.split(".").map(Number);
  const m = isIPv4(netmask) ? netmask.split(".").map(Number) : [255, 255, 255, 255];
  const bits = m.reduce((sum, part) => sum + part.toString(2).replace(/0/g, "").length, 0);
  return `${a.map((part, i) => part & (m[i] ?? 255)).join(".")}/${bits}`;
}

/** The first 64 bits of an IPv6 address, such as fd00:0:0:1::/64. */
function v6Subnet(address: string): string {
  const bare = (address.split("%")[0] ?? "").toLowerCase();
  const [head = "", tail] = bare.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === undefined || tail === "" ? [] : tail.split(":");
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const all = [...left, ...Array<string>(zeros).fill("0"), ...right];
  return `${all
    .slice(0, 4)
    .map((part) => Number.parseInt(part, 16).toString(16))
    .join(":")}::/64`;
}

function v4Octets(address: string): number[] | null {
  if (!isIPv4(address)) return null;
  return address.split(".").map(Number);
}

/** The first 16 bits of an IPv6 address, or null when it is not one. */
function v6FirstHextet(address: string): number | null {
  const bare = address.split("%")[0] ?? "";
  if (!isIPv6(bare)) return null;
  if (bare.startsWith("::")) return 0;
  const first = bare.split(":")[0] ?? "";
  return Number.parseInt(first, 16);
}

/** What kind of address this is, for binding the phone listener. */
export function classifyAddress(
  address: string,
  options: { allowVpn?: boolean } = {},
): AddressKind {
  const v4 = v4Octets(address);
  if (v4) {
    const [a = -1, b = -1] = v4;
    if (a === 127) return "loopback";
    if (a === 10) return "private-v4";
    if (a === 172 && b >= 16 && b <= 31) return "private-v4";
    if (a === 192 && b === 168) return "private-v4";
    // Tailscale / CGNAT (100.64.0.0/10): only allowed when the user opts in for VPN companion access.
    if (options.allowVpn === true && a === 100 && b >= 64 && b <= 127) return "vpn-v4";
    return "refused";
  }
  const first = v6FirstHextet(address);
  if (first === null) return "refused";
  const bare = (address.split("%")[0] ?? "").toLowerCase();
  if (bare === "::1") return "loopback";
  if ((first & 0xfe00) === 0xfc00) return "unique-local-v6";
  if ((first & 0xffc0) === 0xfe80) return "link-local-v6";
  return "refused";
}

/** True when the phone listener may bind this address. */
export function bindable(
  address: string,
  options: { testLoopback?: boolean; allowVpn?: boolean } = {},
): boolean {
  const kind = classifyAddress(address, { allowVpn: options.allowVpn });
  if (kind === "loopback") return options.testLoopback === true && address === "127.0.0.1";
  return kind !== "refused";
}

const RANK: Record<AddressKind, number> = {
  "private-v4": 0,
  "unique-local-v6": 1,
  "link-local-v6": 2,
  "vpn-v4": 3,
  loopback: 4,
  refused: 5,
};

export type InterfaceTable = Record<string, NetworkInterfaceInfo[] | undefined>;

/**
 * The local network addresses the listener may bind, best first: private IPv4, then
 * unique-local, then link-local. Only the interfaces named in `physical` are read: this
 * computer's real Wi-Fi and Ethernet ports.
 */
export function lanAddresses(
  physical: ReadonlySet<string>,
  table: InterfaceTable = networkInterfaces(),
  options: { allowVpn?: boolean } = {},
): LanAddress[] {
  const found: LanAddress[] = [];
  for (const [name, list] of Object.entries(table)) {
    const isVpnIface = options.allowVpn === true && /^(tailscale\d*|utun\d*|wg\d*)$/i.test(name);
    if (!physical.has(name) && !isVpnIface) continue;
    for (const info of list ?? []) {
      if (info.internal) continue;
      const kind = classifyAddress(info.address, { allowVpn: isVpnIface });
      if (kind === "refused" || kind === "loopback") continue;
      // Only allow private/VPN ranges on VPN interfaces when allowVpn is on.
      if (!physical.has(name) && kind !== "vpn-v4" && kind !== "private-v4") continue;
      const family = info.family === "IPv6" ? "IPv6" : "IPv4";
      found.push({
        address: info.address,
        family,
        kind,
        interface: name,
        mac: info.mac ?? "",
        subnet: family === "IPv4" ? v4Subnet(info.address, info.netmask) : v6Subnet(info.address),
        ...(family === "IPv6" && "scopeid" in info && info.scopeid
          ? { scopeId: info.scopeid }
          : {}),
      });
    }
  }
  return found.sort(
    (a, b) =>
      RANK[a.kind] - RANK[b.kind] ||
      a.interface.localeCompare(b.interface, "en", { numeric: true }),
  );
}

/** The address the tests bind. Never a local network address. */
export const TEST_LOOPBACK: LanAddress = {
  address: "127.0.0.1",
  family: "IPv4",
  kind: "loopback",
  interface: "lo0",
  mac: "",
  subnet: "127.0.0.0/8",
};

/**
 * The addresses the listener may bind, best first: only 127.0.0.1 in test mode, otherwise
 * the local network addresses of the physical interfaces. Empty when there is none.
 */
export function candidateAddresses(options: {
  testLoopback?: boolean;
  allowVpn?: boolean;
  physical: ReadonlySet<string> | null;
  interfaces?: InterfaceTable;
}): LanAddress[] {
  if (options.testLoopback) return [TEST_LOOPBACK];
  if (options.physical === null) return [];
  // Checked again, so a bug in the table walk can never hand a public address to bind.
  return lanAddresses(options.physical, options.interfaces, { allowVpn: options.allowVpn }).filter(
    (a) => bindable(a.address, { allowVpn: options.allowVpn }),
  );
}

/** The best address to bind, or null when this computer has none. */
export function chooseAddress(options: {
  testLoopback?: boolean;
  physical: ReadonlySet<string> | null;
  interfaces?: InterfaceTable;
}): LanAddress | null {
  return candidateAddresses(options)[0] ?? null;
}

/** True when both are the same address on the same interface with the same hardware address. */
export function sameAddress(a: LanAddress, b: LanAddress): boolean {
  return a.address === b.address && a.interface === b.interface && a.mac === b.mac;
}

/** The host part of a URL for an address: IPv6 goes in brackets. */
export function urlHost(address: LanAddress): string {
  if (address.family === "IPv4") return address.address;
  return `[${address.address.split("%")[0]}]`;
}

/** What Bun.serve binds: a link-local IPv6 address needs its interface. */
export function bindHost(address: LanAddress): string {
  if (address.kind === "link-local-v6" && !address.address.includes("%")) {
    return `${address.address}%${address.interface}`;
  }
  return address.address;
}
