import { describe, expect, test } from "bun:test";
import type { Runtime } from "@kivobot/core";
import type { CardOutcome } from "@kivobot/core/approvals";
import type { RunRecord } from "@kivobot/core/ports";
import { type ApprovedSite, attachScreenPort } from "@kivobot/core/screen";
import type { TeamBus } from "@kivobot/core/team";
import { testRuntime } from "@kivobot/core/testing";
import {
  attachWebSearch,
  BASIC_SEARCH_NOTE,
  type WebPage,
  type WebSearchAnswer,
  type WebSearchPort,
  WebToolError,
} from "@kivobot/core/web";
import type { ToolContext, ToolDef } from "./tools/types";
import {
  ADDRESS_PART_MAX,
  FETCH_CHUNK_CHARS,
  fetchAddress,
  formatPage,
  formatSearch,
  SEARCH_MAX_CHARS,
  SNIPPET_MAX_CHARS,
  webTools,
} from "./tools/web";

// web_search and web_fetch (T52b): the words a bot reads, the size caps, and the refusals. The
// daemon's network side is tested in apps/daemon/src/web-search.

/** A run as the tools see it. Only the id and the mode matter here. */
const runIn = (permissionMode: RunRecord["permissionMode"], id = "run-1") =>
  ({ id, permissionMode }) as RunRecord;

/** A stand-in for the user at the card: what they answer, and the cards that were shown. */
interface FakeUser {
  answer: CardOutcome | "later";
  cards: Array<{ runId: string; toolKind: string; title: string; detail: string }>;
  /** With "later": the answer that comes after the call returned. */
  late: ((outcome: CardOutcome) => Promise<{ text: string } | null>) | null;
}

function setup(
  port: Partial<WebSearchPort> | null,
  options: { mode?: RunRecord["permissionMode"] | null; screen?: boolean } = {},
) {
  const real = testRuntime().runtime;
  const user: FakeUser = {
    answer: { status: "allowed", decision: "allow_once" },
    cards: [],
    late: null,
  };
  // The real runtime, with an orchestrator that shows the card to the stand-in user.
  const runtime: Runtime = Object.create(real, {
    orchestrator: {
      value: {
        openToolApproval(runId: string, spec: { toolKind: string; title: string; detail: string }) {
          user.cards.push({
            runId,
            toolKind: spec.toolKind,
            title: spec.title,
            detail: spec.detail,
          });
          const outcome =
            user.answer === "later" ? new Promise<CardOutcome>(() => {}) : user.answer;
          return { approval: { id: `card-${user.cards.length}` }, outcome };
        },
      },
    },
  });
  const bus = {
    waiter: {
      async waitOrLater(
        _ctx: unknown,
        answer: Promise<CardOutcome> | CardOutcome,
        followUp: (value: CardOutcome, late: boolean) => { text: string } | null,
      ) {
        if (user.answer === "later") {
          user.late = async (outcome) => followUp(outcome, true);
          return { late: true };
        }
        return { late: false, outcome: followUp(await answer, false) };
      },
    },
  } as unknown as TeamBus;
  const sites: ApprovedSite[] = [];
  if (options.screen !== false) {
    attachScreenPort(runtime, {
      refusal: () => "Using a browser is off.",
      act: async () => ({ text: "", isError: true }),
      sites: () => sites,
      allowSite: (_botId, site, local) => void sites.push({ site, local }),
    });
  }
  if (port) {
    attachWebSearch(runtime, {
      search: port.search ?? (async () => ({ provider: "basic", hits: [], note: null })),
      fetchPage:
        port.fetchPage ?? (async (url) => ({ url, title: null, text: "" }) satisfies WebPage),
    });
  }
  const bot = real.bots.create({
    name: "Kivo",
    avatar: { shape: "crane", color: "teal" },
    connectionId: "mock-a",
  });
  // Full auto by default, so the tests of the words and the caps need no card.
  const mode = options.mode === undefined ? "full_auto" : options.mode;
  const ctx: ToolContext & { user: FakeUser; sites: ApprovedSite[] } = {
    token: { botId: bot.id, sessionId: "s1", scope: "bot" },
    bot,
    run: mode === null ? null : runIn(mode),
    signal: new AbortController().signal,
    holdMs: undefined,
    services: { runtime, tokens: { lookup: () => null }, bus },
    user,
    sites,
  };
  return ctx;
}

function tool(name: string): ToolDef {
  const found = webTools.tools.find((t) => t.name === name);
  if (!found) throw new Error(`no ${name}`);
  return found;
}

const run = (name: string, args: unknown, ctx: ToolContext) => tool(name).run(args as never, ctx);

const hit = (i: number, snippet = `Snippet ${i}`) => ({
  title: `Result ${i}`,
  url: `https://site${i}.example/page`,
  snippet,
});

describe("the web tools", () => {
  test("two tools, each described in 60 to 600 characters, saying when to use another", () => {
    expect(webTools.tools.map((t) => t.name)).toEqual(["web_search", "web_fetch"]);
    expect(webTools.scopes).toEqual(["bot"]);
    for (const t of webTools.tools) {
      expect(t.description.length).toBeGreaterThanOrEqual(60);
      expect(t.description.length).toBeLessThanOrEqual(600);
      expect(t.description).toContain("Use your program's own web");
      expect(t.annotations.readOnlyHint).toBe(true);
    }
  });

  test("inputs: a query of 1 to 300 characters, a count of 1 to 10, an offset of 0 or more", () => {
    const search = tool("web_search").input;
    expect(search.safeParse({ query: "boots" }).success).toBe(true);
    expect(search.safeParse({ query: "boots", count: 10 }).success).toBe(true);
    expect(search.safeParse({ query: "" }).success).toBe(false);
    expect(search.safeParse({ query: "x".repeat(301) }).success).toBe(false);
    expect(search.safeParse({ query: "boots", count: 11 }).success).toBe(false);
    expect(search.safeParse({ query: "boots", extra: 1 }).success).toBe(false);
    const fetchInput = tool("web_fetch").input;
    expect(fetchInput.safeParse({ url: "https://example.com", offset: 7000 }).success).toBe(true);
    expect(fetchInput.safeParse({ url: "https://example.com", offset: -1 }).success).toBe(false);
  });
});

describe("web_search", () => {
  test("numbered results: the title, the address on its own line, then the snippet", async () => {
    let asked: { query: string; count: number } | null = null;
    const ctx = setup({
      search: async (query, count) => {
        asked = { query, count };
        return { provider: "tavily", hits: [hit(1), hit(2)], note: null };
      },
    });
    const out = await run("web_search", { query: "hiking boots" }, ctx);
    expect(asked as unknown).toEqual({ query: "hiking boots", count: 5 });
    expect(out).toEqual({
      isError: false,
      text: [
        'Results for "hiking boots":',
        "",
        "1. Result 1",
        "https://site1.example/page",
        "Snippet 1",
        "",
        "2. Result 2",
        "https://site2.example/page",
        "Snippet 2",
      ].join("\n"),
    });
  });

  test("without a key, the result starts with the basic search line", async () => {
    const ctx = setup({
      search: async () => ({ provider: "basic", hits: [hit(1)], note: BASIC_SEARCH_NOTE }),
    });
    const out = await run("web_search", { query: "kites", count: 1 }, ctx);
    expect(
      out.text.startsWith(
        "Basic search (Wikipedia only). For full web search, the user can add a free key in Settings → Web search.\n\n",
      ),
    ).toBe(true);
    const none = setup({
      search: async () => ({ provider: "basic", hits: [], note: BASIC_SEARCH_NOTE }),
    });
    expect((await run("web_search", { query: "zzqx" }, none)).text).toBe(
      `${BASIC_SEARCH_NOTE}\n\nNo results for "zzqx". Try fewer or different words.`,
    );
  });

  test("snippets stop at 300 characters and the whole result at 4,000", () => {
    const long = "word ".repeat(400);
    const answer: WebSearchAnswer = {
      provider: "tavily",
      hits: Array.from({ length: 10 }, (_, i) => ({
        title: `${"Title ".repeat(60)}${i}`,
        url: `https://site${i}.example/${"p".repeat(600)}`,
        snippet: long,
      })),
      note: null,
    };
    const text = formatSearch("boots", answer, 10);
    expect(text.length).toBeLessThanOrEqual(SEARCH_MAX_CHARS);
    const blocks = text.split("\n\n").slice(1);
    expect(blocks.length).toBeGreaterThan(1);
    expect(blocks.length).toBeLessThan(10);
    for (const block of blocks) {
      const [, , snippet = ""] = block.split("\n");
      expect(snippet.length).toBeLessThanOrEqual(SNIPPET_MAX_CHARS);
      expect(snippet.endsWith("…")).toBe(true);
    }
    // Asked for fewer, it gives fewer.
    expect(formatSearch("boots", { ...answer, hits: [hit(1), hit(2), hit(3)] }, 2)).not.toContain(
      "3. Result 3",
    );
  });

  test("a failure reads as one plain line, with no stack or JSON", async () => {
    const ctx = setup({
      search: async () => {
        throw new WebToolError(
          "Could not reach Wikipedia. Check that this Mac is online, then try again.",
        );
      },
    });
    expect(await run("web_search", { query: "x" }, ctx)).toEqual({
      isError: true,
      text: "Could not reach Wikipedia. Check that this Mac is online, then try again.",
    });
    const odd = setup({
      search: async () => {
        throw new Error('{"stack":"at foo (bar.ts:1)"}');
      },
    });
    const out = await run("web_search", { query: "x" }, odd);
    expect(out.isError).toBe(true);
    expect(out.text).not.toContain("stack");
    expect(out.text).toContain("Try again");
    expect(await run("web_search", { query: "x" }, setup(null))).toEqual({
      isError: true,
      text: "Web search is not available in this build.",
    });
  });
});

describe("web_fetch", () => {
  const page = (text: string): WebPage => ({
    url: "https://example.com/guide",
    title: "The guide",
    text,
  });

  test("a short page comes whole, with its title and address", async () => {
    const ctx = setup({ fetchPage: async () => page("Fit comes first.") });
    expect(await run("web_fetch", { url: "https://example.com/guide" }, ctx)).toEqual({
      isError: false,
      text: "Title: The guide\nAddress: https://example.com/guide\n\nFit comes first.",
    });
  });

  test("a long page is cut at a word, says how many characters are left, and the offset reads on", async () => {
    const words = Array.from({ length: 4_000 }, (_, i) => `w${i}`).join(" ");
    const first = formatPage(page(words), 0);
    expect(first.text.length).toBeLessThan(8_000);
    const next = Number(/call again with offset (\d+)\.$/.exec(first.text)?.[1]);
    expect(next).toBeGreaterThan(FETCH_CHUNK_CHARS - 200);
    expect(next).toBeLessThanOrEqual(FETCH_CHUNK_CHARS);
    expect(words[next]).toBe(" ");
    expect(first.text).toContain(
      `${(words.length - next).toLocaleString("en-US")} more characters; call again with offset ${next}.`,
    );
    expect(first.text).toContain(
      `Characters 0 to ${next.toLocaleString("en-US")} of ${words.length.toLocaleString("en-US")}.`,
    );

    // Reading on from each offset gives every word once, in order.
    let offset = 0;
    const seen: string[] = [];
    for (let i = 0; i < 10; i++) {
      const out = formatPage(page(words), offset);
      expect(out.text.length).toBeLessThan(8_000);
      const body = out.text.split("\n\n")[1] ?? "";
      seen.push(...body.split(" "));
      const more = /call again with offset (\d+)\.$/.exec(out.text);
      if (!more) break;
      offset = Number(more[1]);
    }
    expect(seen.join(" ")).toBe(words);

    expect(formatPage(page(words), words.length + 5)).toEqual({
      isError: true,
      text: `This page has ${words.length.toLocaleString("en-US")} characters of text, so offset ${(words.length + 5).toLocaleString("en-US")} is past the end. Call again with an offset below ${words.length}.`,
    });
  });

  test("the tool passes the offset and the refusal through", async () => {
    const asked: string[] = [];
    const ctx = setup({
      fetchPage: async (url) => {
        asked.push(url);
        if (url.includes("private")) {
          throw new WebToolError("That address is on a private network.");
        }
        return page("abcdef ".repeat(2_000));
      },
    });
    const out = await run("web_fetch", { url: "https://example.com/guide", offset: 7 }, ctx);
    expect(out.text).toContain("Characters 7 to");
    expect(await run("web_fetch", { url: "https://private.example.com/" }, ctx)).toEqual({
      isError: true,
      text: "That address is on a private network.",
    });
    // An address that is not a web address is refused before anything is asked.
    expect(await run("web_fetch", { url: "file:///etc/hosts" }, ctx)).toEqual({
      isError: true,
      text: "web_fetch reads http and https addresses only, not file. For a file on this Mac, use your own file tools.",
    });
    expect((await run("web_fetch", { url: "not an address" }, ctx)).text).toContain(
      "That is not a web address.",
    );
    expect(asked).toEqual(["https://example.com/guide", "https://private.example.com/"]);
  });

  test("a page with no text says to try the browser", () => {
    expect(formatPage(page(""), 0).text).toContain("try browser_open instead");
  });
});

describe("which sites web_fetch may read without asking (ADR 0025)", () => {
  const read = (ctx: ToolContext, url: string) => run("web_fetch", { url }, ctx);
  const reader = () => {
    const asked: string[] = [];
    const port: Partial<WebSearchPort> = {
      search: async () => ({
        provider: "tavily",
        hits: [
          { title: "Boots", url: "https://www.found.example.com/boots", snippet: "s" },
          { title: "Second", url: "https://second.example.org/a", snippet: "s" },
          { title: "Third", url: "https://third.example.org/a", snippet: "s" },
        ],
        note: null,
      }),
      fetchPage: async (url) => {
        asked.push(url);
        return { url, title: "Page", text: "Text." };
      },
    };
    return { asked, port };
  };

  test("a site from this run's web_search is read with no card; another run's is not", async () => {
    const { asked, port } = reader();
    const ctx = setup(port, { mode: "ask" });
    await run("web_search", { query: "boots", count: 2 }, ctx);
    expect((await read(ctx, "https://found.example.com/other-page")).isError).toBe(false);
    expect((await read(ctx, "http://second.example.org/b")).isError).toBe(false);
    expect(ctx.user.cards).toEqual([]);
    // http is read over https, and the address that was checked is the one that is read.
    expect(asked).toEqual(["https://found.example.com/other-page", "https://second.example.org/b"]);
    // The third result was not given to the bot (count 2), so its site still asks.
    await read(ctx, "https://third.example.org/a");
    expect(ctx.user.cards).toHaveLength(1);
    // A subdomain is a site of its own.
    await read(ctx, "https://evil.found.example.com/");
    expect(ctx.user.cards).toHaveLength(2);
    // Another run starts with no searched sites.
    ctx.user.answer = { status: "denied" };
    const next = { ...ctx, run: runIn("ask", "run-2") };
    expect((await read(next, "https://second.example.org/b")).isError).toBe(true);
    expect(ctx.user.cards).toHaveLength(3);
  });

  test("an unknown site raises the browser's site card; Allow reads it and remembers the site", async () => {
    const { asked, port } = reader();
    const ctx = setup(port, { mode: "ask" });
    const out = await read(ctx, "https://news.example.com/story?id=7");
    expect(ctx.user.cards).toEqual([
      {
        runId: "run-1",
        toolKind: "browser",
        title: "Allow news.example.com for this bot",
        detail: "https://news.example.com/story?id=7",
      },
    ]);
    expect(out.isError).toBe(false);
    expect(out.text).toContain("Title: Page");
    expect(ctx.sites).toEqual([{ site: "news.example.com", local: false }]);
    // The same site again, in any run, asks nothing: it is on the bot's list.
    await read({ ...ctx, run: runIn("ask", "run-9") }, "https://news.example.com/other");
    expect(ctx.user.cards).toHaveLength(1);
    expect(asked).toHaveLength(2);
  });

  test("Don't allow, a closed card, and a late answer each read nothing", async () => {
    const { asked, port } = reader();
    const ctx = setup(port, { mode: "ask" });
    ctx.user.answer = { status: "denied" };
    expect(await read(ctx, "https://out.example.com/x")).toEqual({
      isError: true,
      text: "The user did not allow out.example.com. Do not read it again unless they ask.",
    });
    ctx.user.answer = { status: "cancelled" };
    expect((await read(ctx, "https://out.example.com/x")).text).toBe(
      "The card for out.example.com was closed without an answer.",
    );
    ctx.user.answer = "later";
    const waiting = await read(ctx, "https://out.example.com/x");
    expect(waiting).toEqual({
      isError: false,
      text: "The user has not answered the card for out.example.com yet. Finish your turn; you get a message when they do.",
    });
    expect(asked).toEqual([]);
    expect(ctx.sites).toEqual([]);
    // The answer comes after the turn: the site is remembered and the bot is told to call again.
    const told = await ctx.user.late?.({ status: "allowed", decision: "allow_once" });
    expect(told?.text).toBe(
      "The user allowed out.example.com after your turn ended. Call web_fetch with https://out.example.com/x to read it.",
    );
    expect(ctx.sites).toEqual([{ site: "out.example.com", local: false }]);
    expect(asked).toEqual([]);
  });

  test("Full auto reads any public site with no card", async () => {
    const { asked, port } = reader();
    const ctx = setup(port, { mode: "full_auto" });
    expect((await read(ctx, "https://anywhere.example.com/")).isError).toBe(false);
    expect(ctx.user.cards).toEqual([]);
    expect(ctx.sites).toEqual([]);
    expect(asked).toEqual(["https://anywhere.example.com/"]);
  });

  test("with no active run the user cannot be asked, so an unknown site is refused", async () => {
    const { asked, port } = reader();
    const ctx = setup(port, { mode: null });
    const out = await read(ctx, "https://anywhere.example.com/");
    expect(out.isError).toBe(true);
    expect(out.text).toContain("No run of yours is active");
    expect(asked).toEqual([]);
    // A site already on the bot's list needs no card, so it is read.
    ctx.sites.push({ site: "known.example.com", local: false });
    expect((await read(ctx, "https://www.known.example.com/a")).isError).toBe(false);
  });

  test("a build with no browser list keeps the allowed sites in memory", async () => {
    const { port } = reader();
    const ctx = setup(port, { mode: "ask", screen: false });
    await read(ctx, "https://mem.example.com/a");
    await read(ctx, "https://mem.example.com/b");
    expect(ctx.user.cards).toHaveLength(1);
  });

  test("a path part or a query over 512 characters is refused, in any mode", async () => {
    const { asked, port } = reader();
    const ctx = setup(port, { mode: "full_auto" });
    const long = "a".repeat(ADDRESS_PART_MAX + 1);
    const refusal = `web_fetch does not read an address with a path part or a query longer than ${ADDRESS_PART_MAX} characters. Use a shorter address for the page.`;
    for (const url of [
      `https://example.com/${long}`,
      `https://example.com/a/${long}/b`,
      `https://example.com/a?q=${long}`,
      `https://example.com/a?${"k=v&".repeat(200)}`,
    ]) {
      expect(await read(ctx, url)).toEqual({ isError: true, text: refusal });
    }
    expect(asked).toEqual([]);
    expect(ctx.user.cards).toEqual([]);
    // At the limit it passes; the fragment is dropped and never sent.
    const edge = fetchAddress(`https://example.com/${"a".repeat(ADDRESS_PART_MAX)}?q=1#${long}`);
    expect(edge).toBeInstanceOf(URL);
    expect((edge as URL).hash).toBe("");
  });
});
