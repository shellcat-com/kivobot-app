// Remembers the names of the user's own MCP servers for each codex binary.
//
// Listing them makes the app-server connect to every one of those servers, which takes a few
// seconds. A bot session needs only the names, to turn the servers off, so they are kept for
// 10 minutes. The session drops the entry when Codex shows the names are out of date.

export const SERVER_NAMES_TTL_MS = 10 * 60 * 1000;

export class ServerNameCache {
  private readonly entries = new Map<string, { names: string[]; at: number }>();

  constructor(
    private readonly ttlMs = SERVER_NAMES_TTL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /** The names for `key`, or undefined when there are none or they are too old. */
  get(key: string): string[] | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() - entry.at >= this.ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    return [...entry.names];
  }

  set(key: string, names: string[]): void {
    this.entries.set(key, { names: [...names], at: this.now() });
  }

  delete(key: string): void {
    this.entries.delete(key);
  }
}
