import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LogFields, Logger } from "@kivobot/core/ports";
import { testRuntime } from "@kivobot/core/testing";
import { BASIC_SEARCH_NOTE, WebToolError } from "@kivobot/core/web";
import { configFromEnv } from "../config";
import type { RpcContext } from "../rpc";
import { handlers } from "../rpc/webSearch";
import { type Daemon, startDaemon } from "../server";
import { signIn, TestClient } from "../testing/ws-client";
import { COUNTER_KEY, type MetaStore, MonthlyCounter, monthOf } from "./counter";
import { FAKE_GOOD_KEY } from "./fake";
import { fetchPage, looksLikeText } from "./fetch-page";
import { htmlToText } from "./html";
import { WebSearchService, webSearchServiceOf } from "./index";
import { KEYCHAIN_SERVICE, keychainKeyStore, memoryKeyStore } from "./key";
import { TAVILY_URL, tavilySearch, WIKIPEDIA_URL, wikipediaSearch } from "./providers";

// Web search and web_fetch (T52b, ADR 0025). Every network call here is a fake: no test
// reaches Tavily, Wikipedia, or any site.

const never = new AbortController().signal;

function memoryMeta(): MetaStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return { values, get: (k) => values.get(k) ?? null, set: (k, v) => void values.set(k, v) };
}

function captureLog(): Logger & { lines: string[] } {
  const lines: string[] = [];
  const write = (level: string) => (event: string, fields?: LogFields) =>
    lines.push(JSON.stringify({ level, event, ...fields }));
  return { lines, info: write("info"), warn: write("warn"), error: write("error") };
}

/** A fake network: answers by host name, and records every request. */
function fakeNet(answers: Record<string, () => Response>) {
  const calls: { url: string; host: string | null; init: RequestInit | undefined }[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const host = new Headers(init?.headers).get("host") ?? new URL(url).host;
    calls.push({ url, host, init });
    const answer = answers[host];
    return answer ? answer() : new Response("nothing here", { status: 404 });
  }) as typeof fetch;
  return { fetch: fetchFn, calls };
}

const PUBLIC_DNS: Record<string, string[]> = {
  "example.com": ["93.184.215.14"],
  "news.example": ["93.184.215.15"],
  "intranet.example": ["192.168.1.20"],
  "sneaky.example": ["127.0.0.1"],
};
const lookup = async (host: string) => {
  const found = PUBLIC_DNS[host];
  if (!found) throw new Error("not found");
  return found;
};

async function refusalOf(url: string, net = fakeNet({})): Promise<string> {
  try {
    await fetchPage(url, never, { fetch: net.fetch, lookup });
    return "no refusal";
  } catch (error) {
    expect(error).toBeInstanceOf(WebToolError);
    return (error as Error).message;
  }
}

describe("web_fetch's address rules", () => {
  test("refuses this Mac, the local network, and files, before any request", async () => {
    const net = fakeNet({});
    expect(await refusalOf("http://127.0.0.1", net)).toContain("points to this Mac");
    expect(await refusalOf("http://127.0.0.1:8080/admin", net)).toContain("points to this Mac");
    expect(await refusalOf("http://192.168.1.1", net)).toContain("private network address");
    expect(await refusalOf("http://169.254.169.254/latest/meta-data", net)).toContain(
      "link-local, metadata",
    );
    expect(await refusalOf("file:///etc/hosts", net)).toContain("http and https addresses only");
    expect(await refusalOf("ftp://example.com/x", net)).toContain("http and https addresses only");
    expect(await refusalOf("https://sneaky.example/", net)).toContain("points to this Mac");
    expect(await refusalOf("not a url", net)).toContain("not a web address");
    expect(net.calls).toEqual([]);
  });

  test("refuses a redirect to a private address and never requests it", async () => {
    const net = fakeNet({
      "example.com": () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://intranet.example/secret" },
        }),
      "news.example": () =>
        new Response(null, { status: 301, headers: { location: "https://192.168.1.1/" } }),
    });
    expect(await refusalOf("https://example.com/start", net)).toContain("private network address");
    expect(await refusalOf("https://news.example/", net)).toContain("private network address");
    expect(net.calls.map((c) => c.host)).toEqual(["example.com", "news.example"]);
  });

  test("a redirect to plain http is refused too", async () => {
    const net = fakeNet({
      "example.com": () =>
        new Response(null, { status: 302, headers: { location: "http://192.168.1.1/" } }),
    });
    expect(await refusalOf("https://example.com/", net)).toContain("plain http address");
  });

  test("an http address is read over https, with GET, from the address the check approved", async () => {
    const net = fakeNet({
      "example.com": () =>
        new Response("<title>Hi</title><p>Hello there</p>", {
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
    });
    const page = await fetchPage("http://example.com/page#part", never, {
      fetch: net.fetch,
      lookup,
    });
    expect(page).toEqual({ url: "https://example.com/page", title: "Hi", text: "Hello there" });
    expect(net.calls).toHaveLength(1);
    expect(net.calls[0]?.url).toBe("https://93.184.215.14/page");
    expect(net.calls[0]?.init?.method).toBe("GET");
  });

  test("a status, a file type, and a slow page each get a plain reason", async () => {
    const net = fakeNet({
      "example.com": () => new Response("gone", { status: 404 }),
      "news.example": () =>
        new Response("%PDF", { headers: { "content-type": "application/pdf" } }),
    });
    expect(await refusalOf("https://example.com/", net)).toContain("no page at this address");
    expect(await refusalOf("https://news.example/", net)).toContain("application/pdf file");
    const slow = (async (_u: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("t", "AbortError")));
      })) as typeof fetch;
    await expect(
      fetchPage("https://example.com/", never, { fetch: slow, lookup, timeoutMs: 20 }),
    ).rejects.toThrow("did not answer within 10 seconds");
  });

  test("reads at most 2 MB and says so", async () => {
    const big = `<p>${"word ".repeat(600_000)}</p>`;
    const net = fakeNet({
      "example.com": () => new Response(big, { headers: { "content-type": "text/html" } }),
    });
    const page = await fetchPage("https://example.com/", never, { fetch: net.fetch, lookup });
    expect(page.text.length).toBeLessThanOrEqual(2 * 1024 * 1024 + 60);
    expect(page.text.endsWith("[KivoBot read the first 2 MB of this page only.]")).toBe(true);
  });

  test("a response with no content type is read only when its bytes are clearly text", async () => {
    const bytes = (body: Uint8Array<ArrayBuffer> | string) => () => {
      const response = new Response(
        typeof body === "string" ? new TextEncoder().encode(body) : body,
      );
      response.headers.delete("content-type");
      return response;
    };
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    const utf16 = new Uint8Array([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00]);
    const refused = "does not say what kind of file it is";
    expect(
      await refusalOf("https://example.com/", fakeNet({ "example.com": bytes(png) })),
    ).toContain(refused);
    expect(
      await refusalOf("https://example.com/", fakeNet({ "example.com": bytes(utf16) })),
    ).toContain(refused);
    expect(
      await refusalOf(
        "https://example.com/",
        fakeNet({ "example.com": bytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])) }),
      ),
    ).toContain(refused);

    const text = fakeNet({ "example.com": bytes("Plain notes — with a dash.\nLine two.") });
    const page = await fetchPage("https://example.com/", never, { fetch: text.fetch, lookup });
    expect(page.text).toBe("Plain notes — with a dash.\nLine two.");
    const html = fakeNet({
      "example.com": bytes("<html><title>T</title><body><p>Hello</p></body></html>"),
    });
    expect(
      (await fetchPage("https://example.com/", never, { fetch: html.fetch, lookup })).text,
    ).toContain("Hello");

    expect(looksLikeText(new Uint8Array())).toBe(true);
    // A character cut at the 4 KB line is still text: 4,095 letters, then a two-byte é.
    const cut = new Uint8Array(4_097).fill(0x61);
    cut.set([0xc3, 0xa9], 4_095);
    expect(looksLikeText(cut)).toBe(true);
    // The same lone lead byte at the very end of a body is not text.
    expect(looksLikeText(cut.subarray(0, 4_096))).toBe(false);
  });
});

describe("HTML to text", () => {
  test("keeps the reading text and drops scripts, styles, and navigation", () => {
    const html = `<!doctype html><html><head><title>Trail &amp; boots</title>
      <style>p { color: red }</style><script>if (a < b) { document.write("<p>no</p>") }</script></head>
      <body><nav><a href="/">Home</a><ul><li>Shop</li></ul></nav>
      <div role="navigation">Skip me</div>
      <header><h1>Choosing boots</h1></header>
      <main><p>Fit comes  first.
      Then weight.</p><ul><li>Leather</li><li>Mesh &mdash; light</li></ul>
      <img src="x.png" alt="A boot"><div hidden>secret</div>
      <table><tr><th>Kind</th><td>Price</td></tr></table>
      <!-- a comment --><noscript>Turn on JavaScript</noscript></main>
      <footer>Copyright</footer><script>track()</script></body></html>`;
    const { title, text } = htmlToText(html);
    expect(title).toBe("Trail & boots");
    expect(text).toBe(
      [
        "# Choosing boots",
        "",
        "Fit comes first. Then weight.",
        "",
        "- Leather",
        "- Mesh — light",
        "",
        "[Image: A boot]",
        "",
        "Kind | Price",
      ].join("\n"),
    );
    for (const gone of [
      "Home",
      "Shop",
      "Skip me",
      "secret",
      "Copyright",
      "color",
      "track",
      "JavaScript",
      "no<",
    ]) {
      expect(text).not.toContain(gone);
    }
  });

  test("a page without <title> takes its first heading; plain text stays as it is", () => {
    expect(htmlToText("<h1>Only a heading</h1><p>Body</p>").title).toBe("Only a heading");
    expect(htmlToText("<p>No title</p>").title).toBeNull();
  });
});

describe("the search services", () => {
  test("Tavily: one POST to the fixed address, the key in the header only, a basic search", async () => {
    const net = fakeNet({
      "api.tavily.com": () =>
        Response.json({
          results: [
            { title: "One", url: "https://one.example/", content: "First", score: 0.9 },
            { title: "Bad", url: "javascript:alert(1)", content: "x" },
          ],
        }),
    });
    const hits = await tavilySearch("tvly-secret", {
      query: "hiking boots",
      count: 3,
      signal: never,
      fetch: net.fetch,
    });
    expect(hits).toEqual([{ title: "One", url: "https://one.example/", snippet: "First" }]);
    expect(net.calls).toHaveLength(1);
    const call = net.calls[0];
    expect(call?.url).toBe(TAVILY_URL);
    expect(call?.init?.method).toBe("POST");
    expect(call?.init?.redirect).toBe("error");
    expect(new Headers(call?.init?.headers).get("authorization")).toBe("Bearer tvly-secret");
    const body = JSON.parse(String(call?.init?.body));
    expect(body).toEqual({
      query: "hiking boots",
      max_results: 3,
      search_depth: "basic",
      include_answer: false,
      include_raw_content: false,
      include_images: false,
    });
    expect(String(call?.init?.body)).not.toContain("tvly-secret");
  });

  test("Tavily's refusals and limits read plainly", async () => {
    for (const [status, words] of [
      [401, "refused the key"],
      [432, "no searches left"],
      [500, "had a problem"],
    ] as const) {
      const net = fakeNet({ "api.tavily.com": () => new Response("{}", { status }) });
      await expect(
        tavilySearch("k", { query: "q", count: 1, signal: never, fetch: net.fetch }),
      ).rejects.toThrow(words);
    }
    const offline = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(
      tavilySearch("k", { query: "q", count: 1, signal: never, fetch: offline }),
    ).rejects.toThrow("Could not reach Tavily");
  });

  test("Wikipedia: a GET with KivoBot's name, snippets as plain text", async () => {
    const net = fakeNet({
      "en.wikipedia.org": () =>
        Response.json({
          query: {
            search: [
              {
                title: "Hiking boot",
                snippet: 'A <span class="searchmatch">boot</span> &quot;for&quot; hills',
              },
            ],
          },
        }),
    });
    const hits = await wikipediaSearch({
      query: "boots",
      count: 4,
      signal: never,
      fetch: net.fetch,
    });
    expect(hits).toEqual([
      {
        title: "Hiking boot",
        url: "https://en.wikipedia.org/wiki/Hiking_boot",
        snippet: 'A boot "for" hills',
      },
    ]);
    const url = new URL(net.calls[0]?.url ?? "");
    expect(`${url.origin}${url.pathname}`).toBe(WIKIPEDIA_URL);
    expect(url.searchParams.get("srsearch")).toBe("boots");
    expect(url.searchParams.get("srlimit")).toBe("4");
    expect(new Headers(net.calls[0]?.init?.headers).get("user-agent")).toMatch(/^KivoBot\//);
  });
});

describe("the monthly count", () => {
  test("counts searches, starts again each month, and stops at 1,000", async () => {
    const meta = memoryMeta();
    let now = new Date(2026, 10, 24);
    const counter = new MonthlyCounter(meta, () => now);
    counter.add();
    counter.add();
    expect(counter.used()).toBe(2);
    expect(JSON.parse(meta.values.get(COUNTER_KEY) ?? "")).toEqual({ month: "2026-11", used: 2 });
    now = new Date(2026, 11, 1);
    expect(counter.used()).toBe(0);
    expect(monthOf(now)).toBe("2026-12");

    meta.set(COUNTER_KEY, JSON.stringify({ month: "2026-12", used: 1000 }));
    const { runtime } = testRuntime();
    const net = fakeNet({
      "api.tavily.com": () => Response.json({ results: [] }),
      "en.wikipedia.org": () =>
        Response.json({ query: { search: [{ title: "Kite", snippet: "A kite" }] } }),
    });
    const keys = memoryKeyStore();
    keys.set("tvly-secret");
    const service = new WebSearchService(runtime, {
      meta,
      keys,
      log: captureLog(),
      searchFetch: net.fetch,
      now: () => now,
    });
    const answer = await service.search("kites", 5, never);
    expect(answer.provider).toBe("basic");
    expect(answer.note).toBe(
      "This month's 1,000 free searches are used up. Full web search comes back on 1 January. Until then this is basic search (Wikipedia only).",
    );
    expect(net.calls.map((c) => c.host)).toEqual(["en.wikipedia.org"]);
    expect(await service.test()).toEqual({
      ok: false,
      message:
        "This month's 1,000 free searches are used up. Full web search comes back on 1 January.",
    });
    expect(service.status()).toEqual({
      provider: "tavily",
      keySaved: true,
      usedThisMonth: 1000,
      monthlyLimit: 1000,
    });
  });
});

describe("the web search service", () => {
  function setup(key: string | null) {
    const { runtime } = testRuntime();
    const meta = memoryMeta();
    const keys = memoryKeyStore();
    if (key) keys.set(key);
    const log = captureLog();
    const net = fakeNet({
      "api.tavily.com": () =>
        Response.json({ results: [{ title: "T", url: "https://t.example/", content: "tavily" }] }),
      "en.wikipedia.org": () =>
        Response.json({ query: { search: [{ title: "W", snippet: "wiki" }] } }),
    });
    const service = new WebSearchService(runtime, { meta, keys, log, searchFetch: net.fetch });
    return { runtime, service, net, log, meta };
  }

  test("without a key: basic search over Wikipedia, with the line that says so", async () => {
    const { service, net } = setup(null);
    const answer = await service.search("kites", 3, never);
    expect(answer).toEqual({
      provider: "basic",
      hits: [{ title: "W", url: "https://en.wikipedia.org/wiki/W", snippet: "wiki" }],
      note: BASIC_SEARCH_NOTE,
    });
    expect(BASIC_SEARCH_NOTE).toBe(
      "Basic search (Wikipedia only). For full web search, the user can add a free key in Settings → Web search.",
    );
    expect(net.calls.map((c) => c.host)).toEqual(["en.wikipedia.org"]);
    expect(service.status()).toEqual({
      provider: "basic",
      keySaved: false,
      usedThisMonth: 0,
      monthlyLimit: null,
    });
    expect(await service.test()).toEqual({ ok: false, message: "Add a key first, then test it." });
  });

  test("with a key: Tavily, counted; a refused key falls back to basic search and says why", async () => {
    const { service, net } = setup("tvly-secret");
    expect((await service.search("kites", 3, never)).provider).toBe("tavily");
    expect(service.status().usedThisMonth).toBe(1);
    const refused = setup("tvly-wrong");
    const refusedNet = fakeNet({
      "api.tavily.com": () => new Response("{}", { status: 401 }),
      "en.wikipedia.org": () => Response.json({ query: { search: [] } }),
    });
    const service2 = new WebSearchService(refused.runtime, {
      meta: memoryMeta(),
      keys: (() => {
        const k = memoryKeyStore();
        k.set("tvly-wrong");
        return k;
      })(),
      log: captureLog(),
      searchFetch: refusedNet.fetch,
    });
    const answer = await service2.search("kites", 3, never);
    expect(answer.provider).toBe("basic");
    expect(answer.note).toContain("Tavily refused the key");
    expect(net.calls).toHaveLength(1);
  });

  test("the key never appears in a log line, an RPC result, or the settings", async () => {
    const KEY = "tvly-NEVER-SHOWN-1234567890";
    const { runtime, service, log, meta } = setup(null);
    const ctx = { runtime } as unknown as RpcContext;
    // A real attach, so the handlers find this service.
    const { startWebSearch } = await import("./index");
    const attached = startWebSearch(runtime, {
      config: configFromEnv({ KIVOBOT_DEV: "1", KIVOBOT_DATA_DIR: tmpdir() }),
      meta,
      log,
      keys: memoryKeyStore(),
      searchFetch: fakeNet({
        "api.tavily.com": () => Response.json({ results: [] }),
      }).fetch,
    });
    expect(webSearchServiceOf(runtime)).toBe(attached);
    expect(service).not.toBe(attached);

    const results = [
      await handlers["webSearch.setKey"]?.({ key: KEY }, ctx),
      await handlers["webSearch.status"]?.({}, ctx),
      await handlers["webSearch.test"]?.({}, ctx),
      await attached.search("kites", 2, never),
      await handlers["webSearch.setKey"]?.({ key: null }, ctx),
      await handlers["webSearch.status"]?.({}, ctx),
    ];
    expect(JSON.stringify(results)).not.toContain(KEY);
    expect(log.lines.length).toBeGreaterThan(2);
    expect(log.lines.join("\n")).not.toContain(KEY);
    expect(JSON.stringify(runtime.settings())).not.toContain(KEY);
    expect([...meta.values.values()].join("\n")).not.toContain(KEY);
  });

  test("saving a key sets the provider, and removing it goes back to basic", async () => {
    const { runtime, service } = setup(null);
    service.setKey("tvly-abc");
    expect(runtime.settings().webSearch).toEqual({ provider: "tavily" });
    service.setKey(null);
    expect(runtime.settings().webSearch).toEqual({ provider: "basic" });
    expect(() => service.setKey("two\nlines")).toThrow("The key must be one line of text.");
  });
});

describe("the key in the Keychain", () => {
  test("goes in on stdin under app.kivobot.websearch.tavily, never as an argument", () => {
    const calls: { args: string[]; stdin: string | undefined }[] = [];
    let saved: string | null = null;
    const store = keychainKeyStore("/data", (args, stdin) => {
      calls.push({ args, stdin });
      if (args[0] === "-i") {
        saved = /-w "([^"]*)"/.exec(stdin ?? "")?.[1] ?? null;
        return { code: 0, stdout: "" };
      }
      if (args[0] === "find-generic-password") {
        return saved ? { code: 0, stdout: `${saved}\n` } : { code: 44, stdout: "" };
      }
      saved = null;
      return { code: 0, stdout: "" };
    });
    expect(KEYCHAIN_SERVICE).toBe("app.kivobot.websearch.tavily");
    store.set("tvly-secret");
    expect(store.get()).toBe("tvly-secret");
    store.remove();
    expect(store.get()).toBeNull();
    for (const call of calls) expect(call.args.join(" ")).not.toContain("tvly-secret");
    expect(calls[0]?.stdin).toContain('-s "app.kivobot.websearch.tavily"');
  });

  test("a key the Keychain did not keep is reported and removed", () => {
    const store = keychainKeyStore("/data", (args) =>
      args[0] === "find-generic-password" ? { code: 44, stdout: "" } : { code: 0, stdout: "" },
    );
    expect(() => store.set("tvly-secret")).toThrow("The Keychain did not save the key.");
  });
});

describe("over the socket, in a dev daemon", () => {
  const KEY = FAKE_GOOD_KEY;
  let dir: string;
  let daemon: Daemon;
  let c: TestClient;

  beforeAll(async () => {
    process.env.KIVOBOT_FAKE_WEB_SEARCH = "1";
    dir = mkdtempSync(join(tmpdir(), "kivobotd-websearch-"));
    const config = configFromEnv({
      KIVOBOT_DEV: "1",
      KIVOBOT_PORT: "0",
      KIVOBOT_DATA_DIR: dir,
      KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
      KIVOBOT_WEB_DIR: join(dir, "no-web"),
    });
    daemon = await startDaemon(config, { connectionCatalog: [] });
    c = await TestClient.connect(daemon.origin, await signIn(daemon.launchUrl()));
  });
  afterAll(async () => {
    c.close();
    await daemon.stop();
    delete process.env.KIVOBOT_FAKE_WEB_SEARCH;
    rmSync(dir, { recursive: true, force: true });
  });

  test("save, status, test, and remove; the key is in no file of the data folder", async () => {
    expect(await c.request("webSearch.status", {})).toEqual({
      provider: "basic",
      keySaved: false,
      usedThisMonth: 0,
      monthlyLimit: null,
    });
    expect(await c.request("webSearch.setKey", { key: KEY })).toEqual({ ok: true });
    const status = await c.request("webSearch.status", {});
    expect(status).toEqual({
      provider: "tavily",
      keySaved: true,
      usedThisMonth: 0,
      monthlyLimit: 1000,
    });
    expect(await c.request("webSearch.test", {})).toEqual({
      ok: true,
      message: "The key works. Tavily found 1 result.",
    });
    expect((await c.request("webSearch.status", {})).usedThisMonth).toBe(1);
    const snap = await c.request("app.snapshot", {});
    expect(snap.settings.webSearch).toEqual({ provider: "tavily" });
    expect(JSON.stringify(snap)).not.toContain(KEY);

    await c.request("webSearch.setKey", { key: "tvly-wrong" });
    expect(await c.request("webSearch.test", {})).toEqual({
      ok: false,
      message: "Tavily refused the key. Check it in Settings → Web search and save it again.",
    });
    await c.request("webSearch.setKey", { key: null });
    expect((await c.request("webSearch.status", {})).keySaved).toBe(false);

    // The database, its write-ahead log, and the logs: the WAL holds what is not yet merged.
    const files: string[] = [];
    const walk = (folder: string) => {
      for (const name of readdirSync(folder)) {
        const full = join(folder, name);
        if (statSync(full).isDirectory()) walk(full);
        else files.push(full);
      }
    };
    walk(dir);
    expect(files.some((f) => f.includes("logs"))).toBe(true);
    for (const file of files) {
      expect({ file, has: readFileSync(file).includes(KEY) }).toEqual({ file, has: false });
    }
  });
});
