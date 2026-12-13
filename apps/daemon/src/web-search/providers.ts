import { decodeEntities } from "@kivobot/core/pages";
import { type WebSearchHit, WebToolError } from "@kivobot/core/web";

// The two search services (T52b, ADR 0025). Tavily with the user's own free key, and basic
// search over Wikipedia's public search API when there is no key. Each asks one fixed
// https address and never follows a redirect, so the key goes nowhere but Tavily.

export const TAVILY_URL = "https://api.tavily.com/search";
export const WIKIPEDIA_URL = "https://en.wikipedia.org/w/api.php";
export const SEARCH_TIMEOUT_MS = 10_000;
/** Wikimedia asks every client to name itself. KivoBot names itself and nothing about the user. */
export const SEARCH_USER_AGENT = "KivoBot/0.1 (desktop app; web search for the user's bots)";

/** Why a search did not run, for the RPC test and the tool. */
export type SearchProblem = "key_refused" | "limit" | "offline" | "service";

export class SearchFailure extends WebToolError {
  constructor(
    readonly problem: SearchProblem,
    message: string,
  ) {
    super(message);
    this.name = "SearchFailure";
  }
}

export interface SearchCall {
  query: string;
  count: number;
  signal: AbortSignal;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

async function send(
  call: SearchCall,
  url: string,
  init: RequestInit,
  service: string,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(call.timeoutMs ?? SEARCH_TIMEOUT_MS);
  let response: Response;
  try {
    response = await (call.fetch ?? fetch)(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.any([call.signal, timeout]),
    });
  } catch {
    if (timeout.aborted) {
      throw new SearchFailure(
        "offline",
        `${service} did not answer within 10 seconds. Try again in a minute.`,
      );
    }
    if (call.signal.aborted)
      throw new SearchFailure("service", "The search was stopped before it finished.");
    throw new SearchFailure(
      "offline",
      `Could not reach ${service}. Check that this Mac is online, then try again.`,
    );
  }
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => {});
    throw new SearchFailure(
      "key_refused",
      `${service} refused the key. Check it in Settings → Web search and save it again.`,
    );
  }
  // Tavily answers 432 when a plan's credits are used up and 433 for a pay-as-you-go limit.
  if (response.status === 429 || response.status === 432 || response.status === 433) {
    await response.body?.cancel().catch(() => {});
    throw new SearchFailure(
      "limit",
      `${service} says this key has no searches left for now. Try again later, or check the plan at ${service}.`,
    );
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new SearchFailure(
      "service",
      `${service} had a problem (status ${response.status}). Try again in a minute.`,
    );
  }
  try {
    return await response.json();
  } catch {
    throw new SearchFailure(
      "service",
      `${service} sent an answer KivoBot could not read. Try again in a minute.`,
    );
  }
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** Searches with Tavily. Each basic search costs one credit of the user's free plan. */
export async function tavilySearch(key: string, call: SearchCall): Promise<WebSearchHit[]> {
  const body = await send(
    call,
    TAVILY_URL,
    {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        query: call.query,
        max_results: call.count,
        search_depth: "basic",
        include_answer: false,
        include_raw_content: false,
        include_images: false,
      }),
    },
    "Tavily",
  );
  const results = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return [];
  return results
    .map((r: Record<string, unknown>) => ({
      title: text(r?.title),
      url: text(r?.url),
      snippet: text(r?.content),
    }))
    .filter((hit) => /^https?:\/\//.test(hit.url));
}

/** Wikipedia's snippet is HTML with <span class="searchmatch"> marks. */
function plain(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

/** Searches English Wikipedia. Needs no key and has no monthly limit. */
export async function wikipediaSearch(call: SearchCall): Promise<WebSearchHit[]> {
  const params = new URLSearchParams({
    action: "query",
    list: "search",
    srsearch: call.query,
    srlimit: String(call.count),
    srprop: "snippet",
    format: "json",
    formatversion: "2",
    utf8: "1",
  });
  const body = await send(
    call,
    `${WIKIPEDIA_URL}?${params}`,
    {
      method: "GET",
      headers: { "user-agent": SEARCH_USER_AGENT, "api-user-agent": SEARCH_USER_AGENT },
    },
    "Wikipedia",
  );
  const found = (body as { query?: { search?: unknown } } | null)?.query?.search;
  if (!Array.isArray(found)) return [];
  return found
    .filter((r: Record<string, unknown>) => typeof r?.title === "string")
    .map((r: Record<string, unknown>) => {
      const title = text(r.title);
      return {
        title,
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
        snippet: plain(text(r.snippet)),
      };
    });
}
