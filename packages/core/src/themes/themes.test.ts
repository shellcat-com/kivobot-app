import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import type { AppEvent, CustomThemeDraft } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { CoreError } from "../errors";
import { harness } from "../runs/test-harness";
import {
  isPrivateHost,
  listZip,
  MAX_THEMES,
  OpenVsxClient,
  readThemes,
  readZipEntry,
  ThemeStore,
  vsixPath,
  writeZip,
} from ".";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const { id: _id, createdAt: _c, updatedAt: _u, ...draft } = examples.customTheme;
const theDraft: CustomThemeDraft = draft;

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "kivobot-themes-"));
  dirs.push(dir);
  const h = harness();
  const events: AppEvent[] = [];
  h.runtime.hub.subscribe({ event: (_seq, e) => events.push(e) });
  let n = 0;
  const store = new ThemeStore({
    dataDir: dir,
    hub: h.runtime.hub,
    clock: h.clock,
    newId: () => `T${++n}`,
  });
  return { dir, store, events, h };
}

describe("the theme store", () => {
  test("save writes one file per theme and emits theme.changed", () => {
    const { dir, store, events } = setup();
    const saved = store.save(theDraft);
    expect(saved.id).toBe("t1");
    expect(saved.createdAt).toBe(saved.updatedAt);
    const file = join(dir, "themes", "t1.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(saved);
    expect(events).toEqual([{ type: "theme.changed", id: "t1", theme: saved }]);
    expect(store.list()).toEqual([saved]);
  });

  test("save with an id replaces it and keeps createdAt; list survives a new store", () => {
    const { dir, store, h } = setup();
    const first = store.save(theDraft);
    h.clock.advance(5_000);
    const second = store.save({ ...theDraft, id: first.id, name: "Harbour night" });
    expect(second.createdAt).toBe(first.createdAt);
    expect(second.updatedAt).not.toBe(first.updatedAt);
    const again = new ThemeStore({ dataDir: dir, hub: h.runtime.hub, clock: h.clock });
    expect(again.list().map((t) => t.name)).toEqual(["Harbour night"]);
  });

  test("remove deletes the file and emits a null theme", () => {
    const { dir, store, events } = setup();
    const saved = store.save(theDraft);
    store.remove(saved.id);
    expect(existsSync(join(dir, "themes", `${saved.id}.json`))).toBe(false);
    expect(events.at(-1)).toEqual({ type: "theme.changed", id: saved.id, theme: null });
    expect(() => store.remove(saved.id)).toThrow(CoreError);
  });

  test("a bad theme is refused, and a damaged or stray file is skipped", () => {
    const { dir, store } = setup();
    expect(() => store.save({ ...theDraft, name: "" })).toThrow(CoreError);
    expect(() => store.save({ ...theDraft, colors: { ...theDraft.colors, bg: "blue" } })).toThrow(
      CoreError,
    );
    const saved = store.save(theDraft);
    writeFileSync(join(dir, "themes", "broken.json"), "{");
    writeFileSync(join(dir, "themes", "other.json"), JSON.stringify({ ...saved, id: "x" }));
    writeFileSync(join(dir, "themes", "notes.txt"), "hello");
    expect(store.list().map((t) => t.id)).toEqual([saved.id]);
    expect(store.get("../etc")).toBeNull();
  });

  test("ids are lower case; ids starting with __ are the page's own and refused", () => {
    const { store } = setup();
    const saved = store.save({ ...theDraft, id: "MiXeD01" });
    expect(saved.id).toBe("mixed01");
    expect(store.get("MIXED01")?.id).toBe("mixed01");
    expect(() => store.save({ ...theDraft, id: "__preview" })).toThrow(CoreError);
    expect(store.get("__preview")).toBeNull();
  });

  test("a stale .tmp file from a crash is cleared when the store starts", () => {
    const { dir, h } = setup();
    mkdirSync(join(dir, "themes"), { recursive: true });
    const stale = join(dir, "themes", "a.json.123.tmp");
    const fresh = join(dir, "themes", "b.json.124.tmp");
    writeFileSync(stale, "{");
    writeFileSync(fresh, "{");
    const old = new Date(Date.now() - 5 * 60_000);
    utimesSync(stale, old, old);
    new ThemeStore({ dataDir: dir, hub: h.runtime.hub, clock: h.clock });
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });

  test(`at most ${MAX_THEMES} themes; a save over an existing one still works`, () => {
    const { store } = setup();
    let first = "";
    for (let i = 0; i < MAX_THEMES; i++) {
      const t = store.save(theDraft);
      if (i === 0) first = t.id;
    }
    expect(() => store.save(theDraft)).toThrow(/the most KivoBot keeps/);
    expect(store.save({ ...theDraft, id: first, name: "Still fine" }).name).toBe("Still fine");
  });

  test("an empty data folder lists nothing", () => {
    expect(setup().store.list()).toEqual([]);
  });
});

// ---- Open VSX ----

const NORD = JSON.stringify({
  name: "Nordish",
  type: "dark",
  colors: { "editor.background": "#2e3440", focusBorder: "#88c0d0" },
});

function vsix(extra: Record<string, string> = {}, themes?: unknown[]) {
  return writeZip({
    "extension.vsixmanifest": "<xml/>",
    "extension/package.json": JSON.stringify({
      name: "nordish",
      contributes: {
        themes: themes ?? [
          { label: "Nordish", uiTheme: "vs-dark", path: "./themes/nord.json" },
          { label: "Nordish Light", uiTheme: "vs", path: "themes/light.json" },
        ],
      },
    }),
    "extension/themes/nord.json": `// comments are fine\n${NORD}`,
    "extension/themes/light.json": JSON.stringify({ colors: { "editor.background": "#ffffff" } }),
    "extension/images/big.png": "x".repeat(10),
    ...extra,
  });
}

type Route = (url: URL) => Response | Promise<Response>;

function fakeFetch(route: Route) {
  const calls: string[] = [];
  const fetch = async (url: string, init?: { signal?: AbortSignal }) => {
    calls.push(url);
    if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
    return route(new URL(url));
  };
  return { fetch, calls };
}

const BASE = "https://vsx.test";

function openVsx(route: Route, timeoutMs?: number) {
  const f = fakeFetch(route);
  return {
    client: new OpenVsxClient({ fetch: f.fetch, baseUrl: BASE, timeoutMs }),
    calls: f.calls,
  };
}

describe("Open VSX", () => {
  test("search asks the Themes category and reads the results", async () => {
    const { client, calls } = openVsx(() =>
      Response.json({
        extensions: [
          {
            namespace: "arcticicestudio",
            name: "nord-visual-studio-code",
            version: "0.19.0",
            displayName: "Nord",
            description: "Arctic",
            downloadCount: 73138,
          },
          { namespace: "bad ns", name: "x", version: "1" },
          { namespace: "old", name: "gone", version: "1.0.0", deprecated: true },
        ],
      }),
    );
    const hits = await client.search("nord");
    expect(hits).toEqual([
      {
        extensionId: "arcticicestudio.nord-visual-studio-code",
        version: "0.19.0",
        name: "Nord",
        publisher: "arcticicestudio",
        description: "Arctic",
        downloads: 73138,
      },
    ]);
    const url = new URL(calls[0] ?? "");
    expect(url.pathname).toBe("/api/-/search");
    expect(url.searchParams.get("category")).toBe("Themes");
    expect(url.searchParams.get("query")).toBe("nord");
  });

  test("themes reads only the files contributes.themes names, and caches", async () => {
    const zip = vsix();
    const { client, calls } = openVsx((url) => {
      if (url.pathname === "/api/acme/nordish/1.0.0") {
        return Response.json({ files: { download: `${BASE}/files/acme.nordish-1.0.0.vsix` } });
      }
      if (url.pathname === "/files/acme.nordish-1.0.0.vsix")
        return new Response(new Blob([zip as Uint8Array<ArrayBuffer>]));
      return new Response("no", { status: 404 });
    });
    const themes = await client.themes("acme.nordish", "1.0.0");
    expect(themes.map((t) => t.label)).toEqual(["Nordish", "Nordish Light"]);
    expect(themes[0]?.uiTheme).toBe("vs-dark");
    expect(themes[0]?.text).toContain('"editor.background":"#2e3440"');
    await client.themes("acme.nordish", "1.0.0");
    expect(calls).toHaveLength(2);
  });

  test("plain errors: not found, offline, a server error, a timeout", async () => {
    const notFound = openVsx(() => new Response("", { status: 404 })).client;
    await expect(notFound.themes("acme.none", "1.0.0")).rejects.toThrow(
      "That theme was not found on Open VSX.",
    );
    const offline = openVsx(() => {
      throw new TypeError("fetch failed");
    }).client;
    await expect(offline.search("x")).rejects.toThrow(/Can't reach Open VSX/);
    const broken = openVsx(() => new Response("", { status: 503 })).client;
    await expect(broken.search("x")).rejects.toThrow(/error \(503\)/);
    const slow = new OpenVsxClient({
      baseUrl: BASE,
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    });
    await expect(slow.search("x")).rejects.toThrow("Open VSX took too long to answer. Try again.");
    await expect(notFound.themes("not an id", "1")).rejects.toThrow(/not an Open VSX/);
  });

  test("redirects: followed by hand to allowed HTTPS hosts only, at most three", async () => {
    const zip = vsix();
    const seen: Array<{ url: string; redirect?: string }> = [];
    const client = new OpenVsxClient({
      baseUrl: "https://open-vsx.org",
      fetch: async (url, init) => {
        seen.push({ url, redirect: init?.redirect });
        const u = new URL(url);
        if (u.pathname === "/api/acme/nordish/1.0.0") {
          return Response.json({
            files: { download: "https://open-vsx.org/api/acme/nordish/1.0.0/file/a.vsix" },
          });
        }
        if (u.hostname === "open-vsx.org" && u.pathname.endsWith("a.vsix")) {
          return new Response(null, {
            status: 302,
            headers: { location: "https://openvsx.eclipsecontent.org/acme/a.vsix" },
          });
        }
        if (u.hostname === "openvsx.eclipsecontent.org")
          return new Response(new Blob([zip as Uint8Array<ArrayBuffer>]));
        return new Response("", { status: 404 });
      },
    });
    expect((await client.themes("acme.nordish", "1.0.0")).length).toBe(2);
    expect(seen.every((s) => s.redirect === "manual")).toBe(true);

    const to = (location: string) =>
      new OpenVsxClient({
        baseUrl: "https://open-vsx.org",
        fetch: async () => new Response(null, { status: 302, headers: { location } }),
      });
    for (const bad of [
      "https://evil.test/a.vsix",
      "http://openvsx.eclipsecontent.org/a.vsix",
      "https://127.0.0.1/a.vsix",
      "https://openvsx.eclipsecontent.org:8443/a.vsix",
    ]) {
      await expect(to(bad).search("x")).rejects.toThrow(/somewhere it may not go/);
    }
    // A loop: open-vsx.org sends to itself again and again.
    await expect(to("https://open-vsx.org/api/-/search").search("x")).rejects.toThrow(
      /too many redirects/,
    );
  });

  test("private addresses", () => {
    for (const h of [
      "localhost",
      "127.0.0.1",
      "10.1.2.3",
      "172.20.0.1",
      "192.168.1.5",
      "169.254.1.1",
      "[::1]",
      "fd00::1",
      "0.0.0.0",
    ]) {
      expect(isPrivateHost(h)).toBe(true);
    }
    for (const h of ["open-vsx.org", "8.8.8.8", "172.32.0.1"]) expect(isPrivateHost(h)).toBe(false);
  });

  test("callers share one download, and it stops when every caller has stopped", async () => {
    let downloads = 0;
    let aborted = false;
    const zip = vsix();
    const client = new OpenVsxClient({
      baseUrl: BASE,
      fetch: (url, init) => {
        if (url.endsWith("/api/acme/nordish/1.0.0")) {
          return Promise.resolve(Response.json({ files: { download: `${BASE}/a.vsix` } }));
        }
        downloads++;
        return new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(
            () => resolve(new Response(new Blob([zip as Uint8Array<ArrayBuffer>]))),
            40,
          );
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
            clearTimeout(timer);
            reject(new Error("aborted"));
          });
        });
      },
    });
    const [a, b] = await Promise.all([
      client.themes("acme.nordish", "1.0.0", { signal: new AbortController().signal }),
      client.themes("acme.nordish", "1.0.0"),
    ]);
    expect(a).toBe(b);
    expect(downloads).toBe(1);

    const stopA = new AbortController();
    const stopB = new AbortController();
    const pa = client.themes("acme.other", "1.0.0", { signal: stopA.signal });
    const pb = client.themes("acme.other", "1.0.0", { signal: stopB.signal });
    await new Promise((r) => setTimeout(r, 5));
    stopA.abort();
    await expect(pa).rejects.toThrow(/stopped/);
    expect(aborted).toBe(false);
    stopB.abort();
    await expect(pb).rejects.toThrow(/stopped/);
    await new Promise((r) => setTimeout(r, 5));
    expect(aborted).toBe(true);
    expect(client.inFlight).toBe(0);
  });

  test("a preview skips an extension over its size cap", async () => {
    const { client } = openVsx((url) => {
      if (url.pathname === "/api/acme/big/1.0.0") {
        return Response.json({ files: { download: `${BASE}/big.vsix` } });
      }
      return new Response("x", { headers: { "content-length": String(6 * 1024 * 1024) } });
    });
    await expect(client.themes("acme.big", "1.0.0", { maxBytes: 5 * 1024 * 1024 })).rejects.toThrow(
      /too large/,
    );
  });

  test("an answer with no stream is still held to the size cap", async () => {
    const { client } = openVsx((url) => {
      if (url.pathname === "/api/acme/big/1.0.0") {
        return Response.json({ files: { download: `${BASE}/big.vsix` } });
      }
      // No content-length and no body to read in parts: only arrayBuffer() has the bytes.
      const res = new Response("x");
      Object.defineProperty(res, "body", { value: null });
      Object.defineProperty(res, "arrayBuffer", {
        value: async () => new ArrayBuffer(6 * 1024 * 1024),
      });
      return res;
    });
    await expect(client.themes("acme.big", "1.0.0", { maxBytes: 5 * 1024 * 1024 })).rejects.toThrow(
      /too large/,
    );
  });

  test("a download from another site is refused", async () => {
    const { client } = openVsx(() =>
      Response.json({ files: { download: "https://elsewhere.test/a.vsix" } }),
    );
    await expect(client.themes("acme.nordish", "1.0.0")).rejects.toThrow(/did not give a download/);
  });
});

describe("reading a vsix", () => {
  test("zip round trip, stored and deflated", () => {
    const zip = writeZip({ "a.txt": "hello" });
    const entries = listZip(zip);
    const a = entries.get("a.txt");
    expect(a).toBeDefined();
    if (!a) return;
    expect(new TextDecoder().decode(readZipEntry(zip, a, 100))).toBe("hello");
    // A deflated entry: patch method 8 into a hand-made zip.
    const body = deflateRawSync(new TextEncoder().encode("deflated text"));
    const manual = writeZip({ "b.txt": body });
    const view = new DataView(manual.buffer);
    const b = listZip(manual).get("b.txt");
    if (!b) throw new Error("missing");
    view.setUint16(8, 8, true);
    expect(new TextDecoder().decode(readZipEntry(manual, { ...b, method: 8, size: 13 }, 100))).toBe(
      "deflated text",
    );
  });

  test("a stored entry whose size field lies is refused before it is read", () => {
    const zip = writeZip({ "a.txt": "hello" });
    const a = listZip(zip).get("a.txt");
    if (!a) throw new Error("missing");
    expect(() => readZipEntry(zip, { ...a, size: 2 }, 100)).toThrow(/damaged/);
    expect(() => readZipEntry(zip, { ...a, compressedSize: 10_000, size: 10_000 }, 100)).toThrow(
      /too large/,
    );
    expect(() => readZipEntry(zip, { ...a, compressedSize: 500 }, 100)).toThrow(/too large/);
    // Says it is small, but its bytes run past the end of the file.
    expect(() => readZipEntry(zip, { ...a, compressedSize: 90, size: 90 }, 100)).toThrow(/damaged/);
  });

  test("no themes, a path that leaves the folder, too large, not a zip", () => {
    expect(() => readThemes(vsix({}, []))).toThrow("This extension has no colour themes.");
    expect(() => readThemes(vsix({}, [{ label: "x", path: "../../etc/passwd" }]))).toThrow(
      "This extension has no colour themes.",
    );
    expect(vsixPath("../x")).toBeNull();
    expect(vsixPath("./themes/../themes/a.json")).toBe("extension/themes/a.json");
    const big = vsix({ "extension/themes/nord.json": "x".repeat(2 * 1024 * 1024 + 1) });
    expect(() => readThemes(big)).toThrow(/larger than 2 MB/);
    expect(() => readThemes(new TextEncoder().encode("not a zip"))).toThrow(/not a zip/);
  });
});
