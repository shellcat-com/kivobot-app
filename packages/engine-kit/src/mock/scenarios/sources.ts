import type { Scenario, ScenarioContext } from "../scenario";

// `/mock sources [few|none]` (M2, T52): web tool calls in the shapes the engines send, then a
// reply with links, for the Sources row. Nothing is fetched. The addresses are on example
// domains, so the row shows letter tiles where no icon comes back.
// - default: 9 sources, so the row shows 6 chips and "+3 more",
// - few: 2 sources,
// - none: no web tools and no links, so there is no row.

async function call(
  ctx: ScenarioContext,
  start: { toolKind: "web_fetch" | "web_search" | "mcp"; title: string; input: unknown },
  output: string,
): Promise<void> {
  const callId = ctx.callId();
  ctx.emit({ type: "tool_start", callId, ...start });
  await ctx.sleep(150);
  ctx.emit({ type: "tool_end", callId, status: "completed", output });
}

export const sources: Scenario = {
  name: "sources",
  summary: "Runs web search and fetch tool calls, then replies with links (few, none).",
  async run(ctx) {
    const mode = ctx.args[0] ?? "";
    if (mode === "none") {
      await ctx.say("Rain forms when water vapour cools and joins into drops.");
      return;
    }
    if (mode === "few") {
      await call(
        ctx,
        {
          toolKind: "web_fetch",
          title: "Fetch https://weather.example.com/rain",
          input: { url: "https://weather.example.com/rain", prompt: "How does rain form?" },
        },
        "Rain forms when water vapour cools.",
      );
      await ctx.say(
        "Rain forms when water vapour cools and joins into drops. See also [the cloud guide](https://clouds.example.org/guide).",
      );
      return;
    }
    // Claude Code's WebSearch: the links come back as JSON.
    await call(
      ctx,
      {
        toolKind: "web_search",
        title: "Search the web for how rain forms",
        input: { query: "how rain forms" },
      },
      `Web search results for query: "how rain forms"\n\nLinks: ${JSON.stringify([
        { title: "How rain forms", url: "https://weather.example.com/rain" },
        { title: "The water cycle", url: "https://www.water.example.org/cycle" },
        { title: "Clouds, explained", url: "https://clouds.example.net/explained" },
      ])}`,
    );
    // Claude Code's WebFetch.
    await call(
      ctx,
      {
        toolKind: "web_fetch",
        title: "Fetch https://weather.example.com/rain",
        input: { url: "https://weather.example.com/rain", prompt: "Summarise" },
      },
      "Rain forms when water vapour cools and joins into drops.",
    );
    // KivoBot's own web_search, through MCP: each address on its own line.
    await call(
      ctx,
      {
        toolKind: "mcp",
        title: "KivoBot: web_search",
        input: { tool: "web_search", query: "rain in spring" },
      },
      [
        "1. Spring showers",
        "https://seasons.example.com/spring",
        "Why spring brings more rain.",
        "",
        "2. Rain gauges at home",
        "https://garden.example.org/rain-gauge",
        "Measure rain with a jar.",
      ].join("\n"),
    );
    // KivoBot's own web_fetch.
    await call(
      ctx,
      {
        toolKind: "mcp",
        title: "KivoBot: web_fetch",
        input: { tool: "web_fetch", url: "https://news.example.net/storms" },
      },
      "Title: Storm season starts early\nhttps://news.example.net/storms\n\nStorms came two weeks early.",
    );
    await ctx.say(
      [
        "Rain forms when water vapour cools and joins into drops heavy enough to fall.",
        "",
        "Spring is wetter because warm air holds more water. Read more in [the farm report](https://farm.example.com/report), [the almanac](https://almanac.example.com/spring), and https://maps.example.org/rain.",
      ].join("\n"),
    );
  },
};
