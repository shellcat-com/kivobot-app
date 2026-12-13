import type { RpcResult } from "@kivobot/contracts";
import type { Runtime } from "@kivobot/core";
import type { Logger } from "@kivobot/core/ports";
import {
  attachWebSearch,
  BASIC_SEARCH_NOTE,
  type WebPage,
  type WebSearchAnswer,
  type WebSearchPort,
} from "@kivobot/core/web";
import type { DaemonConfig } from "../config";
import { type MetaStore, MonthlyCounter } from "./counter";
import { fakeTavilyFetch } from "./fake";
import { fetchPage } from "./fetch-page";
import { type KeyStore, keychainKeyStore, memoryKeyStore, unavailableKeyStore } from "./key";
import { SearchFailure, tavilySearch, wikipediaSearch } from "./providers";

// Web search for every bot (T52b, ADR 0025). One service per daemon: it is the port the
// web_search and web_fetch tools use, and it answers the webSearch.* RPCs. The key is read
// from the Keychain once and then kept in memory; it is never logged, never returned, and
// never sent anywhere but Tavily.

export { MONTHLY_LIMIT, MonthlyCounter } from "./counter";
export { fetchPage, pageAddress } from "./fetch-page";
export { htmlToText } from "./html";
export { KEYCHAIN_SERVICE, keychainKeyStore, memoryKeyStore } from "./key";
export { tavilySearch, wikipediaSearch } from "./providers";

const PAGE_CACHE_SIZE = 20;
const PAGE_CACHE_MS = 10 * 60_000;
const TEST_QUERY = "KivoBot test search";

export interface WebSearchOptions {
  meta: MetaStore;
  keys: KeyStore;
  log: Logger;
  /** For tests: the network for searches. */
  searchFetch?: typeof fetch;
  /** For tests: the network and resolver for web_fetch. */
  pageFetch?: typeof fetch;
  lookup?: (host: string) => Promise<string[]>;
  now?: () => Date;
}

type Env = Record<string, string | undefined>;

/**
 * Where the key lives: the Keychain on a Mac. A dev daemon keeps it in memory unless
 * KIVOBOT_KEYCHAIN=1, as for provider variables (T40).
 */
export function webSearchKeys(config: DaemonConfig, env: Env = process.env): KeyStore {
  if (config.dev && env.KIVOBOT_KEYCHAIN !== "1") return memoryKeyStore();
  if (process.platform !== "darwin") return unavailableKeyStore();
  return keychainKeyStore(config.dataDir);
}

export class WebSearchService implements WebSearchPort {
  readonly counter: MonthlyCounter;
  /** undefined until the Keychain is first read. */
  private key: string | null | undefined;
  private readonly pages = new Map<string, { page: WebPage; at: number }>();

  constructor(
    private readonly runtime: Runtime,
    private readonly options: WebSearchOptions,
  ) {
    this.counter = new MonthlyCounter(options.meta, options.now);
  }

  private savedKey(): string | null {
    if (this.key === undefined) this.key = this.options.keys.get();
    return this.key;
  }

  status(): RpcResult<"webSearch.status"> {
    const keySaved = this.savedKey() !== null;
    return {
      provider: keySaved ? "tavily" : "basic",
      keySaved,
      usedThisMonth: this.counter.used(),
      monthlyLimit: keySaved ? this.counter.limit : null,
    };
  }

  /** Saves the key, or removes it with null. Throws with a plain reason. */
  setKey(key: string | null): void {
    if (key === null) {
      this.options.keys.remove();
      this.key = null;
      this.options.log.info("web_search.key_removed");
    } else {
      this.options.keys.set(key);
      this.key = key;
      this.options.log.info("web_search.key_saved");
    }
    const provider = key === null ? "basic" : "tavily";
    if (this.runtime.settings().webSearch.provider !== provider) {
      this.runtime.setSettings({ webSearch: { provider } });
    }
  }

  /** One small search with the saved key. Costs one of the month's searches. */
  async test(): Promise<RpcResult<"webSearch.test">> {
    const key = this.savedKey();
    if (key === null) return { ok: false, message: "Add a key first, then test it." };
    if (this.counter.left() === 0) return { ok: false, message: this.counter.limitMessage() };
    try {
      const hits = await tavilySearch(key, {
        query: TEST_QUERY,
        count: 1,
        signal: new AbortController().signal,
        ...(this.options.searchFetch ? { fetch: this.options.searchFetch } : {}),
      });
      this.counter.add();
      this.options.log.info("web_search.tested", { ok: true });
      return {
        ok: true,
        message: `The key works. Tavily found ${hits.length === 1 ? "1 result" : `${hits.length} results`}.`,
      };
    } catch (error) {
      const problem = error instanceof SearchFailure ? error.problem : "service";
      this.options.log.warn("web_search.tested", { ok: false, problem });
      return {
        ok: false,
        message:
          error instanceof SearchFailure
            ? error.message
            : "The test search failed for a reason KivoBot did not expect. Try again in a minute.",
      };
    }
  }

  async search(query: string, count: number, signal: AbortSignal): Promise<WebSearchAnswer> {
    const key = this.savedKey();
    let note = BASIC_SEARCH_NOTE;
    if (key !== null && this.counter.left() === 0) {
      note = `${this.counter.limitMessage()} Until then this is basic search (Wikipedia only).`;
    } else if (key !== null) {
      try {
        const hits = await tavilySearch(key, {
          query,
          count,
          signal,
          ...(this.options.searchFetch ? { fetch: this.options.searchFetch } : {}),
        });
        this.counter.add();
        this.options.log.info("web_search.searched", { provider: "tavily", results: hits.length });
        return { provider: "tavily", hits, note: null };
      } catch (error) {
        if (!(error instanceof SearchFailure) || error.problem === "offline") throw error;
        this.options.log.warn("web_search.failed", { provider: "tavily", problem: error.problem });
        note = `${error.message} Until then this is basic search (Wikipedia only).`;
      }
    }
    const hits = await wikipediaSearch({
      query,
      count,
      signal,
      ...(this.options.searchFetch ? { fetch: this.options.searchFetch } : {}),
    });
    this.options.log.info("web_search.searched", { provider: "basic", results: hits.length });
    return { provider: "basic", hits, note };
  }

  async fetchPage(url: string, signal: AbortSignal): Promise<WebPage> {
    const now = Date.now();
    const cached = this.pages.get(url);
    if (cached && now - cached.at < PAGE_CACHE_MS) return cached.page;
    const page = await fetchPage(url, signal, {
      ...(this.options.pageFetch ? { fetch: this.options.pageFetch } : {}),
      ...(this.options.lookup ? { lookup: this.options.lookup } : {}),
    });
    this.pages.delete(url);
    this.pages.set(url, { page, at: now });
    // A Map keeps insertion order: the first entry is the oldest.
    if (this.pages.size > PAGE_CACHE_SIZE) {
      const oldest = this.pages.keys().next().value;
      if (oldest !== undefined) this.pages.delete(oldest);
    }
    this.options.log.info("web_fetch.read", { chars: page.text.length });
    return page;
  }
}

const services = new WeakMap<Runtime, WebSearchService>();

/** The web search service of this runtime, for the RPC handlers. */
export function webSearchServiceOf(runtime: Runtime): WebSearchService | null {
  return services.get(runtime) ?? null;
}

/**
 * Makes the service and attaches it as the web tools' port. A dev daemon with
 * KIVOBOT_FAKE_WEB_SEARCH=1 answers searches from a fake Tavily and Wikipedia, for the
 * browser tests: the key "tvly-good" works and any other is refused.
 */
export function startWebSearch(
  runtime: Runtime,
  options: Omit<WebSearchOptions, "keys"> & { config: DaemonConfig; keys?: KeyStore },
  env: Env = process.env,
): WebSearchService {
  const fake = options.config.dev && env.KIVOBOT_FAKE_WEB_SEARCH === "1";
  const service = new WebSearchService(runtime, {
    ...options,
    keys: options.keys ?? webSearchKeys(options.config, env),
    ...(fake && !options.searchFetch ? { searchFetch: fakeTavilyFetch } : {}),
  });
  services.set(runtime, service);
  attachWebSearch(runtime, service);
  return service;
}
