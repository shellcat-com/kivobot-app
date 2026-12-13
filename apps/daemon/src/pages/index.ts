import type { Runtime } from "@kivobot/core";
import { CoreError } from "@kivobot/core/errors";
import type { PageRecord, PagesService } from "@kivobot/core/pages";
import { attachPages, detachPages } from "@kivobot/core/pages";
import type { Logger } from "@kivobot/core/ports";
import { LAUNCH_SECRET_HEADER, readDaemonInfo } from "../http/launch-link";
import { hasOwnApp } from "../rpc/workspace";
import { type PageGrant, PagesOrigin } from "./origin";
import { PageStore } from "./store";

// Pages the bot can share (M2, T50), on the daemon's side: the file store, the pages origin,
// and opening a page in the browser or Finder. `server.ts` calls `startPages` once at start;
// the RPC handlers and the main-origin routes reach the same one through `daemonPagesOf`.

export { type ExportedPage, exportPages } from "./export";
export {
  decodePath,
  PAGE_HEADERS,
  type PageGrant,
  PagesOrigin,
  pagePolicy,
  WRAPPER_POLICY,
  wrapperDocument,
} from "./origin";
export { insideRel, PageStore, pageOthers, readInside, readNoFollow, walk } from "./store";

export interface DaemonPages {
  service: PagesService;
  store: PageStore;
  origin: PagesOrigin;
  /** Runs `/usr/bin/open` with these arguments. */
  open(args: string[]): Promise<number>;
  /** True when a file names the app that opens it (see rpc/workspace.ts). */
  ownApp(full: string): Promise<boolean>;
  platform: string;
  /**
   * A fresh pages-origin address for one version of an HTML or PDF page: `url` for the app's
   * frame, `wrapperUrl` for the browser.
   */
  frameUrl(
    record: PageRecord,
    version?: number,
  ): { url: string; wrapperUrl: string; expiresAt: number };
  /**
   * The file "Open in browser" opens for a Markdown, CSV, or image page: the daemon's own copy
   * of the version, never the file in the bot's folder, which the bot can change at any time.
   */
  copyFor(record: PageRecord, version?: number): string;
  /** The file Show in Finder selects: the bot's file for the newest version while it exists. */
  fileFor(record: PageRecord, version?: number): string;
  stop(): void;
}

export interface StartPagesOptions {
  runtime: Runtime;
  dataDir: string;
  log: Logger;
  open?: (args: string[]) => Promise<number>;
  ownApp?: (full: string) => Promise<boolean>;
  platform?: string;
  /** For tests: no listener. */
  listen?: boolean;
  /** The pages port of the last start, tried first. */
  preferredPort?: number;
  /** A test daemon (mock engines only) says what it would open instead of opening it. */
  dryOpen?: boolean;
}

const attached = new WeakMap<Runtime, DaemonPages>();

export function daemonPagesOf(runtime: Runtime): DaemonPages | null {
  return attached.get(runtime) ?? null;
}

export function startPages(options: StartPagesOptions): DaemonPages {
  const existing = attached.get(options.runtime);
  if (existing) return existing;
  const store = new PageStore(options.dataDir);
  const service = attachPages(options.runtime, store);
  const origin = new PagesOrigin({
    log: options.log,
    ...(options.listen === undefined ? {} : { listen: options.listen }),
    ...(options.preferredPort === undefined ? {} : { preferredPort: options.preferredPort }),
  });
  const pages: DaemonPages = {
    service,
    store,
    origin,
    open: options.open ?? (options.dryOpen ? sayOpen : spawnOpen),
    ownApp: options.ownApp ?? hasOwnApp,
    platform: options.platform ?? process.platform,
    frameUrl(record, version) {
      if (record.kind !== "html" && record.kind !== "pdf") {
        throw new CoreError("invalid", "Only HTML and PDF pages open from the pages origin.");
      }
      const chosen = service.version(record, version);
      const grant: PageGrant = {
        pageId: record.id,
        version: chosen.version,
        kind: record.kind,
        fileName: record.fileName,
        file: service.versionPath(record, chosen),
        others:
          record.kind === "html" ? store.othersPath(record.botId, record.id, chosen.version) : null,
      };
      return origin.issue(grant);
    },
    copyFor(record, version) {
      return service.versionPath(record, service.version(record, version));
    },
    fileFor(record, version) {
      const chosen = service.version(record, version);
      const isNewest = chosen.version === record.versions.at(-1)?.version;
      const live = isNewest ? service.liveFile(record) : null;
      return live?.full ?? service.versionPath(record, chosen);
    },
    stop() {
      origin.stop();
      detachPages(options.runtime);
      attached.delete(options.runtime);
    },
  };
  attached.set(options.runtime, pages);
  return pages;
}

/** A test daemon's `open`: one line that says what would open, and nothing opens. */
async function sayOpen(args: string[]): Promise<number> {
  console.log(`pages.open ${args.join(" ")} (test daemon, not opened)`);
  return 0;
}

async function spawnOpen(args: string[]): Promise<number> {
  const proc = Bun.spawn(["/usr/bin/open", ...args], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  return proc.exited;
}

/**
 * The pages origin of the daemon that holds the data folder, for `main.ts --reuse`: the Mac
 * app reads it from the line "Pages <origin>". Asked with the launch secret, as the launch
 * link is. null when that daemon does not answer.
 */
export async function requestPagesOrigin(
  dataDir: string,
  holderPid: number,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const info = readDaemonInfo(dataDir);
  if (info === null || info.pid !== holderPid) return null;
  try {
    const res = await fetchImpl(`http://127.0.0.1:${info.port}/pages/origin`, {
      method: "POST",
      headers: { [LAUNCH_SECRET_HEADER]: info.secret },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { origin?: unknown };
    const origin = body.origin;
    return typeof origin === "string" && /^http:\/\/localhost:\d{1,5}$/.test(origin)
      ? origin
      : null;
  } catch {
    return null;
  }
}
