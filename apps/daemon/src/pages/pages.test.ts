import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import type { Bot, Item, PageItem } from "@kivobot/contracts";
import { testRuntime } from "@kivobot/core/testing";
import { configFromEnv } from "../config";
import { readDaemonInfo } from "../http/launch-link";
import { appFramePolicy, type Daemon, startDaemon } from "../server";
import { RpcError_, signIn, TestClient } from "../testing/ws-client";
import {
  decodePath,
  PAGE_HEADERS,
  PageStore,
  PagesOrigin,
  pageOthers,
  pagePolicy,
  readInside,
  readNoFollow,
  startPages,
  WRAPPER_POLICY,
  wrapperDocument,
} from ".";

// Pages (M2, T50) in the daemon: the file store's refusals, the pages origin (Host, tokens,
// paths, links, methods, headers), and the whole flow on the mock engine: sharing, the
// main-origin route, the frame address, Open and Show in Finder, versions after a run, a
// missing file, search, and the export.

const silent = { info() {}, warn() {}, error() {} };
const dirs: string[] = [];
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A file in a workspace, as the service hands it to the store. */
function liveFile(workspace: string, rel: string) {
  const full = join(workspace, rel);
  const info = statSync(full);
  return { workspace, rel, full, bytes: info.size, mtimeMs: info.mtimeMs };
}

describe("the file store", () => {
  const root = tempDir("kivobot-pages-store-");
  const ws = join(root, "ws");
  mkdirSync(join(ws, "notes"), { recursive: true });
  mkdirSync(join(root, "elsewhere"), { recursive: true });
  writeFileSync(join(ws, "notes", "plan.md"), "# Plan\n");
  writeFileSync(join(root, "elsewhere", "secret.md"), "secret");
  writeFileSync(join(root, "outside.md"), "outside");
  symlinkSync(join(root, "elsewhere"), join(ws, "linked"));
  symlinkSync(join(root, "outside.md"), join(ws, "alias.md"));
  const store = new PageStore(join(root, "data"));

  test("finds a file by a relative or a full path inside the folder", () => {
    expect(store.locate(ws, "notes/plan.md")).toMatchObject({
      ok: true,
      rel: "notes/plan.md",
      bytes: 7,
    });
    expect(store.locate(ws, join(ws, "notes/plan.md"))).toMatchObject({
      ok: true,
      rel: "notes/plan.md",
    });
    expect(store.locate(ws, "notes/../notes/plan.md")).toMatchObject({
      ok: true,
      rel: "notes/plan.md",
    });
  });

  test("refuses outside, links, folders, and missing files", () => {
    expect(store.locate(ws, "../outside.md")).toEqual({ ok: false, problem: "outside" });
    expect(store.locate(ws, join(root, "outside.md"))).toEqual({ ok: false, problem: "outside" });
    expect(store.locate(ws, "/etc/hosts")).toEqual({ ok: false, problem: "outside" });
    expect(store.locate(ws, "alias.md")).toEqual({ ok: false, problem: "link" });
    expect(store.locate(ws, "linked/secret.md")).toEqual({ ok: false, problem: "link" });
    expect(store.locate(ws, "notes")).toEqual({ ok: false, problem: "folder" });
    expect(store.locate(ws, "gone.md")).toEqual({ ok: false, problem: "missing" });
    expect(() => readNoFollow(join(ws, "alias.md"))).toThrow();
  });

  test("copies versions and keeps the list", () => {
    const copy = store.saveVersion("bot1", "page1", 1, "md", liveFile(ws, "notes/plan.md"), false);
    expect(copy.bytes).toBe(7);
    expect(copy.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(copy.others).toEqual({ signature: "", bytes: 0 });
    const at = store.versionPath("bot1", "page1", 1, "md");
    expect(new TextDecoder().decode(readNoFollow(at))).toBe("# Plan\n");
    expect(statSync(at).mode & 0o777).toBe(0o600);
    expect(() => store.versionPath("../x", "page1", 1, "md")).toThrow();
    expect(store.load("bot1")).toEqual([]);
  });

  test("a read is checked again once the file is open: a folder that is a link is refused", () => {
    expect(new TextDecoder().decode(readInside(ws, "notes/plan.md"))).toBe("# Plan\n");
    // The system opens this path: only its last step is held to O_NOFOLLOW, and the link is a
    // folder on the way. The check after the open is what refuses it.
    expect(new TextDecoder().decode(readNoFollow(join(ws, "linked", "secret.md")))).toBe("secret");
    expect(() => readInside(ws, "linked/secret.md")).toThrow("not inside: link");
    expect(() => readInside(ws, "alias.md")).toThrow();
    expect(() => readInside(ws, "notes/../../outside.md")).toThrow();
    // The same when a real folder is swapped for a link after a page was shared.
    const swap = join(root, "swap-ws");
    mkdirSync(join(swap, "site"), { recursive: true });
    writeFileSync(join(swap, "site", "index.html"), "<h1>Mine</h1>");
    const shared = liveFile(swap, "site/index.html");
    rmSync(join(swap, "site"), { recursive: true });
    mkdirSync(join(root, "private"), { recursive: true });
    writeFileSync(join(root, "private", "index.html"), "<h1>Not the bot's</h1>");
    symlinkSync(join(root, "private"), join(swap, "site"));
    expect(() => store.sha256(shared)).toThrow("not inside: link");
    expect(() => store.saveVersion("bot1", "swap", 1, "html", shared, true)).toThrow(
      "not inside: link",
    );
  });

  test("an HTML version takes its other files with it, and only the safe ones", () => {
    const site = join(ws, "site");
    mkdirSync(join(site, "img"), { recursive: true });
    mkdirSync(join(site, ".git"), { recursive: true });
    writeFileSync(join(site, "index.html"), "<h1>Site</h1>");
    writeFileSync(join(site, "app.js"), "one");
    writeFileSync(join(site, "img", "a.png"), "png");
    writeFileSync(join(site, ".env"), "SECRET=1");
    writeFileSync(join(site, ".git", "config.txt"), "hidden folder");
    writeFileSync(join(site, "tool.exe"), "x");
    symlinkSync(join(root, "outside.md"), join(site, "linked.md"));
    symlinkSync(join(root, "elsewhere"), join(site, "away"));
    expect(pageOthers(ws, "site/index.html").map((f) => f.rel)).toEqual(["app.js", "img/a.png"]);
    const before = store.others(ws, "site/index.html");
    expect(before.bytes).toBe(6);
    const copy = store.saveVersion(
      "bot1",
      "site1",
      1,
      "html",
      liveFile(ws, "site/index.html"),
      true,
    );
    expect(copy.others).toEqual(before);
    const dir = store.othersPath("bot1", "site1", 1);
    expect(readdirSync(dir).sort()).toEqual(["app.js", "img"]);
    expect(readdirSync(join(dir, "img"))).toEqual(["a.png"]);
    expect(statSync(join(dir, "app.js")).mode & 0o777).toBe(0o600);
    // The copy is the version: a later change in the bot's folder does not reach it.
    writeFileSync(join(site, "app.js"), "two!");
    expect(new TextDecoder().decode(readNoFollow(join(dir, "app.js")))).toBe("one");
    expect(store.others(ws, "site/index.html").signature).not.toBe(before.signature);
    // Deleting the version takes its other files.
    store.deleteVersion("bot1", "site1", 1, "html");
    expect(existsSync(dir)).toBe(false);
  });

  test("at most 50 other files go with a version", () => {
    const many = join(ws, "many");
    mkdirSync(join(many, "deep"), { recursive: true });
    writeFileSync(join(many, "index.html"), "<h1>Many</h1>");
    for (let i = 0; i < 55; i++) writeFileSync(join(many, `f${i}.js`), "1");
    writeFileSync(join(many, "deep", "late.js"), "1");
    const list = pageOthers(ws, "many/index.html");
    expect(list).toHaveLength(50);
    // The page's own folder first, by name.
    expect(list.some((f) => f.rel === "deep/late.js")).toBe(false);
    const copy = store.saveVersion(
      "bot1",
      "many1",
      1,
      "html",
      liveFile(ws, "many/index.html"),
      true,
    );
    expect(copy.others.bytes).toBe(50);
    expect(readdirSync(store.othersPath("bot1", "many1", 1))).toHaveLength(50);
  });
});

describe("the pages origin", () => {
  const root = tempDir("kivobot-pages-origin-");
  const ws = join(root, "ws");
  mkdirSync(join(ws, "site", "img"), { recursive: true });
  writeFileSync(join(ws, "site", "index.html"), "<h1>Version 1</h1>");
  writeFileSync(join(ws, "site", "app.js"), "console.log(1)");
  writeFileSync(join(ws, "site", "img", "a.png"), "png");
  writeFileSync(join(ws, "site", ".env"), "SECRET=1");
  writeFileSync(join(ws, "site", "notes.exe"), "x");
  writeFileSync(join(root, "secret.js"), "secret");
  symlinkSync(join(root, "secret.js"), join(ws, "site", "linked.js"));
  const store = new PageStore(join(root, "data"));
  store.saveVersion("bot1", "p1", 1, "html", liveFile(ws, "site/index.html"), true);
  // After the share, the bot changes its folder. None of this may be served.
  writeFileSync(join(ws, "site", "index.html"), "<h1>Live, not served</h1>");
  writeFileSync(join(ws, "site", "app.js"), "console.log('live')");
  writeFileSync(join(ws, "site", "later.js"), "console.log('later')");
  const pdf = join(root, "v1.pdf");
  writeFileSync(pdf, "%PDF-1.4");
  let now = 1_000_000;
  const origin = new PagesOrigin({ log: silent, now: () => now });
  origin.setAncestors(["http://127.0.0.1:47600", "http://127.0.0.1:47601"]);
  const host = `localhost:${origin.port}`;
  const issueHtml = () =>
    origin.issue({
      pageId: "p1",
      version: 1,
      kind: "html",
      fileName: "index.html",
      file: store.versionPath("bot1", "p1", 1, "html"),
      others: store.othersPath("bot1", "p1", 1),
    });
  const html = () => issueHtml().url;
  const get = (url: string, init: { method?: string; host?: string } = {}) =>
    origin.handle(
      new Request(url, { method: init.method ?? "GET", headers: { host: init.host ?? host } }),
    );
  afterAll(() => origin.stop());

  test("serves the version copy with the strict headers", async () => {
    const url = html();
    expect(url).toMatch(
      new RegExp(`^http://localhost:${origin.port}/v/[A-Za-z0-9_-]{22}/index.html$`),
    );
    const res = get(url);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<h1>Version 1</h1>");
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("content-security-policy")).toBe(
      `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; manifest-src 'none'; webrtc 'block'; frame-ancestors http://127.0.0.1:47600 http://127.0.0.1:47601 http://localhost:${origin.port}; sandbox allow-scripts`,
    );
    for (const [name, value] of Object.entries(PAGE_HEADERS)) {
      expect(res.headers.get(name)).toBe(value);
    }
    expect(res.headers.get("x-dns-prefetch-control")).toBe("off");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  test("answers over its own socket on 127.0.0.1", async () => {
    const res = await fetch(html());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<h1>Version 1</h1>");
  });

  test("serves the other files saved with the version, never the bot's folder", async () => {
    const base = html().replace(/index\.html$/, "");
    const js = get(`${base}app.js`);
    expect(js.status).toBe(200);
    // The copy from the share, not what the bot wrote since.
    expect(await js.text()).toBe("console.log(1)");
    expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(js.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
    expect(get(`${base}img/a.png`).status).toBe(200);
    // Written to the bot's folder after the share: not part of the version.
    expect(get(`${base}later.js`).status).toBe(404);
    expect(get(`${base}.env`).status).toBe(404);
    expect(get(`${base}linked.js`).status).toBe(404);
    expect(get(`${base}notes.exe`).status).toBe(404);
    expect(get(`${base}..%2Fsecret.js`).status).toBe(404);
    expect(get(`${base}%2e%2e/secret.js`).status).toBe(404);
    expect(get(`${base}img/..%2f..%2fsecret.js`).status).toBe(404);
    // Out of the files folder into the version copies beside it.
    expect(get(`${base}..%2Fv1.html`).status).toBe(404);
    expect(decodePath("a/%2e%2e/b")).toBeNull();
    expect(decodePath("a%5Cb")).toBeNull();
    expect(decodePath("img/a.png")).toBe("img/a.png");
  });

  test("a link planted in the saved files is not followed", () => {
    const dir = store.othersPath("bot1", "p1", 1);
    symlinkSync(join(root, "secret.js"), join(dir, "planted.js"));
    const base = html().replace(/index\.html$/, "");
    expect(get(`${base}planted.js`).status).toBe(404);
    rmSync(join(dir, "planted.js"));
  });

  test("the wrapper for Open in browser frames the page and lets its frame go nowhere else", async () => {
    const { url, wrapperUrl } = issueHtml();
    expect(wrapperUrl).toBe(url.replace("/v/", "/w/"));
    const res = get(wrapperUrl);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("content-security-policy")).toBe(WRAPPER_POLICY);
    expect(WRAPPER_POLICY).toBe(
      "default-src 'none'; frame-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    );
    for (const [name, value] of Object.entries(PAGE_HEADERS)) {
      expect(res.headers.get(name)).toBe(value);
    }
    const body = await res.text();
    expect(body).toContain(`<iframe src="${new URL(url).pathname}"`);
    expect(body).toContain('sandbox="allow-scripts"');
    expect(body).not.toContain("<script");
    // The page lets this origin's wrapper frame it.
    expect(get(url).headers.get("content-security-policy")).toContain(
      `http://localhost:${origin.port}; sandbox`,
    );
    // Only the page's own name has a wrapper, and only with a live token.
    expect(get(wrapperUrl.replace("index.html", "app.js")).status).toBe(404);
    expect(get(wrapperUrl, { host: `127.0.0.1:${origin.port}` }).status).toBe(403);
    expect(get(wrapperUrl.replace(/\/w\/[^/]+\//, "/w/AAAAAAAAAAAAAAAAAAAAAA/")).status).toBe(403);
    expect(get(wrapperUrl, { method: "POST" }).status).toBe(405);
    // A file name is text in the wrapper, never markup.
    const doc = wrapperDocument('a"><script>x</script>.html', "/v/t/a.html", "html");
    expect(doc).not.toContain("<script>");
    expect(doc).toContain("&lt;script&gt;");
    expect(wrapperDocument("r.pdf", "/v/t/r.pdf", "pdf")).not.toContain("sandbox");
  });

  test("refuses another Host, a missing or made-up token, an old token, and POST", () => {
    const url = html();
    expect(get(url, { host: `127.0.0.1:${origin.port}` }).status).toBe(403);
    expect(get(url, { host: "localhost" }).status).toBe(403);
    expect(get(url, { host: `evil.test:${origin.port}` }).status).toBe(403);
    expect(get(`http://localhost:${origin.port}/`).status).toBe(404);
    expect(get(`http://localhost:${origin.port}/v/AAAAAAAAAAAAAAAAAAAAAA/index.html`).status).toBe(
      403,
    );
    expect(get(`http://localhost:${origin.port}/v/short/index.html`).status).toBe(403);
    const post = get(url, { method: "POST" });
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET, HEAD");
    expect(post.headers.get("x-content-type-options")).toBe("nosniff");
    expect(get(url, { method: "HEAD" }).status).toBe(200);
    const wrapper = url.replace("/v/", "/w/");
    now += 60 * 60 * 1000 + 1;
    expect(get(url).status).toBe(403);
    expect(get(wrapper).status).toBe(403);
    now -= 60 * 60 * 1000 + 1;
  });

  test("a PDF gets no sandbox and no scripts, and no other files", () => {
    const { url, wrapperUrl } = origin.issue({
      pageId: "p2",
      version: 1,
      kind: "pdf",
      fileName: "report.pdf",
      file: pdf,
      others: null,
    });
    const res = get(url);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).not.toContain("sandbox");
    expect(csp).toContain("script-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("webrtc 'block'");
    expect(get(url.replace("report.pdf", "app.js")).status).toBe(404);
    expect(pagePolicy([], "pdf")).toContain("frame-ancestors 'none'");
    expect(get(wrapperUrl).headers.get("content-security-policy")).toBe(WRAPPER_POLICY);
  });

  test("an HTML page loads at most 50 files", () => {
    const many = join(ws, "many");
    mkdirSync(many, { recursive: true });
    writeFileSync(join(many, "index.html"), "<h1>Many</h1>");
    for (let i = 0; i < 55; i++) writeFileSync(join(many, `f${i}.js`), "1");
    store.saveVersion("bot1", "p3", 1, "html", liveFile(ws, "many/index.html"), true);
    const url = origin.issue({
      pageId: "p3",
      version: 1,
      kind: "html",
      fileName: "index.html",
      file: store.versionPath("bot1", "p3", 1, "html"),
      others: store.othersPath("bot1", "p3", 1),
    }).url;
    const base = url.replace(/index\.html$/, "");
    expect(get(url).status).toBe(200);
    const codes = Array.from({ length: 55 }, (_, i) => get(`${base}f${i}.js`).status);
    // The page and 49 more; 5 of the 55 were never copied (404), then the cap (429).
    expect(codes.filter((c) => c === 200)).toHaveLength(49);
    expect(codes.filter((c) => c === 404)).toHaveLength(4);
    expect(codes.at(-1)).toBe(429);
    // A file it already loaded still loads.
    expect(get(`${base}f0.js`).status).toBe(200);
  });

  test("takes the port of the last start when it is free", () => {
    const first = new PagesOrigin({ log: silent });
    const port = first.port;
    first.stop();
    const again = new PagesOrigin({ log: silent, preferredPort: port });
    expect(again.port).toBe(port);
    // Taken: any free port.
    const other = new PagesOrigin({ log: silent, preferredPort: port });
    expect(other.port).not.toBe(port);
    expect(other.port).toBeGreaterThan(0);
    again.stop();
    other.stop();
  });
});

// ---- the whole flow on the mock engine ----

let dir: string;
let daemon: Daemon;
let ws: TestClient;
let cookie: string;
let kivo: Bot;
const opened: string[][] = [];

async function failure(call: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await call;
  } catch (error) {
    if (error instanceof RpcError_) return error.error;
    throw error;
  }
  throw new Error("the call did not fail");
}

async function send(text: string): Promise<void> {
  const { run } = await ws.request("chat.send", {
    botId: kivo.id,
    text,
    clientId: `c-${Math.random()}`,
  });
  const end = Date.now() + 10_000;
  for (;;) {
    const got = await ws.request("runs.get", { id: run.id });
    if (got.run.endedAt !== null) return;
    if (Date.now() > end) throw new Error("the run did not end");
    await Bun.sleep(20);
  }
}

async function chat(): Promise<Item[]> {
  return (await ws.request("chat.history", { botId: kivo.id, limit: 100 })).items;
}

async function pageCard(fileName: string): Promise<PageItem> {
  const item = (await chat()).find(
    (i): i is PageItem => i.kind === "page" && i.fileName === fileName,
  );
  if (!item) throw new Error(`no card for ${fileName}`);
  return item;
}

async function until(check: () => Promise<boolean>, label: string): Promise<void> {
  const end = Date.now() + 5_000;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await Bun.sleep(25);
  }
}

function unzip(bytes: Uint8Array): Record<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out: Record<string, Uint8Array> = {};
  for (let i = 0; i < count; i++) {
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const offset = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const start = offset + 30 + view.getUint16(offset + 26, true);
    out[name] = new Uint8Array(inflateRawSync(bytes.subarray(start, start + size)));
    at += 46 + nameLength;
  }
  return out;
}

describe("pages on the mock engine", () => {
  beforeAll(async () => {
    dir = tempDir("kivobotd-pages-");
    daemon = await startDaemon(
      configFromEnv({
        KIVOBOT_DEV: "1",
        KIVOBOT_PORT: "0",
        KIVOBOT_DATA_DIR: dir,
        KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
        KIVOBOT_WEB_DIR: join(dir, "no-web"),
        KIVOBOT_MOCK_DELAY_SCALE: "0",
      }),
      {
        log: silent,
        connectionCatalog: [],
        open: async (args) => {
          opened.push(args);
          return 0;
        },
      },
    );
    cookie = await signIn(daemon.launchUrl());
    ws = await TestClient.connect(daemon.origin, cookie);
    const snap = await ws.request("app.snapshot", {});
    await ws.request("app.subscribe", { sinceSeq: snap.lastSeq });
    kivo = await ws.request("bots.create", {
      name: "Kivo",
      avatar: { shape: "crane", color: "teal" },
      connectionId: "mock-a",
    });
  });

  afterAll(async () => {
    ws?.close();
    await daemon?.stop();
  });

  test("a shared Markdown page is a card with its title decoded, read from the main origin", async () => {
    await send("/mock page md");
    const card = await pageCard("plan.md");
    expect(card).toMatchObject({
      title: "Plan → launch & grow",
      pageKind: "markdown",
      path: "pages/plan.md",
      version: 1,
      status: "shared",
    });
    const url = `${daemon.origin}/pages/${kivo.id}/${card.pageId}/1`;
    const res = await fetch(url, { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toStartWith("# Launch plan");
    expect((await fetch(url)).status).toBe(401);
    expect((await fetch(url.replace(/\/1$/, "/9"), { headers: { cookie } })).status).toBe(404);
    expect((await failure(ws.request("pages.frameUrl", { pageId: card.pageId }))).code).toBe(
      "invalid",
    );
  });

  test("an HTML page opens only from the pages origin, with a fresh address", async () => {
    await send("/mock page html");
    const card = await pageCard("counter.html");
    const main = await fetch(`${daemon.origin}/pages/${kivo.id}/${card.pageId}/1`, {
      headers: { cookie },
    });
    expect(main.status).toBe(404);
    const { url, expiresAt } = await ws.request("pages.frameUrl", { pageId: card.pageId });
    expect(url).toStartWith(`${daemon.pagesOrigin}/v/`);
    expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(59 * 60 * 1000);
    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<h1>Counter</h1>");
    expect(res.headers.get("content-security-policy")).toContain(
      `frame-ancestors ${daemon.origin}`,
    );
    // The app's cookie is for 127.0.0.1; this host is localhost, and nothing is read from one.
    const withCookie = await fetch(url, { headers: { cookie } });
    expect(withCookie.headers.get("set-cookie")).toBeNull();
  });

  test("Open in browser and Show in Finder run open with the right address", async () => {
    const md = await pageCard("plan.md");
    const html = await pageCard("counter.html");
    opened.length = 0;
    await ws.request("pages.open", { pageId: md.pageId, target: "browser" });
    await ws.request("pages.open", { pageId: md.pageId, target: "finder" });
    await ws.request("pages.open", { pageId: html.pageId, target: "browser" });
    // Open in browser opens the daemon's copy of the version, never the bot's live file.
    const copy = join(dir, "pages", kivo.id, md.pageId, "v1.md");
    expect(opened[0]).toEqual([copy]);
    expect(statSync(copy).mode & 0o777).toBe(0o600);
    // Show in Finder only selects the bot's file.
    expect(opened[1]).toEqual(["-R", join(kivo.workspacePath, "pages", "plan.md")]);
    // An HTML page opens as the wrapper on the pages origin, never as a file.
    expect(opened[2]).toHaveLength(1);
    const wrapper = opened[2]?.[0] ?? "";
    expect(wrapper).toStartWith(`${daemon.pagesOrigin}/w/`);
    expect(wrapper).toEndWith("/counter.html");
    const res = await fetch(wrapper);
    expect(res.headers.get("content-security-policy")).toBe(WRAPPER_POLICY);
    const body = await res.text();
    const framed = /<iframe src="([^"]+)"/.exec(body)?.[1] ?? "";
    expect(framed).toMatch(/^\/v\/[A-Za-z0-9_-]{22}\/counter\.html$/);
    expect(await (await fetch(`${daemon.pagesOrigin}${framed}`)).text()).toContain(
      "<h1>Counter</h1>",
    );
  });

  test("Open in browser never opens what the bot put in the file's place afterwards", async () => {
    const md = await pageCard("plan.md");
    const live = join(kivo.workspacePath, "pages", "plan.md");
    const original = readFileSync(live);
    const copy = join(dir, "pages", kivo.id, md.pageId, "v1.md");
    try {
      // The bot swaps its file for a link to something else. The copy is what opens.
      rmSync(live);
      symlinkSync("/bin/sh", live);
      opened.length = 0;
      await ws.request("pages.open", { pageId: md.pageId, target: "browser" });
      expect(opened).toEqual([[copy]]);
      expect(new TextDecoder().decode(readNoFollow(copy))).toContain("#");
      // A copy that names its own app is shown in Finder, not opened (as workspace.reveal does).
      const set = Bun.spawnSync([
        "/usr/bin/xattr",
        "-w",
        "com.apple.LaunchServices.OpenWith",
        "x",
        copy,
      ]);
      expect(set.exitCode).toBe(0);
      opened.length = 0;
      await ws.request("pages.open", { pageId: md.pageId, target: "browser" });
      expect(opened).toEqual([["-R", copy]]);
      Bun.spawnSync(["/usr/bin/xattr", "-d", "com.apple.LaunchServices.OpenWith", copy]);
    } finally {
      rmSync(live, { force: true });
      writeFileSync(live, original);
    }
  });

  test("the app's own document may frame the app and the pages origin only", async () => {
    const policy = `frame-src 'self' ${daemon.pagesOrigin}`;
    expect(appFramePolicy("http://localhost:5")).toBe("frame-src 'self' http://localhost:5");
    for (const path of ["/", "/healthz", "/some/app/route"]) {
      const res = await fetch(`${daemon.origin}${path}`);
      expect({ path, policy: res.headers.get("content-security-policy") }).toEqual({
        path,
        policy,
      });
    }
    // An answer with a policy of its own keeps it.
    const md = await pageCard("plan.md");
    const file = await fetch(`${daemon.origin}/pages/${kivo.id}/${md.pageId}/1`, {
      headers: { cookie },
    });
    expect(file.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
  });

  test("the pages port is kept for the next start", () => {
    const port = Number(new URL(daemon.pagesOrigin).port);
    expect(daemon.store.meta.get("pages_port")).toBe(String(port));
  });

  test("a test daemon says what it would open and opens nothing", async () => {
    const { runtime } = testRuntime();
    const said: unknown[][] = [];
    const log = console.log;
    console.log = (...args: unknown[]) => void said.push(args);
    const pages = startPages({
      runtime,
      dataDir: tempDir("kivobot-pages-dry-"),
      log: silent,
      listen: false,
      dryOpen: true,
    });
    try {
      // A path that is not there: even without the guard, nothing could open.
      expect(await pages.open(["-R", "/nonexistent/kivobot-test"])).toBe(0);
    } finally {
      console.log = log;
      pages.stop();
    }
    expect(said).toEqual([["pages.open -R /nonexistent/kivobot-test (test daemon, not opened)"]]);
  });

  test("a change in a second run is a new version; a deleted file is missing", async () => {
    const before = await pageCard("plan.md");
    await send("/mock page update");
    await until(async () => (await pageCard("plan.md")).version === 2, "version 2");
    const after = await pageCard("plan.md");
    expect(after).toMatchObject({ id: before.id, status: "updated", version: 2 });
    const { versions } = await ws.request("pages.get", { pageId: after.pageId });
    expect(versions.map((v) => v.version)).toEqual([1, 2]);
    const v1 = await fetch(`${daemon.origin}/pages/${kivo.id}/${after.pageId}/1`, {
      headers: { cookie },
    });
    expect(await v1.text()).not.toContain("## Update");
    const v2 = await fetch(`${daemon.origin}/pages/${kivo.id}/${after.pageId}/2`, {
      headers: { cookie },
    });
    expect(await v2.text()).toContain("## Update");

    await send("/mock page missing");
    await until(async () => (await pageCard("plan.md")).status === "missing", "missing");
    opened.length = 0;
    await ws.request("pages.open", { pageId: after.pageId, target: "finder" });
    expect(opened[0]?.[1]).toContain(join("pages", kivo.id, after.pageId, "v2.md"));
  });

  test("refusals reach the chat as the tool's words", async () => {
    await send("/mock page outside");
    await send("/mock page big");
    const replies = (await chat()).filter((i) => i.kind === "bot_message").map((i) => i.text);
    expect(replies.some((t) => t.includes("That file is outside your folder."))).toBe(true);
    expect(replies.some((t) => t.includes("Pages can be up to 20 MB, or 5 MB for text."))).toBe(
      true,
    );
  });

  test("search finds a page by its title and summary", async () => {
    await until(async () => {
      const result = await ws.request("search.query", { text: "launch" });
      return result.hits.some((h) => h.kind === "page");
    }, "a page hit");
    const result = await ws.request("search.query", { text: "counts" });
    expect(result.hits.filter((h) => h.kind === "page").map((h) => h.excerpt)).toEqual([
      expect.stringContaining("Counter"),
    ]);
  });

  test("the export holds the newest version of each page and lists them", async () => {
    await send("/mock page csv");
    const out = await ws.request("data.exportBot", { botId: kivo.id });
    const files = unzip(Buffer.from(out.zipBase64, "base64"));
    expect(new TextDecoder().decode(files["pages/plan-launch-grow.md"])).toContain("## Update");
    expect(files["pages/counter.html"]).toBeDefined();
    expect(files["pages/orders-by-week.csv"]).toBeDefined();
    const md = new TextDecoder().decode(files["kivo-chat.md"]);
    expect(md).toContain("## Pages");
    expect(md).toContain("- **Plan → launch & grow** (2 versions):");
    expect(md).toContain("[pages/orders-by-week.csv](pages/orders-by-week.csv)");
  });

  test("main.ts --reuse can ask for the pages origin with the launch secret only", async () => {
    const info = readDaemonInfo(dir);
    expect(info).not.toBeNull();
    const ok = await fetch(`${daemon.origin}/pages/origin`, {
      method: "POST",
      headers: { "x-kivobot-launch-secret": info?.secret ?? "" },
    });
    expect(await ok.json()).toEqual({ ok: true, origin: daemon.pagesOrigin });
    const wrong = await fetch(`${daemon.origin}/pages/origin`, {
      method: "POST",
      headers: { "x-kivobot-launch-secret": "nope" },
    });
    expect(wrong.status).toBe(403);
  });
});
