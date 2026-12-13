import { existsSync } from "node:fs";
import { isIPv4 } from "node:net";
import type { InterfaceTable, LanAddress } from "./addresses";

// Which interfaces are real Wi-Fi or Ethernet, and which network this computer is on (T54).
//
// The phone listener binds only an interface the system itself names as a physical Wi-Fi or
// Ethernet port. On macOS that list comes from `networksetup -listallhardwareports`. A VPN,
// a tunnel, a bridge, a virtual machine's network, or a tethered phone is not on that list,
// whatever its name is. When the list cannot be read, no interface counts.
//
// Phone access is turned on for one network at a time. The network is remembered as the
// interface, its subnet, and the router's hardware address. On another network the listener
// stays closed until the user allows it there.

export interface HardwarePort {
  /** The port's name, such as "Wi-Fi" or "USB 10/100/1000 LAN". */
  port: string;
  /** The interface, such as en0. */
  device: string;
}

/** Reads the output of `networksetup -listallhardwareports`. */
export function parseHardwarePorts(text: string): HardwarePort[] {
  const out: HardwarePort[] = [];
  let port: string | null = null;
  for (const line of text.split("\n")) {
    const named = /^Hardware Port:\s*(.+?)\s*$/.exec(line);
    if (named?.[1]) {
      port = named[1];
      continue;
    }
    const device = /^Device:\s*(\S+)\s*$/.exec(line);
    if (device?.[1] && port !== null) {
      out.push({ port, device: device[1] });
      port = null;
    }
  }
  return out;
}

/** True for a port the Mac names as Wi-Fi or Ethernet. "Thunderbolt Bridge" and "iPhone USB" are not. */
export function isWifiOrEthernet(port: HardwarePort): boolean {
  if (!/^en\d+$/.test(port.device)) return false;
  return /^Wi-Fi$/i.test(port.port) || /ethernet/i.test(port.port) || /\bLAN\b/.test(port.port);
}

/** The interfaces of a hardware port list that are physical Wi-Fi or Ethernet. */
export function physicalFromPorts(ports: readonly HardwarePort[]): Set<string> {
  return new Set(ports.filter(isWifiOrEthernet).map((p) => p.device));
}

/**
 * What the system said about the router on one interface.
 * - "found": its hardware address, lower case.
 * - "none": the system answered, and the interface has no router this can name.
 * - "failed": the system could not be asked, or the answer was not complete. Try again.
 * - "unchecked": this system has no router lookup (Linux, Windows, test mode).
 */
export type RouterLookup =
  | { status: "found"; mac: string }
  | { status: "none" }
  | { status: "failed" }
  | { status: "unchecked" };

export interface NetworkProbe {
  /**
   * The names of this computer's physical Wi-Fi and Ethernet interfaces. null when the
   * system could not say, and then the listener binds nothing.
   */
  physical(table: InterfaceTable): ReadonlySet<string> | null;
  /** The router on that interface. */
  router(iface: string): RouterLookup;
}

interface Ran {
  out: string;
  err: string;
}

/** Runs a command from an argument list. null when it did not run or did not exit with 0. */
function run(args: string[]): Ran | null {
  try {
    const done = Bun.spawnSync(args, { stdin: "ignore", stderr: "pipe", timeout: 3_000 });
    if (done.exitCode !== 0) return null;
    return { out: done.stdout.toString(), err: done.stderr?.toString() ?? "" };
  } catch {
    return null;
  }
}

/** "0:1b:2c:..." as "00:1b:2c:...", lower case. null when it is not a hardware address. */
export function cleanMac(text: string): string | null {
  const parts = text.trim().toLowerCase().split(":");
  if (parts.length !== 6 || parts.some((p) => !/^[0-9a-f]{1,2}$/.test(p))) return null;
  const mac = parts.map((p) => p.padStart(2, "0")).join(":");
  return mac === "00:00:00:00:00:00" || mac === "ff:ff:ff:ff:ff:ff" ? null : mac;
}

/** The router's address from `route -n get -ifscope <iface> default`. */
export function parseGateway(text: string, iface: string): string | null {
  const gateway = /^\s*gateway:\s*(\S+)\s*$/m.exec(text)?.[1] ?? null;
  const via = /^\s*interface:\s*(\S+)\s*$/m.exec(text)?.[1] ?? null;
  return gateway !== null && via === iface && isIPv4(gateway) ? gateway : null;
}

/** The hardware address in a line of `arp -n <address>`. */
export function parseArp(text: string, iface: string): string | null {
  const found = /\bat\s+([0-9a-fA-F:]+)\s+on\s+(\S+)/.exec(text);
  return found?.[1] && found[2] === iface ? cleanMac(found[1]) : null;
}

/**
 * The router's IP address from what `route` printed, or why there is none. "none" only when
 * route itself says so: it has no default route on the interface ("not in table"), or the
 * route it has goes through no IPv4 router on that interface. Anything else is "failed".
 */
export function readRoute(
  ran: { out: string; err: string } | null,
  iface: string,
): { status: "found"; gateway: string } | { status: "none" } | { status: "failed" } {
  if (ran === null) return { status: "failed" };
  const gateway = parseGateway(ran.out, iface);
  if (gateway !== null) return { status: "found", gateway };
  if (/\bnot in table\b/.test(ran.err)) return { status: "none" };
  return /^\s*route to:/m.test(ran.out) ? { status: "none" } : { status: "failed" };
}

const PORTS_FRESH_MS = 5 * 60 * 1000;

function macProbe(now: () => number): NetworkProbe {
  // The port list changes only when hardware does, so it is read again when the
  // interfaces change, and every five minutes.
  let cached: { key: string; at: number; names: Set<string> | null } | null = null;
  return {
    physical(table) {
      const key = Object.entries(table)
        .map(([name, list]) => `${name}=${list?.[0]?.mac ?? ""}`)
        .sort()
        .join(",");
      const at = now();
      if (cached && cached.key === key && at - cached.at < PORTS_FRESH_MS) return cached.names;
      const text = run(["/usr/sbin/networksetup", "-listallhardwareports"]);
      const names = text === null ? null : physicalFromPorts(parseHardwarePorts(text.out));
      cached = { key, at, names };
      return names;
    },
    router(iface) {
      if (!/^en\d+$/.test(iface)) return { status: "failed" };
      const route = readRoute(
        run(["/sbin/route", "-n", "get", "-ifscope", iface, "default"]),
        iface,
      );
      if (route.status !== "found") return route;
      // The router is known but its hardware address is not (yet): not the same as no router.
      const arp = run(["/usr/sbin/arp", "-n", route.gateway]);
      const mac = arp === null ? null : parseArp(arp.out, iface);
      return mac === null ? { status: "failed" } : { status: "found", mac };
    },
  };
}

/** Test mode on 127.0.0.1: there is no network to tell apart, and the system is not asked. */
export function loopbackProbe(): NetworkProbe {
  return { physical: () => new Set(), router: () => ({ status: "unchecked" }) };
}

/** Linux and Windows (T55, not tested): by the system's own interface names. No router lookup. */
function otherProbe(platform: string): NetworkProbe {
  return {
    physical(table) {
      const names = Object.keys(table).filter((name) =>
        platform === "win32"
          ? /^(ethernet|wi-?fi)( \d+)?$/i.test(name)
          : /^(en|eth|wl)[a-z0-9]+$/.test(name) && existsSync(`/sys/class/net/${name}/device`),
      );
      return new Set(names);
    },
    router: () => ({ status: "unchecked" }),
  };
}

export function systemProbe(
  platform: string = process.platform,
  now: () => number = Date.now,
): NetworkProbe {
  return platform === "darwin" ? macProbe(now) : otherProbe(platform);
}

/** One network this computer was on. */
export interface NetworkId {
  interface: string;
  /** Such as 192.168.1.0/24. */
  subnet: string;
  /** The router's hardware address. null only with `unchecked`. */
  gatewayMac: string | null;
  /** True on a system with no router lookup: the network is the interface and subnet alone. */
  unchecked?: true;
}

/**
 * The network an address is on, or null when the lookup did not name one. A network is
 * never made from a lookup that failed or found no router.
 */
export function networkOf(address: LanAddress, lookup: RouterLookup): NetworkId | null {
  const base = { interface: address.interface, subnet: address.subnet };
  if (lookup.status === "found") return { ...base, gatewayMac: lookup.mac };
  if (lookup.status === "unchecked") return { ...base, gatewayMac: null, unchecked: true };
  return null;
}

/**
 * Whether `now` is the network `known`. With a router lookup, both sides must hold the same
 * router address: a missing one never matches, not even another missing one. Without a
 * lookup (Linux, Windows, test mode), both sides must say so.
 */
export function sameNetwork(known: NetworkId, now: NetworkId): boolean {
  if (known.interface !== now.interface || known.subnet !== now.subnet) return false;
  if (known.gatewayMac !== null && now.gatewayMac !== null) {
    return known.gatewayMac === now.gatewayMac;
  }
  return (
    known.unchecked === true &&
    now.unchecked === true &&
    known.gatewayMac === null &&
    now.gatewayMac === null
  );
}

export const NETWORKS_KEY = "phone_networks";
export const MAX_NETWORKS = 8;

function isNetworkId(value: unknown): value is NetworkId {
  const n = value as Partial<NetworkId> | null;
  return (
    typeof n === "object" &&
    n !== null &&
    typeof n.interface === "string" &&
    typeof n.subnet === "string" &&
    (n.gatewayMac === null || typeof n.gatewayMac === "string") &&
    (n.unchecked === undefined || n.unchecked === true)
  );
}

/** The networks the user allowed, from the stored text. */
export function readNetworks(text: string | null): NetworkId[] {
  try {
    const value = JSON.parse(text ?? "[]") as unknown;
    return Array.isArray(value) ? value.filter(isNetworkId).slice(-MAX_NETWORKS) : [];
  } catch {
    return [];
  }
}

/** `list` with `network` added once. The newest 8 are kept. */
export function withNetwork(list: readonly NetworkId[], network: NetworkId): NetworkId[] {
  const rest = list.filter((n) => !sameNetwork(n, network));
  return [...rest, network].slice(-MAX_NETWORKS);
}

/** Whether the user allowed `network`. */
export function allowed(list: readonly NetworkId[], network: NetworkId): boolean {
  return list.some((known) => sameNetwork(known, network));
}
