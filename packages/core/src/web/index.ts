import type { Runtime } from "../runtime";

// @kivobot/core/web: web search and page reading for every bot (M2, T52b, ADR 0025). The
// daemon attaches its search service once at start with `attachWebSearch(runtime, port)`;
// the `web_search` and `web_fetch` tools reach it through `webSearchOf(runtime)`. The search
// key stays in the daemon: nothing here sees it.

/** One search result, as the service gave it. The tool trims it to fit. */
export interface WebSearchHit {
  title: string;
  url: string;
  /** Plain text, no HTML. */
  snippet: string;
}

export interface WebSearchAnswer {
  /** "tavily" with a saved key and searches left this month, else "basic" (Wikipedia). */
  provider: "tavily" | "basic";
  hits: WebSearchHit[];
  /**
   * A line for the bot above the results, or null. Basic search always has one, so the bot
   * can tell the user how to get full web search.
   */
  note: string | null;
}

/** A page read as plain text. The tool cuts it into pieces. */
export interface WebPage {
  /** The final address, after any redirects. */
  url: string;
  title: string | null;
  text: string;
}

export interface WebSearchPort {
  search(query: string, count: number, signal: AbortSignal): Promise<WebSearchAnswer>;
  /** Reads one public http or https page. Throws `WebToolError` when it cannot. */
  fetchPage(url: string, signal: AbortSignal): Promise<WebPage>;
}

/** A failure the bot reads: what went wrong and what to do next, in plain words. */
export class WebToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebToolError";
  }
}

/** The basic search line. The tool and the daemon both use it, so it reads the same. */
export const BASIC_SEARCH_NOTE =
  "Basic search (Wikipedia only). For full web search, the user can add a free key in Settings → Web search.";

const ports = new WeakMap<Runtime, WebSearchPort>();

/** Makes the daemon's web search reachable from the web tools of this runtime. */
export function attachWebSearch(runtime: Runtime, port: WebSearchPort): void {
  ports.set(runtime, port);
}

/** The web search of this runtime, or null when none is attached. */
export function webSearchOf(runtime: Runtime): WebSearchPort | null {
  return ports.get(runtime) ?? null;
}
