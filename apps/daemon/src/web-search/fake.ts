import { TAVILY_URL, WIKIPEDIA_URL } from "./providers";

// A fake Tavily and Wikipedia for dev daemons in the browser tests (KIVOBOT_FAKE_WEB_SEARCH=1).
// No network. The key "tvly-good" works, "tvly-limit" is over its plan, any other is refused.

export const FAKE_GOOD_KEY = "tvly-good";
export const FAKE_LIMIT_KEY = "tvly-limit";

export const fakeTavilyFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith(TAVILY_URL)) {
    const auth = new Headers(init?.headers).get("authorization");
    if (auth === `Bearer ${FAKE_LIMIT_KEY}`) return new Response("{}", { status: 432 });
    if (auth !== `Bearer ${FAKE_GOOD_KEY}`) return new Response("{}", { status: 401 });
    const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string; max_results?: number };
    const results = Array.from({ length: Math.min(body.max_results ?? 5, 3) }, (_, i) => ({
      title: `Result ${i + 1} for ${body.query ?? ""}`,
      url: `https://example.com/result-${i + 1}`,
      content: "A short snippet from the fake search service.",
      score: 0.9,
    }));
    return Response.json({ query: body.query, results });
  }
  if (url.startsWith(WIKIPEDIA_URL)) {
    return Response.json({
      query: {
        search: [{ title: "Example", snippet: 'An <span class="searchmatch">example</span>' }],
      },
    });
  }
  return new Response("Not found", { status: 404 });
}) as typeof fetch;
