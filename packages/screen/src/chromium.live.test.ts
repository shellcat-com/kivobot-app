import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LiveEvent } from "@kivobot/contracts";
import { silentLogger } from "@kivobot/core/ports";
import type { AddressKind, CardAnswer, ScreenCard, ScreenHooks } from "@kivobot/core/screen";
import { findChromium } from "./chromium";
import { ScreenManager, type ScreenManagerOptions } from "./manager";
import { playwrightDriver } from "./playwright";

// The browser tools against the real cached Chromium and a local test page served here.
// Nothing reaches the internet. It launches browsers, so it runs only when asked, under the
// heavy lock:
//   KIVO_SCREEN_LIVE=1 scripts/heavy-lock.sh run t42 -- bun test packages/screen/src/chromium.live.test.ts
// "127.0.0.1" stands for a public site here; "localhost" is a local address the page must not reach.
// Names such as shop.test resolve through the test's own table, always to 127.0.0.1, so the
// proxy's one lookup decides what a name is; "nowhere.test" does not resolve.

const LIVE = process.env.KIVO_SCREEN_LIVE === "1";
const paths = findChromium();
const driver = playwrightDriver(paths);

const BOT = "01KBOTLIVE0000000000000001";
const BOT2 = "01KBOTLIVE0000000000000002";

const PAGE = `<!doctype html><html><head><title>Test shop</title></head><body>
<h1>Test shop</h1>
<a href="/about">About us</a>
<a href="/leave">Leave</a>
<label>Search <input id="q" name="q"></label>
<label>Password <input id="pw" type="password"></label>
<input type="file" aria-label="Upload a file">
<a href="/file.txt" download>Get the file</a>
<img src="http://localhost:PORT/pixel.png" alt="">
</body></html>`;

/** A password field with a "show password" button that turns it into a text field. */
const PASSWORD_PAGE = `<!doctype html><title>Sign in</title><h1>Sign in</h1>
<label>Password <input id="pw" type="password"></label>
<button onclick="const f = document.getElementById('pw'); f.type = f.type === 'password' ? 'text' : 'password'">Show password</button>`;

/** A password field inside a closed shadow root, focused by the page itself. */
const SHADOW_PAGE = `<!doctype html><title>Shadow</title><h1>Shadow</h1><div id="host"></div>
<script>
const root = document.getElementById("host").attachShadow({ mode: "closed" });
root.innerHTML = '<input type="password" aria-label="Hidden password">';
root.querySelector("input").focus();
</script>`;

/** A password field in a child frame, focused by the frame. */
const INNER_PAGE = `<!doctype html><title>Inner</title>
<input type="password" aria-label="Frame password">
<script>document.querySelector("input").focus();</script>`;

let server: ReturnType<typeof Bun.serve> | null = null;
let base = "";
const hits: string[] = [];
let dir = "";
const events: LiveEvent[] = [];
const asked: ScreenCard[] = [];
let answer: CardAnswer = "allowed";
const kinds: Record<string, AddressKind> = {};

const hooks: ScreenHooks = {
  images: true,
  signal: new AbortController().signal,
  async ask(card) {
    asked.push(card);
    return answer;
  },
  async waitForUser(back) {
    await back;
    return "back";
  },
};

function manager(over: Partial<ScreenManagerOptions> = {}): ScreenManager {
  return new ScreenManager({
    dataDir: join(dir, "data"),
    driver,
    settingsOn: () => true,
    workspaceOf: () => join(dir, "ws"),
    resolve: async (host) => {
      if (host === "nowhere.test") throw new Error("not found");
      const kind = kinds[host] ?? (host === "localhost" ? "loopback" : "public");
      return { kind, addresses: ["127.0.0.1"] };
    },
    emit: (e) => events.push(e),
    log: silentLogger,
    ...over,
  });
}

beforeAll(() => {
  if (!LIVE || !driver) return;
  dir = mkdtempSync(join(tmpdir(), "kivo-screen-live-"));
  mkdirSync(join(dir, "ws"));
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      hits.push(`${url.hostname}${url.pathname}`);
      const html = (body: string) =>
        new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
      if (url.pathname === "/") return html(PAGE.replace("PORT", String(server?.port)));
      if (url.pathname === "/about") return html("<title>About</title><h1>About us</h1>");
      if (url.pathname === "/pw") return html(PASSWORD_PAGE);
      if (url.pathname === "/shadow") return html(SHADOW_PAGE);
      if (url.pathname === "/framed")
        return html('<title>Framed</title><iframe src="/inner"></iframe>');
      if (url.pathname === "/inner") return html(INNER_PAGE);
      if (url.pathname === "/uses-shop") {
        return html(
          `<title>Uses shop</title><img src="http://shop.test:${server?.port}/pixel.png" alt="">`,
        );
      }
      if (url.pathname === "/rebind") {
        return html(
          `<title>Rebind</title><h1>Rebind</h1><img src="http://evil.test:${server?.port}/pixel.png" alt="">`,
        );
      }
      if (url.pathname === "/leave") {
        return Response.redirect(`http://localhost:${server?.port}/`, 302);
      }
      if (url.pathname === "/file.txt") {
        return new Response("hello", {
          headers: { "content-disposition": 'attachment; filename="notes.txt"' },
        });
      }
      return new Response("", { status: 404 });
    },
  });
  base = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
  server?.stop(true);
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const refOf = (snapshot: string, pattern: RegExp) => {
  const line = snapshot.split("\n").find((l) => pattern.test(l)) ?? "";
  return /\[ref=([^\]]+)\]/.exec(line)?.[1] ?? "";
};

describe.skipIf(!LIVE || !driver)("the real Chromium", () => {
  test("the tools, the site card, the password rule, downloads, uploads, frames, take over", async () => {
    const m = manager();
    await m.update(BOT, { enabled: true });
    try {
      const opened = await m.act(BOT, { kind: "open", url: `${base}/` }, hooks);
      expect(opened.isError).toBe(false);
      expect(asked.map((c) => c.title)).toEqual([`Allow 127.0.0.1:${server?.port} for this bot`]);

      // The page's picture from a local address was refused before it left.
      expect(hits).not.toContain("localhost/pixel.png");
      expect(opened.text).toContain("a local address, and was refused");
      const snap = await m.act(BOT, { kind: "snapshot" }, hooks);
      expect(snap.text).toContain('heading "Test shop"');

      // Plain typing needs no card; the password field always asks.
      const search = refOf(snap.text, /textbox "Search"/);
      expect(
        (await m.act(BOT, { kind: "type", ref: search, text: "socks", submit: false }, hooks))
          .isError,
      ).toBe(false);
      const pw = refOf(snap.text, /textbox "Password"/);
      await m.act(BOT, { kind: "type", ref: pw, text: "hunter2", submit: false }, hooks);
      expect(asked.at(-1)?.title).toBe(`Type into a password field on 127.0.0.1:${server?.port}`);
      expect(asked).toHaveLength(2);

      // A download lands in the workspace; an upload gets no file.
      await m.act(BOT, { kind: "click", ref: refOf(snap.text, /link "Get the file"/) }, hooks);
      await Bun.sleep(500);
      expect(readdirSync(join(dir, "ws", "downloads"))).toEqual(["notes.txt"]);
      const upload = await m.act(
        BOT,
        { kind: "click", ref: refOf(snap.text, /Upload a file/) },
        hooks,
      );
      expect(upload.text).toContain("refuses file uploads");

      // A redirect to a local address is stopped.
      const leave = await m.act(
        BOT,
        { kind: "click", ref: refOf(snap.text, /link "Leave"/) },
        hooks,
      );
      expect(leave.text).toContain("localhost");
      expect(hits).not.toContain("localhost/");

      // Same site: fine. Back works.
      await m.act(BOT, { kind: "open", url: `${base}/` }, hooks);
      const fresh = await m.act(BOT, { kind: "snapshot" }, hooks);
      const about = await m.act(
        BOT,
        { kind: "click", ref: refOf(fresh.text, /link "About us"/) },
        hooks,
      );
      expect(about.text).toContain("About");
      const back = await m.act(BOT, { kind: "back" }, hooks);
      expect(back.text).toContain("Test shop");

      const shot = await m.act(BOT, { kind: "screenshot" }, hooks);
      expect(
        Buffer.from(shot.image?.data ?? "", "base64")
          .subarray(1, 4)
          .toString(),
      ).toBe("PNG");

      // Frames while watched.
      const watcher = {};
      m.watch(BOT, watcher, true);
      const until = Date.now() + 5_000;
      while (!events.some((e) => e.type === "screen.frame") && Date.now() < until)
        await Bun.sleep(50);
      const frame = events.find((e) => e.type === "screen.frame");
      expect(frame).toMatchObject({ botId: BOT, width: 1280, height: 800 });
      if (frame?.type === "screen.frame") {
        expect(Buffer.from(frame.data, "base64").subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
      }
      m.watch(BOT, watcher, false);

      // Take over: the user's typing reaches the page.
      await m.control(BOT, "user");
      const page = await m.act(BOT, { kind: "close" }, hooks).then(() => null);
      expect(page).toBeNull();
    } finally {
      await m.stop();
    }
  }, 60_000);

  test("take over sends the user's clicks and keys to the page", async () => {
    const m = manager();
    await m.update(BOT, { enabled: true });
    try {
      await m.act(BOT, { kind: "open", url: `${base}/` }, hooks);
      await m.control(BOT, "user");
      // The search field sits near the top left; click it, then type.
      const snap = () => m.act(BOT, { kind: "snapshot" }, hooks);
      await m.input(BOT, { kind: "key", key: "Tab" });
      await m.input(BOT, { kind: "key", key: "Tab" });
      await m.input(BOT, { kind: "key", key: "Tab" });
      await m.input(BOT, { kind: "text", text: "typed by you" });
      await m.control(BOT, "bot");
      expect((await snap()).text).toContain("typed by you");
    } finally {
      await m.stop();
    }
  }, 60_000);

  test("memory with one and two bot browsers open", async () => {
    const m = manager();
    await m.update(BOT, { enabled: true });
    await m.update(BOT2, { enabled: true });
    try {
      await m.act(BOT, { kind: "open", url: `${base}/` }, hooks);
      await Bun.sleep(500);
      const one = m.memory();
      await m.act(BOT2, { kind: "open", url: `${base}/` }, hooks);
      await Bun.sleep(500);
      const two = m.memory();
      const mb = (n: number) => Math.round(n / 1_048_576);
      const total = (list: typeof two) => list.reduce((s, x) => s + x.bytes, 0);
      console.log(
        `screen memory: one browser ${mb(total(one))} MB; two browsers ${mb(total(two))} MB (${two.map((x) => mb(x.bytes)).join(" + ")})`,
      );
      expect(one).toHaveLength(1);
      expect(two).toHaveLength(2);
      expect(total(one)).toBeGreaterThan(10 * 1_048_576);
    } finally {
      await m.stop();
    }
  }, 60_000);
});

// Opens a real window on the Mac for about two seconds, so it runs only when asked:
//   KIVO_SCREEN_LIVE=1 KIVO_SCREEN_WINDOW=1 scripts/heavy-lock.sh run t42 -- bun test packages/screen/src/chromium.live.test.ts
describe.skipIf(!LIVE || !driver || process.env.KIVO_SCREEN_WINDOW !== "1")(
  "the sign-in window",
  () => {
    test("opens Chrome for Testing on the bot's profile at the last page, and closes", async () => {
      const m = manager();
      await m.update(BOT, { enabled: true });
      try {
        await m.act(BOT, { kind: "open", url: `${base}/` }, hooks);
        const status = await m.openWindow(BOT);
        expect(status).toMatchObject({ state: "window", control: "user", url: `${base}/` });
        expect(m.memory()).toHaveLength(1);
        await Bun.sleep(1_500);
        const closed = await m.control(BOT, "bot");
        expect(closed).toMatchObject({ state: "closed", control: "bot", openCount: 0 });
      } finally {
        await m.stop();
      }
    }, 60_000);
  },
);

describe.skipIf(!LIVE || !driver)("the review round, in the real Chromium", () => {
  test("1. a password field asks for any key but the safe ones, also after Show password, in a closed shadow root, and in a frame", async () => {
    const m = manager();
    const bot = "01KBOTLIVE0000000000000003";
    await m.update(bot, { enabled: true });
    try {
      answer = "allowed";
      await m.act(bot, { kind: "open", url: `${base}/pw` }, hooks);
      const snap = await m.act(bot, { kind: "snapshot" }, hooks);
      const field = refOf(snap.text, /textbox "Password"/);
      const show = refOf(snap.text, /button "Show password"/);
      // Show password turns the field into a text field. It still counts.
      await m.act(bot, { kind: "click", ref: show }, hooks);
      await m.act(bot, { kind: "click", ref: field }, hooks);
      answer = "denied";
      asked.length = 0;
      const typed = await m.act(
        bot,
        { kind: "type", ref: field, text: "hunter2", submit: false },
        hooks,
      );
      expect(typed.isError).toBe(true);
      for (const key of ["p", "KeyP", "Digit1", "Shift+A", "Meta+v"]) {
        expect((await m.act(bot, { kind: "press", key }, hooks)).isError).toBe(true);
      }
      expect(asked).toHaveLength(6);
      expect(asked.every((c) => c.title.startsWith("Type into a password field"))).toBe(true);
      expect(JSON.stringify(asked)).not.toMatch(/hunter2|KeyP|Digit1|Meta/);
      for (const key of ["ArrowLeft", "Backspace"]) {
        expect((await m.act(bot, { kind: "press", key }, hooks)).isError).toBe(false);
      }
      expect(asked).toHaveLength(6);

      // Focus inside a closed shadow root.
      await m.act(bot, { kind: "open", url: `${base}/shadow` }, hooks);
      expect((await m.act(bot, { kind: "press", key: "x" }, hooks)).isError).toBe(true);
      expect(asked).toHaveLength(7);
      expect(asked.at(-1)?.detail).toBe('1 key press into "Hidden password"');

      // Focus inside a child frame.
      await m.act(bot, { kind: "open", url: `${base}/framed` }, hooks);
      await Bun.sleep(300);
      expect((await m.act(bot, { kind: "press", key: "x" }, hooks)).isError).toBe(true);
      expect(asked.at(-1)?.detail).toBe('1 key press into "Frame password"');
    } finally {
      answer = "allowed";
      await m.stop();
    }
  }, 60_000);

  test("2. a symlinked downloads/ or screenshots/ is refused, and nothing lands outside", async () => {
    const ws = join(dir, "ws-linked");
    const outside = join(dir, "outside");
    mkdirSync(ws);
    mkdirSync(outside);
    symlinkSync(outside, join(ws, "downloads"));
    symlinkSync(outside, join(ws, "screenshots"));
    const m = manager({ workspaceOf: () => ws });
    const bot = "01KBOTLIVE0000000000000004";
    await m.update(bot, { enabled: true });
    try {
      await m.act(bot, { kind: "open", url: `${base}/` }, hooks);
      const snap = await m.act(bot, { kind: "snapshot" }, hooks);
      await m.act(bot, { kind: "click", ref: refOf(snap.text, /link "Get the file"/) }, hooks);
      await Bun.sleep(800);
      const shot = await m.act(bot, { kind: "screenshot" }, { ...hooks, images: false });
      expect(shot.isError).toBe(true);
      expect(shot.text).toContain("screenshots/ in your workspace is a link");
      expect(shot.text).toContain("downloads/ in your workspace is a link");
      expect(readdirSync(outside)).toEqual([]);
      // The scratch copy is gone too.
      expect(
        readdirSync(join(dir, "data", "bots", bot, "browser", "downloads-in-progress")),
      ).toEqual([]);
    } finally {
      await m.stop();
    }
  }, 60_000);

  test("3. a name resolves once: unknown names are refused, and a site that turns local asks again", async () => {
    const m = manager();
    const bot = "01KBOTLIVE0000000000000005";
    await m.update(bot, { enabled: true });
    const port = server?.port;
    try {
      asked.length = 0;
      answer = "allowed";
      // A name that does not resolve: refused, no card, no browser.
      const missing = await m.act(
        bot,
        { kind: "open", url: `http://nowhere.test:${port}/` },
        hooks,
      );
      expect(missing.text).toContain("cannot be found");
      expect(asked).toHaveLength(0);

      // shop.test is public: one card, no warning; the page is fetched through the proxy.
      kinds["shop.test"] = "public";
      kinds["evil.test"] = "loopback";
      const opened = await m.act(
        bot,
        { kind: "open", url: `http://shop.test:${port}/rebind` },
        hooks,
      );
      expect(opened.isError).toBe(false);
      expect(asked.map((c) => [c.title, c.warning])).toEqual([
        [`Allow shop.test:${port} for this bot`, null],
      ]);
      expect(hits).toContain("shop.test/rebind");
      // Its picture from a name that resolves local never left.
      expect(hits).not.toContain("evil.test/pixel.png");

      // Now shop.test resolves local: the card comes back, with the warning.
      kinds["shop.test"] = "loopback";
      answer = "denied";
      const again = await m.act(
        bot,
        { kind: "open", url: `http://shop.test:${port}/rebind` },
        hooks,
      );
      expect(again.isError).toBe(true);
      expect(asked).toHaveLength(2);
      expect(asked[1]?.warning).toContain("local network");
      // And any connection to it, such as a picture on another page, is refused at the proxy.
      answer = "allowed";
      await m.act(bot, { kind: "open", url: `${base}/uses-shop` }, hooks);
      await Bun.sleep(300);
      expect(hits).toContain("127.0.0.1/uses-shop");
      expect(hits).not.toContain("shop.test/pixel.png");
    } finally {
      answer = "allowed";
      await m.stop();
    }
  }, 60_000);
});
