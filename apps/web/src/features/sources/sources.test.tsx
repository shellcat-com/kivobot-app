import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { BotMessageItem, Item, ToolCallItem } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { BotMessage } from "../chat/messages/BotMessage";
import { registerMessageAddOn } from "../chat/registry";
import { context, seed } from "../chat/testing/fixtures";
import { linksInText, MAX_SOURCES, sourcesOf, webToolOf } from "./extract";
import { SourcesList, SourcesRow } from "./SourcesRow";
import { selectSources } from "./select";

const html = (node: React.ReactNode) => renderToStaticMarkup(node);
const RUN = examples.ids.run;
let n = 0;
const id = () => `01JTEST${String(++n).padStart(6, "0")}`;

function tool(patch: Partial<ToolCallItem>): ToolCallItem {
  return {
    ...examples.items.tool_call,
    id: id(),
    runId: RUN,
    toolKind: "other",
    title: "Tool",
    input: {},
    status: "completed",
    output: null,
    diff: null,
    ...patch,
  };
}

function reply(text: string, patch: Partial<BotMessageItem> = {}): BotMessageItem {
  return {
    ...examples.items.bot_message,
    id: id(),
    runId: RUN,
    text,
    streaming: false,
    fromHelper: false,
    ...patch,
  };
}

describe("webToolOf", () => {
  test("by tool kind, or by a KivoBot tool's name in any engine", () => {
    expect(webToolOf({ toolKind: "web_fetch", title: "Fetch", input: {} })).toBe("fetch");
    expect(webToolOf({ toolKind: "web_search", title: "q", input: {} })).toBe("search");
    expect(webToolOf({ toolKind: "mcp", title: "KivoBot: web_search", input: {} })).toBe("search");
    expect(webToolOf({ toolKind: "mcp", title: "kivobot.web_fetch", input: {} })).toBe("fetch");
    expect(webToolOf({ toolKind: "mcp", title: "kivobot_web_search", input: {} })).toBe("search");
    expect(webToolOf({ toolKind: "other", title: "Look", input: { tool: "web_fetch" } })).toBe(
      "fetch",
    );
    expect(webToolOf({ toolKind: "shell", title: "Run ls", input: {} })).toBeNull();
  });
});

describe("linksInText", () => {
  test("Claude's WebSearch links, Markdown links, and an address under its title", () => {
    const claude =
      'Web search results for query: "rain"\n\nLinks: [{"title":"Rain - Wikipedia","url":"https://en.wikipedia.org/wiki/Rain"}]';
    expect(linksInText(claude)[0]).toEqual({
      url: "https://en.wikipedia.org/wiki/Rain",
      title: "Rain - Wikipedia",
    });
    expect(linksInText("See [the guide](https://example.com/guide).")[0]).toEqual({
      url: "https://example.com/guide",
      title: "the guide",
    });
    const kivo = "1. Weather today\nhttps://weather.example.org/today\nSunny all day.";
    expect(linksInText(kivo)).toEqual([
      { url: "https://weather.example.org/today", title: "Weather today" },
    ]);
  });

  test("an address in a sentence has no title, and loses its full stop", () => {
    expect(linksInText("Read https://example.com/a. Then stop.")).toEqual([
      { url: "https://example.com/a", title: null },
    ]);
  });
});

describe("sourcesOf", () => {
  test("each engine's web tools, then links in the reply, in order", () => {
    const items: Item[] = [
      // Claude Code WebFetch
      tool({
        toolKind: "web_fetch",
        title: "Fetch https://www.bbc.co.uk/news",
        input: { url: "https://www.bbc.co.uk/news", prompt: "x" },
      }),
      // Codex opening a page
      tool({
        toolKind: "web_search",
        title: "https://openai.com/blog",
        input: { query: "https://openai.com/blog" },
      }),
      // ACP fetch
      tool({
        toolKind: "web_fetch",
        title: "webfetch",
        input: { url: "https://docs.example.dev/start" },
      }),
      // KivoBot's own web_search, through MCP
      tool({
        toolKind: "mcp",
        title: "KivoBot: web_search",
        input: { query: "rain" },
        output: "Rain\nhttps://en.wikipedia.org/wiki/Rain\nWater falling from clouds.",
      }),
      // KivoBot's own web_fetch
      tool({
        toolKind: "mcp",
        title: "KivoBot: web_fetch",
        input: { url: "https://news.example.com/story" },
        output: "Title: A story\nhttps://news.example.com/story\n\nText",
      }),
      // Not a web tool: its addresses are not sources.
      tool({
        toolKind: "shell",
        title: "Run curl",
        input: { command: "curl https://skip.example" },
        output: "https://skip.example",
      }),
      reply("More at [the map](https://maps.example.com/x) and https://www.bbc.co.uk/news/."),
    ];
    const out = sourcesOf(items);
    expect(out.map((s) => s.url)).toEqual([
      "https://www.bbc.co.uk/news",
      "https://openai.com/blog",
      "https://docs.example.dev/start",
      "https://en.wikipedia.org/wiki/Rain",
      "https://news.example.com/story",
      "https://maps.example.com/x",
    ]);
    expect(out[0]?.host).toBe("bbc.co.uk");
    expect(out[3]?.title).toBe("Rain");
    expect(out[4]?.title).toBe("A story");
    // A site icon only for a host a web tool fetched a page from. A host that a search
    // result or the reply only names gets a letter tile.
    expect(out.map((s) => s.iconHost)).toEqual([
      "www.bbc.co.uk",
      "openai.com",
      "docs.example.dev",
      null,
      "news.example.com",
      null,
    ]);
  });

  test("a reply cannot get an icon fetched by naming a site; nor can a fetch that failed", () => {
    const failed = tool({
      toolKind: "web_fetch",
      input: { url: "https://down.example.com/a" },
      status: "failed",
    });
    const out = sourcesOf([
      failed,
      reply("See https://tracker.example.net/pixel and https://down.example.com/b."),
    ]);
    expect(out.map((s) => [s.host, s.iconHost])).toEqual([
      ["down.example.com", null],
      ["tracker.example.net", null],
      ["down.example.com", null],
    ]);
    // Another page of a fetched site shares its icon.
    const fetched = tool({ toolKind: "web_fetch", input: { url: "https://ok.example.com/a" } });
    expect(sourcesOf([fetched, reply("Also https://ok.example.com/b")])[1]?.iconHost).toBe(
      "ok.example.com",
    );
  });

  test("http and https only, one per address, at most 20", () => {
    const many = Array.from({ length: 30 }, (_, i) => `https://site${i}.example.com/`).join("\n\n");
    const items: Item[] = [
      reply(
        `[a](javascript:alert(1)) ftp://files.example.com file:///etc/hosts https://a.example.com/x#top https://a.example.com/x/\n\n${many}`,
      ),
    ];
    const out = sourcesOf(items);
    expect(out).toHaveLength(MAX_SOURCES);
    expect(out[0]?.url).toBe("https://a.example.com/x");
    expect(out.every((s) => s.url.startsWith("https://"))).toBe(true);
  });

  test("links inside code are not sources", () => {
    expect(
      sourcesOf([reply("Run `curl https://a.example.com`\n\n```\nhttps://b.example.com\n```")]),
    ).toEqual([]);
  });
});

describe("selectSources", () => {
  test("the same array while the items do not change what it finds", () => {
    const a = reply("See https://a.example.com");
    const first = selectSources({ [a.id]: a }, RUN);
    const other = tool({ toolKind: "shell" });
    const second = selectSources({ [a.id]: a, [other.id]: other }, RUN);
    expect(second).toBe(first);
    expect(selectSources({}, RUN)).toEqual([]);
    expect(selectSources({ [a.id]: a }, null)).toEqual([]);
  });
});

describe("SourcesList", () => {
  const list = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      url: `https://www.site${i}.example.com/page`,
      host: `site${i}.example.com`,
      iconHost: `www.site${i}.example.com`,
      title: i === 0 ? "First page" : null,
    }));

  test("no sources: no row at all", () => {
    expect(html(<SourcesList sources={[]} />)).toBe("");
  });

  test("up to 6 chips, each opening in a new tab, with a letter tile until the icon loads", () => {
    const out = html(<SourcesList sources={list(3)} />);
    expect(out.match(/data-testid="source-chip"/g)).toHaveLength(3);
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).toContain(">site0.example.com<");
    expect(out).toContain('src="/site-icons/www.site0.example.com"');
    expect(out).toContain('data-icon="loading"');
    expect(out).toContain(">S<");
    expect(out).toContain("opacity-0");
    expect(out).not.toContain("sources-more");
  });

  test("a source the run did not fetch from shows a letter tile and asks for no icon", () => {
    const named = list(1).map((s) => ({ ...s, iconHost: null }));
    const out = html(<SourcesList sources={named} />);
    expect(out).toContain('data-icon="none"');
    expect(out).toContain(">S<");
    expect(out).not.toContain("<img");
    expect(out).not.toContain("/site-icons/");
  });

  test("more than 6: six chips and +N more", () => {
    const out = html(<SourcesList sources={list(9)} />);
    expect(out.match(/data-testid="source-chip"/g)).toHaveLength(6);
    expect(out).toContain(">+3 more<");
    expect(out).not.toContain("transition");
  });
});

describe("the Sources add-on under the last reply of a run", () => {
  let off: (() => void) | null = null;
  beforeEach(() => {
    off = registerMessageAddOn({ id: "sources", Component: SourcesRow });
  });
  afterEach(() => off?.());

  test("shows under the run's last reply only, and not while it streams", () => {
    const fetch = tool({ toolKind: "web_fetch", input: { url: "https://example.com/a" } });
    const first = reply("Looking.");
    const last = reply("Done. See https://example.org/b");
    seed({ items: { [fetch.id]: fetch, [first.id]: first, [last.id]: last } });
    expect(html(<BotMessage item={last} context={context} />)).toContain(
      'data-testid="sources-row"',
    );
    expect(html(<BotMessage item={first} context={context} />)).not.toContain("sources-row");
    const streaming = { ...last, streaming: true };
    seed({ items: { [fetch.id]: fetch, [first.id]: first, [last.id]: streaming } });
    expect(html(<BotMessage item={streaming} context={context} />)).not.toContain("sources-row");
  });

  test("a run with no sources draws nothing", () => {
    const only = reply("No links here.");
    seed({ items: { [only.id]: only } });
    expect(html(<BotMessage item={only} context={context} />)).not.toContain("sources-row");
  });
});
