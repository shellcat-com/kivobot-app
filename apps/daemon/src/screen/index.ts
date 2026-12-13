import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { classifyIp } from "@kivobot/app-gateway";
import type { Runtime } from "@kivobot/core";
import type { Logger } from "@kivobot/core/ports";
import { type AddressKind, attachScreenPort } from "@kivobot/core/screen";
import {
  type BrowserDriver,
  findChromium,
  playwrightDriver,
  type Resolved,
  ScreenManager,
} from "@kivobot/screen";

// A browser per bot (M2, T42). The daemon makes one screen manager at start, attaches it as
// the port the browser tools use, closes every browser when Settings `screen` goes off, and
// removes a bot's browser folder when the bot is deleted.

export interface ScreenWiring {
  manager: ScreenManager;
  stop(): Promise<void>;
}

export interface ScreenOverrides {
  /** For tests: a fake browser, or null for "no Chromium on this Mac". */
  driver?: BrowserDriver | null;
  /** For tests: how host names resolve. */
  resolve?: (hostname: string) => Promise<Resolved>;
  idleMs?: number;
}

const managers = new WeakMap<Runtime, ScreenManager>();

/** The screen manager of this runtime, for the RPC handlers. */
export function screenOf(runtime: Runtime): ScreenManager | null {
  return managers.get(runtime) ?? null;
}

/**
 * Resolves a host once. Every address it resolves to is sorted, and the worst kind counts:
 * forbidden, then loopback, then private, then public. The proxy connects only to these
 * addresses, so the name is never resolved a second time. Throws when it does not resolve.
 */
export async function resolveHost(hostname: string): Promise<Resolved> {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host.endsWith(".localhost")) return { kind: "loopback", addresses: ["127.0.0.1", "::1"] };
  const addresses = isIP(host)
    ? [host]
    : (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
  if (addresses.length === 0) throw new Error(`${host} cannot be found.`);
  const kinds = addresses.map((a) => classifyIp(a));
  const order: AddressKind[] = ["forbidden", "loopback", "private", "public"];
  const kind = order.find((k) => kinds.includes(k)) ?? "forbidden";
  return { kind, addresses };
}

export function startScreen(
  runtime: Runtime,
  options: { dataDir: string; log: Logger } & ScreenOverrides,
): ScreenWiring {
  const driver = options.driver === undefined ? playwrightDriver(findChromium()) : options.driver;
  if (!driver) options.log.info("screen.unavailable", { reason: "no_chromium" });
  const manager = new ScreenManager({
    dataDir: options.dataDir,
    driver,
    settingsOn: () => runtime.settings().screen,
    workspaceOf: (botId) => runtime.store.bots.get(botId)?.workspacePath ?? null,
    resolve: options.resolve ?? resolveHost,
    emit: (event) => runtime.hub.live(event),
    log: options.log,
    ...(options.idleMs === undefined ? {} : { idleMs: options.idleMs }),
  });
  // Browsers a previous daemon left running are stopped before any new one opens.
  const orphans = manager.sweepOrphans();
  if (orphans > 0) options.log.info("screen.orphans_stopped", { count: orphans });
  managers.set(runtime, manager);
  attachScreenPort(runtime, manager);
  const unsubscribe = runtime.hub.subscribe({
    event: (_seq, event) => {
      if (event.type === "settings.updated" && !event.settings.screen) {
        void manager.closeAll("turned_off");
      } else if (event.type === "bot.deleted") {
        void manager.removeBot(event.botId);
      }
    },
    live: () => {},
  });
  return {
    manager,
    async stop() {
      unsubscribe();
      await manager.stop();
    },
  };
}
