import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppGatewayError } from "@kivobot/app-gateway";
import { Hono } from "hono";
import { lookupSiteIcon } from "./app-icons";
import {
  CACHE_MS,
  createSiteIconRoute,
  MAX_ICON_FILES,
  MAX_RETRY_HOSTS,
  mountSiteIconRoutes,
  publicHost,
} from "./site-icons";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const signedIn = { sessionOk: (req: Request) => req.headers.get("cookie") === "ok" };
const req = (cookie = "ok") =>
  new Request("http://localhost/site-icons/x", { headers: { cookie } });

let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "kivo-site-icons-"));
});
afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

describe("publicHost", () => {
  test("a public name, in lower case, without a final dot", () => {
    expect(publicHost("WWW.BBC.co.uk")).toBe("www.bbc.co.uk");
    expect(publicHost("example.com.")).toBe("example.com");
    expect(publicHost("xn--80ak6aa92e.xn--p1ai")).toBe("xn--80ak6aa92e.xn--p1ai");
  });

  test("private and odd hosts are refused", () => {
    for (const host of [
      "localhost",
      "127.0.0.1",
      "192.168.1.1",
      "10.0.0.8",
      "0x7f.1",
      "2130706433",
      "::1",
      "[::1]",
      "fe80::1",
      "printer.local",
      "nas.lan",
      "db.internal",
      "router.home.arpa",
      "app.localhost",
      "intranet",
      "a..b",
      "-bad.com",
      "bad-.com",
      "../etc/passwd",
      "%2e%2e",
      "a b.com",
      "",
      `${"a".repeat(64)}.com`,
    ]) {
      expect(publicHost(host)).toBeNull();
    }
  });
});

describe("GET /site-icons/:host", () => {
  test("needs the session cookie", async () => {
    let calls = 0;
    const route = createSiteIconRoute({
      dataDir,
      auth: () => signedIn,
      platform: "darwin",
      lookup: async () => {
        calls++;
        return "ok";
      },
    });
    expect((await route.handle(req("bad"), "example.com")).status).toBe(401);
    const noAuth = createSiteIconRoute({ dataDir, auth: () => null, platform: "darwin" });
    expect((await noAuth.handle(req(), "example.com")).status).toBe(401);
    expect(calls).toBe(0);
  });

  test("a private host is refused before anything is fetched", async () => {
    const asked: string[] = [];
    const route = createSiteIconRoute({
      dataDir,
      auth: () => signedIn,
      platform: "darwin",
      lookup: async (host) => {
        asked.push(host);
        return "ok";
      },
    });
    for (const host of ["127.0.0.1", "192.168.1.1", "localhost", "printer.local", "[::1]"]) {
      expect((await route.handle(req(), host)).status).toBe(404);
    }
    expect(asked).toEqual([]);
  });

  test("draws once, serves the cached PNG for 7 days, then fetches again", async () => {
    let clock = 1_000_000;
    let calls = 0;
    const route = createSiteIconRoute({
      dataDir,
      auth: () => signedIn,
      platform: "darwin",
      now: () => clock,
      lookup: async (_host, out) => {
        calls++;
        writeFileSync(out, PNG);
        return "ok";
      },
    });
    const first = await route.handle(req(), "Example.com");
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("image/png");
    expect(first.headers.get("content-security-policy")).toContain("sandbox");
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(PNG);
    expect(existsSync(join(dataDir, "site-icons", "example.com.png"))).toBe(true);
    // The file's age comes from its modified time, so the clock follows real time here.
    clock = Date.now() + CACHE_MS - 60_000;
    expect((await route.handle(req(), "example.com")).status).toBe(200);
    expect(calls).toBe(1);
    clock = Date.now() + CACHE_MS + 60_000;
    expect((await route.handle(req(), "example.com")).status).toBe(200);
    expect(calls).toBe(2);
  });

  test("an old icon stays when fetching it again fails", async () => {
    let clock = Date.now();
    let ok = true;
    const route = createSiteIconRoute({
      dataDir,
      auth: () => signedIn,
      platform: "darwin",
      now: () => clock,
      lookup: async (_host, out) => {
        if (!ok) return "network";
        writeFileSync(out, PNG);
        return "ok";
      },
    });
    expect((await route.handle(req(), "example.com")).status).toBe(200);
    ok = false;
    clock = Date.now() + CACHE_MS + 60_000;
    expect((await route.handle(req(), "example.com")).status).toBe(200);
  });

  test("a failure answers 404 and is not tried again for a while", async () => {
    let clock = 0;
    let calls = 0;
    const route = createSiteIconRoute({
      dataDir,
      auth: () => signedIn,
      platform: "darwin",
      now: () => clock,
      lookup: async () => {
        calls++;
        return "none";
      },
    });
    expect((await route.handle(req(), "example.com")).status).toBe(404);
    expect((await route.handle(req(), "example.com")).status).toBe(404);
    expect(calls).toBe(1);
    clock = 11 * 60 * 1000;
    expect((await route.handle(req(), "example.com")).status).toBe(404);
    expect(calls).toBe(2);
  });

  test("the folder keeps the newest icons only; the oldest are removed", async () => {
    const route = createSiteIconRoute({
      dataDir,
      auth: () => signedIn,
      platform: "darwin",
      maxFiles: 3,
      lookup: async (_host, out) => {
        writeFileSync(out, PNG);
        return "ok";
      },
    });
    const folder = join(dataDir, "site-icons");
    for (let i = 1; i <= 5; i++) {
      expect((await route.handle(req(), `site${i}.example.com`)).status).toBe(200);
      // Each icon a minute newer than the last, whatever the disk's clock step.
      const at = new Date(Date.now() - (10 - i) * 60_000);
      utimesSync(join(folder, `site${i}.example.com.png`), at, at);
    }
    expect((await route.handle(req(), "site6.example.com")).status).toBe(200);
    expect(readdirSync(folder).sort()).toEqual([
      "site4.example.com.png",
      "site5.example.com.png",
      "site6.example.com.png",
    ]);
    expect(MAX_ICON_FILES).toBe(500);
  });

  test("the list of failed hosts is capped; the oldest is forgotten and may be tried again", async () => {
    const asked: string[] = [];
    const route = createSiteIconRoute({
      dataDir,
      auth: () => signedIn,
      platform: "darwin",
      now: () => 0,
      maxRetryHosts: 2,
      lookup: async (host) => {
        asked.push(host);
        return "none";
      },
    });
    for (const host of ["a.example.com", "b.example.com", "c.example.com"]) {
      expect((await route.handle(req(), host)).status).toBe(404);
    }
    // c is remembered, so it is not asked again. a was the oldest and was forgotten.
    await route.handle(req(), "c.example.com");
    expect(asked).toEqual(["a.example.com", "b.example.com", "c.example.com"]);
    await route.handle(req(), "a.example.com");
    expect(asked).toHaveLength(4);
    expect(MAX_RETRY_HOSTS).toBe(1_000);
  });

  test("two requests at once share one lookup", async () => {
    let calls = 0;
    const route = createSiteIconRoute({
      dataDir,
      auth: () => signedIn,
      platform: "darwin",
      lookup: async (_host, out) => {
        calls++;
        await new Promise((r) => setTimeout(r, 10));
        writeFileSync(out, PNG);
        return "ok";
      },
    });
    const [a, b] = await Promise.all([
      route.handle(req(), "example.com"),
      route.handle(req(), "example.com"),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(calls).toBe(1);
  });

  test("off macOS nothing is fetched", async () => {
    let calls = 0;
    const route = createSiteIconRoute({
      dataDir,
      auth: () => signedIn,
      platform: "linux",
      lookup: async () => {
        calls++;
        return "ok";
      },
    });
    expect((await route.handle(req(), "example.com")).status).toBe(404);
    expect(calls).toBe(0);
  });

  test("mounted on a Hono app", async () => {
    const app = new Hono();
    mountSiteIconRoutes(app, {
      dataDir,
      auth: () => signedIn,
      platform: "darwin",
      lookup: async (_host, out) => {
        writeFileSync(out, PNG);
        return "ok";
      },
    });
    const ok = await app.request("/site-icons/example.com", { headers: { cookie: "ok" } });
    expect(ok.status).toBe(200);
    const refused = await app.request("/site-icons/127.0.0.1", { headers: { cookie: "ok" } });
    expect(refused.status).toBe(404);
  });
});

describe("lookupSiteIcon", () => {
  test("an address the public-only rule refuses gives none, not a network failure", async () => {
    const refusing = (async () => {
      throw new AppGatewayError("invalid", "That address is on a private network.");
    }) as unknown as typeof fetch;
    const out = join(dataDir, "icon.png");
    const result = await lookupSiteIcon("example.com", out, {
      fetch: refusing,
      run: async () => ({ code: 1, stdout: "" }),
    });
    expect(result).toBe("none");
    expect(existsSync(out)).toBe(false);
  });
});
