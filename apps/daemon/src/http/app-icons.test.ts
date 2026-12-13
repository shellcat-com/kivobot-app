import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { guardedFetch } from "@kivobot/app-gateway";
import { APP_LOGOS, type AppLogo, CATALOG, resolveLogo } from "@kivobot/app-gateway/catalog";
import {
  contrast,
  DARK_GLYPH,
  GLYPH_SLUGS,
  glyphColor,
  glyphTile,
  LIGHT_GLYPH,
} from "./app-glyphs";
import {
  type AppIconRouteOptions,
  createAppIconRoute,
  FAILURE_RETRY_MS,
  ICON_MAX_BYTES,
  ICON_MAX_PIXELS,
  iconLinks,
  imageSize,
  isImage,
  NETWORK_RETRY_MS,
  PAGE_ICONS_MAX,
} from "./app-icons";

/** The start of a PNG file: the signature and the header chunk with the size. */
function png(width: number, height: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes.set([8, 6, 0, 0, 0], 24);
  return bytes;
}

const PNG = png(180, 180);
/** An ICO file's list, with one 16 px picture. */
const ICO = new Uint8Array([0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 22, 0, 0, 0]);

let dataDir = "";
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "kivo-icons-"));
});
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

/** A sips stand-in: writes a PNG to --out when the input is a PNG, ICO, JPEG, GIF, or WebP. */
async function fakeRun(argv: string[]) {
  if (argv[0] === "plutil") return { code: 0, stdout: "AppIcon\n" };
  const out = argv[argv.indexOf("--out") + 1] as string;
  const input = argv[argv.indexOf("--out") - 1] as string;
  if (!isImage(new Uint8Array(readFileSync(input)))) return { code: 1, stdout: "" };
  writeFileSync(out, PNG);
  return { code: 0, stdout: "" };
}

interface Served {
  url: string;
  status?: number;
  type: string;
  body: string | Uint8Array<ArrayBuffer>;
}

function fakeFetch(served: Served[]) {
  const calls: string[] = [];
  const fetchFn = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(url);
    const hit = served.find((s) => s.url === url);
    if (!hit)
      return new Response("missing", { status: 404, headers: { "content-type": "text/html" } });
    return new Response(hit.body, {
      status: hit.status ?? 200,
      headers: { "content-type": hit.type },
    });
  }) as typeof fetch;
  return { fetchFn, calls };
}

function route(logos: Record<string, AppLogo>, extra: Partial<AppIconRouteOptions> = {}) {
  return createAppIconRoute({
    dataDir,
    logoFor: (id) => logos[id] ?? null,
    run: fakeRun,
    ...extra,
  });
}

describe("the logo resolver", () => {
  test("every catalogue app has a logo, and every glyph slug is drawable", () => {
    for (const app of CATALOG) {
      const logo = resolveLogo({ id: app.id, kind: app.kind, host: null });
      expect(logo, app.id).not.toBeNull();
      if (app.kind === "mac") expect(logo?.kind).toBe("mac");
      if (logo?.kind === "glyph") expect(GLYPH_SLUGS).toContain(logo.slug);
    }
  });

  test("the four brands simple-icons lacks use their site", () => {
    for (const id of ["canva", "monday", "slack", "microsoft-365"]) {
      expect(APP_LOGOS[id]?.kind).toBe("site");
    }
  });

  test("a custom connector uses its server's host; a command has none", () => {
    expect(resolveLogo({ id: "01J", kind: "custom", host: "Wiki.Example.com" })).toEqual({
      kind: "site",
      domain: "wiki.example.com",
      custom: true,
    });
    expect(resolveLogo({ id: "01J", kind: "custom", host: null })).toBeNull();
    expect(resolveLogo({ id: "01J", kind: "custom", host: "bad/host" })).toBeNull();
    expect(resolveLogo({ id: "toString", kind: "online", host: null })).toBeNull();
  });

  test("the glyph colour is the one with more contrast on the brand colour", () => {
    expect(glyphColor("#000000")).toBe(LIGHT_GLYPH);
    expect(glyphColor("#ffffff")).toBe(DARK_GLYPH);
    // Supabase green and Zapier orange take whichever reads better, at least 3 to 1.
    for (const slug of GLYPH_SLUGS) {
      const svg = glyphTile(slug) ?? "";
      const tile = /<rect[^>]*fill="(#[0-9a-f]{6})"/.exec(svg)?.[1] ?? "";
      const glyph = /<path[^>]*fill="(#[0-9a-f]{6})"/.exec(svg)?.[1] ?? "";
      expect(contrast(tile, glyph), slug).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("GET /app-icons/:appId", () => {
  test("a glyph app gets an SVG tile, and an unknown id a 404", async () => {
    const r = route({ notion: { kind: "glyph", slug: "notion" } });
    const ok = await r.handle("notion");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/svg+xml");
    expect(ok.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(await ok.text()).toStartWith("<svg");
    expect((await r.handle("nope")).status).toBe(404);
    expect((await r.handle("../etc")).status).toBe(404);
  });

  test("a site icon: apple-touch-icon first, fetched once, then served from the cache", async () => {
    const page = `<html><head>
      <link rel="icon" href="/small.png" sizes="16x16">
      <link rel="apple-touch-icon" href="https://cdn.example.com/touch.png">
    </head><body>`;
    const { fetchFn, calls } = fakeFetch([
      { url: "https://example.com/", type: "text/html", body: page },
      { url: "https://cdn.example.com/touch.png", type: "image/png", body: PNG },
    ]);
    const r = route(
      { canva: { kind: "site", domain: "example.com", custom: false } },
      { fetchFor: () => fetchFn },
    );
    const [first, second] = await Promise.all([r.handle("canva"), r.handle("canva")]);
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("image/png");
    expect(second.status).toBe(200);
    expect(calls).toEqual(["https://example.com/", "https://cdn.example.com/touch.png"]);
    expect(readdirSync(join(dataDir, "app-icons"))).toEqual(["site-example.com.png"]);

    // A new route on the same data folder serves the file without the network.
    const again = route(
      { canva: { kind: "site", domain: "example.com", custom: false } },
      { fetchFor: () => fetchFn },
    );
    expect((await again.handle("canva")).status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  test("a registry icon file (T45): drawn when it is an image, else the website's icon", async () => {
    const { fetchFn, calls } = fakeFetch([
      { url: "https://cdn.example.com/notes.png", type: "image/png", body: PNG },
      { url: "https://cdn.example.com/broken.png", type: "text/html", body: "<html>" },
      { url: "https://notes.example.com/favicon.ico", type: "image/x-icon", body: ICO },
    ]);
    const asked: boolean[] = [];
    const r = route(
      {
        good: { kind: "icon", url: "https://cdn.example.com/notes.png", fallbackDomain: null },
        broken: {
          kind: "icon",
          url: "https://cdn.example.com/broken.png",
          fallbackDomain: "notes.example.com",
        },
        none: { kind: "icon", url: "https://cdn.example.com/missing.png", fallbackDomain: null },
      },
      {
        fetchFor: (custom) => {
          asked.push(custom);
          return fetchFn;
        },
      },
    );
    expect((await r.handle("good")).status).toBe(200);
    expect((await r.handle("broken")).status).toBe(200);
    expect((await r.handle("none")).status).toBe(404);
    expect(calls).toEqual([
      "https://cdn.example.com/notes.png",
      "https://cdn.example.com/broken.png",
      "https://notes.example.com/",
      "https://notes.example.com/favicon.ico",
      "https://cdn.example.com/missing.png",
    ]);
    // A registry's addresses are always held to the public-only rule.
    expect(asked.every((custom) => custom === false)).toBe(true);
    expect(
      readdirSync(join(dataDir, "app-icons")).filter((f) => f.startsWith("icon-")),
    ).toHaveLength(2);
  });

  test("a refused page still names its icon; then /favicon.ico", async () => {
    const { fetchFn, calls } = fakeFetch([
      {
        url: "https://example.com/",
        status: 403,
        type: "text/html",
        body: '<link rel="shortcut icon" href="favicon.ico" />',
      },
      { url: "https://example.com/favicon.ico", type: "image/x-icon", body: ICO },
    ]);
    const r = route(
      { a: { kind: "site", domain: "example.com", custom: false } },
      { fetchFor: () => fetchFn },
    );
    expect((await r.handle("a")).status).toBe(200);
    expect(calls).toEqual(["https://example.com/", "https://example.com/favicon.ico"]);
  });

  test("an icon over 256 KB is skipped, and so is a file that is not an image", async () => {
    const big = new Uint8Array(ICON_MAX_BYTES + 1);
    big.set(PNG);
    const { fetchFn, calls } = fakeFetch([
      {
        url: "https://example.com/",
        type: "text/html",
        body: '<link rel="apple-touch-icon" href="/big.png"><link rel="icon" href="/page.png">',
      },
      { url: "https://example.com/big.png", type: "image/png", body: big },
      { url: "https://example.com/page.png", type: "image/png", body: "<html>not an image" },
      { url: "https://example.com/favicon.ico", type: "image/x-icon", body: ICO },
    ]);
    const r = route(
      { a: { kind: "site", domain: "example.com", custom: false } },
      { fetchFor: () => fetchFn },
    );
    expect((await r.handle("a")).status).toBe(200);
    expect(calls).toEqual([
      "https://example.com/",
      "https://example.com/big.png",
      "https://example.com/page.png",
      "https://example.com/favicon.ico",
    ]);
  });

  test("offline: 404, nothing cached, and one retry only after the wait", async () => {
    let clock = 0;
    let online = false;
    const calls: string[] = [];
    const fetchFn = (async (input: string | URL | Request) => {
      calls.push(String(input));
      if (!online) throw new TypeError("offline");
      return String(input).endsWith("/")
        ? new Response("<head></head>", { headers: { "content-type": "text/html" } })
        : new Response(ICO, { headers: { "content-type": "image/x-icon" } });
    }) as typeof fetch;
    const r = route(
      { a: { kind: "site", domain: "example.com", custom: false } },
      { fetchFor: () => fetchFn, now: () => clock },
    );
    const miss = await r.handle("a");
    expect(miss.status).toBe(404);
    expect(miss.headers.get("cache-control")).toBe("no-store");
    expect(existsSync(join(dataDir, "app-icons", "site-example.com.png"))).toBe(false);
    const tried = calls.length;
    online = true;
    clock += NETWORK_RETRY_MS - 1;
    expect((await r.handle("a")).status).toBe(404);
    expect(calls).toHaveLength(tried);
    // A network error is tried again after a minute, not ten.
    clock += 1;
    expect((await r.handle("a")).status).toBe(200);
  });

  test("a site with no icon is left alone for the long wait", async () => {
    let clock = 0;
    const { fetchFn, calls } = fakeFetch([]);
    const r = route(
      { a: { kind: "site", domain: "example.com", custom: false } },
      { fetchFor: () => fetchFn, now: () => clock },
    );
    expect((await r.handle("a")).status).toBe(404);
    const tried = calls.length;
    clock += NETWORK_RETRY_MS;
    expect((await r.handle("a")).status).toBe(404);
    expect(calls).toHaveLength(tried);
    clock += FAILURE_RETRY_MS;
    expect((await r.handle("a")).status).toBe(404);
    expect(calls.length).toBeGreaterThan(tried);
  });

  test("a site icon is drawn at 96 px with no padding step", async () => {
    const runs: string[][] = [];
    const { fetchFn } = fakeFetch([
      { url: "https://example.com/favicon.ico", type: "image/x-icon", body: ICO },
    ]);
    const r = route(
      { a: { kind: "site", domain: "example.com", custom: false } },
      {
        fetchFor: () => fetchFn,
        run: (argv) => {
          runs.push(argv);
          return fakeRun(argv);
        },
      },
    );
    expect((await r.handle("a")).status).toBe(200);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toContain("--resampleHeightWidthMax");
    expect(runs[0]).toContain("96");
    // sips pads with black when the picture has no alpha, so it is never asked to pad.
    expect(runs[0]).not.toContain("-p");
    expect(runs[0]).not.toContain("--padToHeightWidth");
  });

  test("at most four icon links from a page are tried, then /favicon.ico", async () => {
    const links = Array.from(
      { length: 9 },
      (_, i) => `<link rel="icon" href="/i${i}.png" sizes="${90 - i}x${90 - i}">`,
    ).join("");
    const { fetchFn, calls } = fakeFetch([
      { url: "https://example.com/", type: "text/html", body: links },
    ]);
    const r = route(
      { a: { kind: "site", domain: "example.com", custom: false } },
      { fetchFor: () => fetchFn },
    );
    expect((await r.handle("a")).status).toBe(404);
    expect(calls).toEqual([
      "https://example.com/",
      ...Array.from({ length: PAGE_ICONS_MAX }, (_, i) => `https://example.com/i${i}.png`),
      "https://example.com/favicon.ico",
    ]);
  });

  test("the per-try timeout covers a DNS lookup that hangs, and the lookup has one deadline", async () => {
    const { fetchFn, calls } = fakeFetch([]);
    let lookups = 0;
    const guarded = guardedFetch("app", {
      fetch: fetchFn,
      lookup: () => {
        lookups++;
        return new Promise<string[]>(() => {});
      },
    });
    const logos = { a: { kind: "site", domain: "example.com", custom: false } } as const;
    // Each try gives up by itself: the page, then /favicon.ico. Nothing was fetched.
    const perTry = route(logos, {
      fetchFor: () => guarded,
      fetchTimeoutMs: 30,
      lookupTimeoutMs: 5_000,
    });
    let started = Date.now();
    expect((await perTry.handle("a")).status).toBe(404);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(lookups).toBe(2);
    expect(calls).toEqual([]);

    // The whole lookup ends at its deadline, before the first try's own timeout.
    rmSync(join(dataDir, "app-icons"), { recursive: true, force: true });
    lookups = 0;
    const whole = route(logos, {
      fetchFor: () => guarded,
      fetchTimeoutMs: 5_000,
      lookupTimeoutMs: 30,
    });
    started = Date.now();
    expect((await whole.handle("a")).status).toBe(404);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(lookups).toBe(1);
    expect(calls).toEqual([]);
  });

  test("a custom site's page and redirects cannot reach other private hosts", async () => {
    const page = `<head>
      <link rel="apple-touch-icon" href="https://printer.lan/icon.png">
      <link rel="icon" href="/hop.png" sizes="64x64">
      <link rel="icon" href="/own.png" sizes="32x32">
    </head>`;
    const calls: string[] = [];
    const served: Record<string, Response> = {
      "https://wiki.lan/": new Response(page, { headers: { "content-type": "text/html" } }),
      "https://wiki.lan/hop.png": new Response(null, {
        status: 302,
        headers: { location: "https://router.lan/admin.png" },
      }),
      "https://wiki.lan/own.png": new Response(PNG, { headers: { "content-type": "image/png" } }),
    };
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      // The request goes to the checked IP address and names the host in its Host header (T45).
      const url = new URL(String(input));
      const named = `${url.protocol}//${new Headers(init?.headers).get("host") ?? url.host}${url.pathname}`;
      calls.push(named);
      return served[named] ?? new Response(PNG, { headers: { "content-type": "image/png" } });
    }) as typeof fetch;
    // Every name here is on the private network.
    const rules: boolean[] = [];
    const r = route(
      { wiki: { kind: "site", domain: "wiki.lan", custom: true } },
      {
        fetchFor: (custom) => {
          rules.push(custom);
          return guardedFetch(custom ? "custom" : "app", {
            fetch: fetchFn,
            lookup: async () => ["192.168.1.20"],
          });
        },
      },
    );
    expect((await r.handle("wiki")).status).toBe(200);
    // The other hosts were never fetched: not from the page's link, and not from a redirect.
    expect(calls).toEqual([
      "https://wiki.lan/",
      "https://wiki.lan/hop.png",
      "https://wiki.lan/own.png",
    ]);
    // The page, the other host, the hop, its target, and the site's own icon.
    expect(rules).toEqual([true, false, true, false, true]);
  });

  test("a picture over 2048 px a side is refused before sips runs", async () => {
    const runs: string[][] = [];
    const { fetchFn } = fakeFetch([
      {
        url: "https://example.com/",
        type: "text/html",
        body: '<link rel="apple-touch-icon" href="/huge.png"><link rel="icon" href="/odd.png">',
      },
      {
        url: "https://example.com/huge.png",
        type: "image/png",
        body: png(ICON_MAX_PIXELS + 1, 16),
      },
      // A PNG signature with no header: its size cannot be read.
      {
        url: "https://example.com/odd.png",
        type: "image/png",
        body: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]),
      },
      {
        url: "https://example.com/favicon.ico",
        type: "image/png",
        body: png(ICON_MAX_PIXELS, ICON_MAX_PIXELS),
      },
    ]);
    const r = route(
      { a: { kind: "site", domain: "example.com", custom: false } },
      {
        fetchFor: () => fetchFn,
        run: (argv) => {
          runs.push(argv);
          return fakeRun(argv);
        },
      },
    );
    expect((await r.handle("a")).status).toBe(200);
    expect(runs).toHaveLength(1);
  });

  test("a cached file that cannot be read answers 404, not an error", async () => {
    // A folder where the PNG should be: it exists, and reading it fails.
    mkdirSync(join(dataDir, "app-icons", "site-example.com.png"), { recursive: true });
    const { fetchFn, calls } = fakeFetch([]);
    const r = route(
      { a: { kind: "site", domain: "example.com", custom: false } },
      { fetchFor: () => fetchFn },
    );
    const res = await r.handle("a");
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(calls).toEqual([]);
  });

  test("a catalogue site is fetched under the public-address rules", async () => {
    const { fetchFn, calls } = fakeFetch([]);
    const guarded = guardedFetch("app", { fetch: fetchFn, lookup: async () => ["10.0.0.5"] });
    const r = route(
      { a: { kind: "site", domain: "intranet.example.com", custom: false } },
      { fetchFor: () => guarded },
    );
    expect((await r.handle("a")).status).toBe(404);
    expect(calls).toEqual([]);
  });

  test("a Mac app's icon comes from the app's icns", async () => {
    const r = route({ notes: { kind: "mac", path: "/System/Applications/Notes.app" } });
    const has = existsSync("/System/Applications/Notes.app/Contents/Resources/AppIcon.icns");
    const res = await r.handle("notes");
    // The fake sips takes only common image files, not icns, so only the real one passes.
    expect(res.status).toBe(404);
    if (!has) return;
    const real = createAppIconRoute({
      dataDir,
      logoFor: () => ({ kind: "mac", path: "/System/Applications/Notes.app" }),
    });
    const png = await real.handle("notes");
    expect(png.status).toBe(200);
    expect(isImage(new Uint8Array(await png.arrayBuffer()))).toBe(true);
    expect(existsSync(join(dataDir, "app-icons", "mac-notes.png"))).toBe(true);
  });

  test("a Mac app that is not installed gives 404", async () => {
    const r = route({ x: { kind: "mac", path: "/System/Applications/NoSuchApp.app" } });
    expect((await r.handle("x")).status).toBe(404);
  });
});

describe("the size in a picture's header", () => {
  test("PNG, GIF, JPEG, WebP, and ICO", () => {
    expect(imageSize(png(180, 90))).toEqual({ width: 180, height: 90 });

    const gif = new Uint8Array(13);
    gif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0xf0, 0x00]);
    expect(imageSize(gif)).toEqual({ width: 320, height: 240 });

    // Start, an APP0 segment to skip, then the frame header: height 600, width 800.
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58,
      0x03, 0x20, 0x03,
    ]);
    expect(imageSize(jpeg)).toEqual({ width: 800, height: 600 });

    const webp = (kind: string, at: number, data: number[]) => {
      const bytes = new Uint8Array(30);
      bytes.set(new TextEncoder().encode("RIFF"));
      bytes.set(new TextEncoder().encode(`WEBP${kind}`), 8);
      bytes.set(data, at);
      return bytes;
    };
    // Extended: each side less one, in three bytes. 4096 by 2.
    expect(imageSize(webp("VP8X", 24, [0xff, 0x0f, 0x00, 0x01, 0x00, 0x00]))).toEqual({
      width: 4096,
      height: 2,
    });
    // Lossy: the start code, then each side in two bytes. 64 by 48.
    expect(imageSize(webp("VP8 ", 23, [0x9d, 0x01, 0x2a, 0x40, 0x00, 0x30, 0x00]))).toEqual({
      width: 64,
      height: 48,
    });
    // Lossless: 0x2f, then 14 bits a side, each less one. 3 by 2.
    expect(imageSize(webp("VP8L", 20, [0x2f, 0x02, 0x40, 0x00, 0x00]))).toEqual({
      width: 3,
      height: 2,
    });

    expect(imageSize(ICO)).toEqual({ width: 16, height: 16 });
    // An ICO whose list says 16 px while the PNG inside says 5000.
    const inner = png(5000, 5000);
    const ico = new Uint8Array(22 + inner.byteLength);
    ico.set(ICO);
    ico.set(inner, 22);
    expect(imageSize(ico)).toEqual({ width: 5000, height: 5000 });

    expect(imageSize(new TextEncoder().encode("<html>not an image"))).toBeNull();
  });
});

describe("icon links in a page", () => {
  test("touch icons first, then icons by size; SVG and non-https skipped", () => {
    const html = `
      <link rel="icon" type="image/svg+xml" href="/i.svg">
      <link rel="icon" href="/32.png" sizes="32x32">
      <link href='/64.png' rel='icon' sizes='16x16 64x64'>
      <link rel="apple-touch-icon" href="/touch.png">
      <link rel="icon" href="http://example.com/plain.png">
      <link rel="stylesheet" href="/s.css">`;
    expect(iconLinks(html, new URL("https://example.com/"))).toEqual([
      "https://example.com/touch.png",
      "https://example.com/64.png",
      "https://example.com/32.png",
    ]);
  });
});

// T55: off a Mac there is no sips, so only glyph tiles are drawn. Nothing is fetched or run.
describe("off a Mac", () => {
  test("a glyph is drawn; site and Mac icons answer 404 without a fetch or a command", async () => {
    for (const platform of ["linux", "win32"]) {
      const { fetchFn, calls } = fakeFetch([]);
      const ran: string[][] = [];
      const icons = route(
        {
          gh: { kind: "glyph", slug: GLYPH_SLUGS[0] as string },
          site: { kind: "site", domain: "example.com", custom: false },
          mail: { kind: "mac", path: "/System/Applications/Mail.app" },
        },
        {
          platform,
          fetchFor: () => fetchFn,
          run: async (argv) => {
            ran.push(argv);
            return { code: 1, stdout: "" };
          },
        },
      );
      expect((await icons.handle("gh")).status).toBe(200);
      expect((await icons.handle("site")).status).toBe(404);
      expect((await icons.handle("mail")).status).toBe(404);
      expect(calls).toEqual([]);
      expect(ran).toEqual([]);
    }
  });
});
