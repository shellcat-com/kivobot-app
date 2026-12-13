// Claude Code version numbers.

/** The first Claude Code that reads MCP servers from the initialize request (the SDK's bundled one). */
export const INITIALIZE_DELIVERY_VERSION = "2.1.330";

/** "2.1.328 (Claude Code)" to "2.1.328". null when there is no version number in the text. */
export function parseVersion(text: string): string | null {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(text);
  return match ? `${match[1]}.${match[2]}.${match[3]}` : null;
}

/** Negative when a < b, 0 when equal, positive when a > b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** True when this version keeps the MCP bearer token off the command line. Unknown counts as no. */
export function supportsInitializeDelivery(version: string | null): boolean {
  return version !== null && compareVersions(version, INITIALIZE_DELIVERY_VERSION) >= 0;
}
