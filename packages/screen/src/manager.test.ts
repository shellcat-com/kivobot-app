import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LiveEvent } from "@kivobot/contracts";
import { silentLogger } from "@kivobot/core/ports";
import type { AddressKind, CardAnswer, ScreenCard, ScreenHooks } from "@kivobot/core/screen";
import type { Download } from "./driver";
import { ScreenManager, type ScreenManagerOptions, safeName } from "./manager";
import { sweepOrphans } from "./memory";
import { FakeDriver } from "./testing";

const BOT = "01KBOT0000000000000000000A";
const BOT2 = "01KBOT0000000000000000000B";
const BOT3 = "01KBOT0000000000000000000C";

const HOSTS: Record<string, AddressKind> = {
  "example.com": "public",
  "other.com": "public",
  "192.168.1.1": "private",
  "127.0.0.1": "loopback",
  "169.254.169.254": "forbidden",
};

let dir: string;
let events: LiveEvent[];
let settingsOn: boolean;

let hosts: Record<string, AddressKind>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kivo-screen-"));
  mkdirSync(join(dir, "ws"));
  events = [];
  settingsOn = true;
  hosts = { ...HOSTS };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function setup(over: Partial<ScreenManagerOptions> = {}, driver = new FakeDriver(pages())) {
  const manager = new ScreenManager({
    dataDir: join(dir, "data"),
    driver,
    settingsOn: () => settingsOn,
    workspaceOf: () => join(dir, "ws"),
    resolve: async (host) => {
      if (host === "nowhere.test") throw new Error("not found");
      return { kind: hosts[host] ?? "public", addresses: [`10.9.8.${Object.keys(hosts).length}`] };
    },
    emit: (e) => events.push(e),
    log: silentLogger,
    ...over,
  });
  return { manager, driver };
}

function pages() {
  return {
    "https://example.com/": {
      title: "Example",
      fields: {
        e1: { password: false, label: "Search" },
        e2: { password: true, label: "Password" },
      },
      links: { e3: "https://other.com/", e4: "https://example.com/about" },
    },
    "https://example.com/about": { title: "About", fields: {} },
  };
}

/** Hooks that answer every card with `answer` and record what was asked. */
function hooks(answer: CardAnswer = "allowed", images = true) {
  const asked: ScreenCard[] = [];
  const late: Array<(allowed: boolean) => string | null> = [];
  const h: ScreenHooks & { asked: ScreenCard[]; late: typeof late } = {
    images,
    signal: new AbortController().signal,
    asked,
    late,
    async ask(card, onLate) {
      asked.push(card);
      late.push(onLate);
      return answer;
    },
    async waitForUser(back) {
      await back;
      return "back";
    },
  };
  return h;
}

/** A finished download in a scratch folder, as Chromium leaves one. */
function scratchDownload(name: string, body: string | Buffer): Download & { discarded: boolean } {
  const scratch = join(dir, "scratch");
  mkdirSync(scratch, { recursive: true });
  const path = join(scratch, `${Math.random()}`);
  writeFileSync(path, body);
  const d = {
    name,
    discarded: false,
    path: async () => path,
    discard: async () => {
      d.discarded = true;
      rmSync(path, { force: true });
    },
  };
  return d;
}

async function enabled(manager: ScreenManager, botId = BOT) {
  await manager.update(botId, { enabled: true });
}

describe("off by default", () => {
  test("the bot's switch starts off, and every tool says how to turn it on", async () => {
    const { manager } = setup();
    expect(manager.status(BOT)).toMatchObject({
      available: true,
      botEnabled: false,
      enabled: false,
    });
    const result = await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Screen tab");
  });

  test("Settings off wins over the bot's switch", async () => {
    const { manager } = setup();
    await enabled(manager);
    settingsOn = false;
    const result = await manager.act(BOT, { kind: "snapshot" }, hooks());
    expect(result.text).toContain("Settings");
  });

  test("with no Chromium the feature says so and stays off", async () => {
    const { manager } = setup({ driver: null });
    await enabled(manager);
    expect(manager.status(BOT)).toMatchObject({ available: false, enabled: false });
    expect(manager.refusal(BOT)).toContain("No browser is available");
  });
});

describe("sites", () => {
  test("a new site raises a card naming it; once allowed it is remembered", async () => {
    const { manager, driver } = setup();
    await enabled(manager);
    const h = hooks("allowed");
    const first = await manager.act(BOT, { kind: "open", url: "https://example.com/" }, h);
    expect(first.isError).toBe(false);
    expect(h.asked.map((c) => c.title)).toEqual(["Allow example.com for this bot"]);
    expect(h.asked[0]?.warning).toBeNull();
    expect(manager.status(BOT).sites).toEqual(["example.com"]);
    expect(driver.open()[0]?.url()).toBe("https://example.com/");

    const again = await manager.act(BOT, { kind: "open", url: "https://www.example.com/about" }, h);
    expect(again.isError).toBe(false);
    expect(h.asked).toHaveLength(1);
    await manager.stop();
  });

  test("a denied site is not opened", async () => {
    const { manager, driver } = setup();
    await enabled(manager);
    const result = await manager.act(
      BOT,
      { kind: "open", url: "https://other.com/" },
      hooks("denied"),
    );
    expect(result).toMatchObject({ isError: true });
    expect(result.text).toContain("did not allow other.com");
    expect(driver.launched).toHaveLength(0);
    expect(manager.status(BOT).sites).toEqual([]);
  });

  test("a local address asks with a warning; a metadata address is refused", async () => {
    const { manager } = setup();
    await enabled(manager);
    const h = hooks("denied");
    await manager.act(BOT, { kind: "open", url: "http://192.168.1.1/" }, h);
    expect(h.asked[0]?.title).toBe("Allow 192.168.1.1 for this bot");
    expect(h.asked[0]?.warning).toContain("local network");
    const meta = await manager.act(BOT, { kind: "open", url: "http://169.254.169.254/" }, h);
    expect(meta.isError).toBe(true);
    expect(meta.text).toContain("never opens");
    expect(h.asked).toHaveLength(1);
  });

  test("a late answer remembers the site and tells the bot", async () => {
    const { manager } = setup();
    await enabled(manager);
    const h = hooks("later");
    const result = await manager.act(BOT, { kind: "open", url: "https://example.com/" }, h);
    expect(result.text).toContain("has not answered");
    expect(h.late[0]?.(true)).toContain("Call browser_open");
    expect(manager.status(BOT).sites).toEqual(["example.com"]);
  });

  test("a click that leaves for an unknown site is stopped and explained", async () => {
    const { manager } = setup();
    await enabled(manager);
    const h = hooks("allowed");
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, h);
    const result = await manager.act(BOT, { kind: "click", ref: "e3" }, h);
    expect(result.text).toContain("which you have not used before");
    expect(result.text).toContain("other.com");
    expect(result.text).toContain("browser_open");
    const within = await manager.act(BOT, { kind: "click", ref: "e4" }, h);
    expect(within.isError).toBe(false);
    expect(within.text).toContain("About");
    await manager.stop();
  });

  test("forgetting a site asks again next time", async () => {
    const { manager } = setup();
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    await manager.update(BOT, { forgetSite: "example.com" });
    const h = hooks("denied");
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, h);
    expect(h.asked).toHaveLength(1);
    await manager.stop();
  });
});

describe("the password rule", () => {
  test("typing into a password field always asks, and never shows the text", async () => {
    const { manager, driver } = setup();
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    const h = hooks("allowed");
    const typed = await manager.act(
      BOT,
      { kind: "type", ref: "e2", text: "hunter2", submit: false },
      h,
    );
    expect(typed.isError).toBe(false);
    await manager.act(BOT, { kind: "type", ref: "e2", text: "hunter2", submit: true }, h);
    expect(h.asked.map((c) => c.title)).toEqual([
      "Type into a password field on example.com",
      "Type into a password field on example.com",
    ]);
    expect(JSON.stringify(h.asked)).not.toContain("hunter2");
    expect(typed.text).not.toContain("hunter2");
    expect(driver.open()[0]?.typed).toHaveLength(2);
    await manager.stop();
  });

  test("a denied password card types nothing; a plain field needs no card", async () => {
    const { manager, driver } = setup();
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    const h = hooks("denied");
    const denied = await manager.act(BOT, { kind: "type", ref: "e2", text: "x", submit: false }, h);
    expect(denied.isError).toBe(true);
    const plain = await manager.act(
      BOT,
      { kind: "type", ref: "e1", text: "cats", submit: true },
      h,
    );
    expect(plain.isError).toBe(false);
    expect(h.asked).toHaveLength(1);
    expect(driver.open()[0]?.typed).toEqual([{ ref: "e1", text: "cats" }]);
    expect(driver.open()[0]?.pressed).toEqual(["Enter"]);
    await manager.stop();
  });

  test("a key pressed into a focused password field asks too", async () => {
    const { manager, driver } = setup();
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    const page = driver.open()[0];
    if (page) page.focused = "e2";
    const h = hooks("denied");
    for (const key of ["a", "KeyP", "Digit1", "Shift+A", "Meta+v", "Control+V", "Space"]) {
      await manager.act(BOT, { kind: "press", key }, h);
    }
    for (const key of ["Tab", "Enter", "Escape", "ArrowLeft", "Backspace"]) {
      await manager.act(BOT, { kind: "press", key }, h);
    }
    expect(h.asked).toHaveLength(7);
    expect(h.asked[0]?.detail).toBe('1 key press into "Password"');
    expect(JSON.stringify(h.asked)).not.toMatch(/KeyP|Digit1|Meta/);
    expect(page?.pressed).toEqual(["Tab", "Enter", "Escape", "ArrowLeft", "Backspace"]);
    // Focus on a plain field: any key goes.
    if (page) page.focused = "e1";
    await manager.act(BOT, { kind: "press", key: "KeyP" }, h);
    expect(h.asked).toHaveLength(7);
    await manager.stop();
  });

  test("a late allow covers one action: that field, that length", async () => {
    const { manager, driver } = setup();
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    const later = hooks("later");
    await manager.act(BOT, { kind: "type", ref: "e2", text: "pw", submit: false }, later);
    expect(later.late[0]?.(true)).toContain("same field");
    const h = hooks("denied");
    // Another length is not covered, and the grant is used up by trying.
    const longer = await manager.act(
      BOT,
      { kind: "type", ref: "e2", text: "pw2", submit: false },
      h,
    );
    expect(longer.isError).toBe(true);
    expect(h.asked).toHaveLength(1);
    later.late[0]?.(true);
    h.asked.length = 0;
    const result = await manager.act(
      BOT,
      { kind: "type", ref: "e2", text: "pw", submit: false },
      h,
    );
    expect(result.isError).toBe(false);
    expect(h.asked).toHaveLength(0);
    await manager.act(BOT, { kind: "type", ref: "e2", text: "pw", submit: false }, h);
    expect(h.asked).toHaveLength(1);
    expect(driver.open()[0]?.typed).toHaveLength(1);
    await manager.stop();
  });
});

describe("open browsers", () => {
  test("a browser closes after the idle time", async () => {
    const { manager, driver } = setup({ idleMs: 40 });
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    expect(manager.status(BOT)).toMatchObject({ state: "open", openCount: 1 });
    await Bun.sleep(90);
    expect(manager.status(BOT)).toMatchObject({ state: "closed", openCount: 0 });
    expect(driver.open()).toHaveLength(0);
    const snapshot = await manager.act(BOT, { kind: "snapshot" }, hooks());
    expect(snapshot.text).toContain("not open");
  });

  test("at most two are open: a third closes the one used longest ago", async () => {
    const { manager, driver } = setup();
    for (const bot of [BOT, BOT2, BOT3]) await enabled(manager, bot);
    const h = hooks();
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, h);
    await Bun.sleep(2);
    await manager.act(BOT2, { kind: "open", url: "https://example.com/" }, h);
    await Bun.sleep(2);
    await manager.act(BOT3, { kind: "open", url: "https://example.com/" }, h);
    expect(driver.open()).toHaveLength(2);
    expect(manager.status(BOT).state).toBe("closed");
    expect(manager.status(BOT3)).toMatchObject({ state: "open", openCount: 2, maxOpen: 2 });
    await manager.stop();
  });

  test("a browser the user has taken over is never closed for room", async () => {
    const { manager } = setup();
    for (const bot of [BOT, BOT2, BOT3]) await enabled(manager, bot);
    await manager.control(BOT, "user");
    await manager.control(BOT2, "user");
    const result = await manager.act(BOT3, { kind: "open", url: "https://example.com/" }, hooks());
    expect(result.isError).toBe(true);
    expect(result.text).toContain("the most this Mac allows");
    await manager.stop();
  });

  test("turning the bot's switch off closes its browser", async () => {
    const { manager, driver } = setup();
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    await manager.update(BOT, { enabled: false });
    expect(driver.open()).toHaveLength(0);
    expect(manager.status(BOT).state).toBe("closed");
  });

  test("the state file keeps the switch and the sites", async () => {
    const { manager } = setup();
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    await manager.stop();
    const file = join(dir, "data", "bots", BOT, "browser", "state.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      enabled: true,
      sites: [{ site: "example.com", local: false }],
    });
    const { manager: again } = setup();
    expect(again.status(BOT)).toMatchObject({ botEnabled: true, sites: ["example.com"] });
    await again.removeBot(BOT);
    expect(existsSync(join(dir, "data", "bots", BOT, "browser"))).toBe(false);
  });
});

describe("take over", () => {
  test("the bot's tools wait until the user gives the browser back", async () => {
    const { manager, driver } = setup();
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    await manager.control(BOT, "user");
    expect(manager.status(BOT).control).toBe("user");
    await manager.input(BOT, { kind: "text", text: "hi" });
    expect(driver.open()[0]?.inputs).toEqual([{ kind: "text", text: "hi" }]);

    let done = false;
    const pending = manager.act(BOT, { kind: "snapshot" }, hooks()).then((r) => {
      done = true;
      return r;
    });
    await Bun.sleep(10);
    expect(done).toBe(false);
    await manager.control(BOT, "bot");
    const result = await pending;
    expect(result.isError).toBe(false);
    await expect(manager.input(BOT, { kind: "key", key: "Enter" })).rejects.toThrow("Take over");
    await manager.stop();
  });

  test("the user's inputs reach the page in the order they were sent", async () => {
    const { manager, driver } = setup();
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    await manager.control(BOT, "user");
    const handle = driver.open()[0];
    if (!handle) throw new Error("no browser");
    // A click takes longer than a key, as it does in the real browser.
    const landed: string[] = [];
    handle.input = async (input) => {
      await Bun.sleep(input.kind === "mouse" ? 20 : 0);
      landed.push(input.kind === "text" ? input.text : input.kind);
    };
    await Promise.all([
      manager.input(BOT, { kind: "mouse", action: "down", x: 0.5, y: 0.5 }),
      manager.input(BOT, { kind: "mouse", action: "up", x: 0.5, y: 0.5 }),
      manager.input(BOT, { kind: "text", text: "h" }),
      manager.input(BOT, { kind: "text", text: "i" }),
    ]);
    expect(landed).toEqual(["mouse", "mouse", "h", "i"]);
    await manager.stop();
  });

  test("a wait that runs past the hold tells the bot it will hear later", async () => {
    const { manager } = setup();
    await enabled(manager);
    await manager.control(BOT, "user");
    const h = hooks();
    h.waitForUser = async () => "later";
    const result = await manager.act(BOT, { kind: "snapshot" }, h);
    expect(result.text).toContain("taken over");
    await manager.stop();
  });

  test("the sign-in window holds the bot until the user closes it", async () => {
    const { manager, driver } = setup();
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    await manager.openWindow(BOT);
    expect(manager.status(BOT)).toMatchObject({ state: "window", control: "user", openCount: 1 });
    const window = driver.open()[0];
    expect(window?.options.headed).toBe(true);
    expect(window?.url()).toBe("https://example.com/");
    await window?.close();
    expect(manager.status(BOT)).toMatchObject({ state: "closed", control: "bot" });
  });
});

describe("frames, downloads, uploads, screenshots", () => {
  test("frames flow only while someone watches, about 5 a second", async () => {
    const { manager, driver } = setup({ framesPerSecond: 5 });
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    const frames = () => events.filter((e) => e.type === "screen.frame").length;
    expect(frames()).toBe(0);
    const watcher = {};
    manager.watch(BOT, watcher, true);
    await Bun.sleep(5);
    expect(frames()).toBe(1);
    const page = driver.open()[0];
    page?.casting?.({ data: "B", width: 1, height: 1 });
    page?.casting?.({ data: "C", width: 1, height: 1 });
    expect(frames()).toBe(1);
    await Bun.sleep(260);
    // The last frame that came too soon still arrives.
    const last = events.filter((e) => e.type === "screen.frame").at(-1);
    expect(frames()).toBe(2);
    expect(last).toMatchObject({ data: "C" });
    manager.watch(BOT, watcher, false);
    await Bun.sleep(5);
    expect(page?.casting).toBeNull();
    await manager.stop();
  });

  test("downloads go to the workspace; uploads are refused and reported", async () => {
    const { manager, driver } = setup();
    await enabled(manager);
    const h = hooks();
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, h);
    const page = driver.open()[0];
    page?.options.onDownload(scratchDownload("../report.pdf", "pdf"));
    page?.options.onUploadRefused();
    await Bun.sleep(10);
    const result = await manager.act(BOT, { kind: "snapshot" }, h);
    expect(readdirSync(join(dir, "ws", "downloads"))).toEqual(["report.pdf"]);
    expect(result.text).toContain("Downloaded report.pdf");
    expect(result.text).toContain("refuses file uploads");
    await manager.stop();
  });

  test("a screenshot is an image, or a file for an engine without images", async () => {
    const { manager } = setup();
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    const image = await manager.act(BOT, { kind: "screenshot" }, hooks("allowed", true));
    expect(image.image?.mimeType).toBe("image/png");
    const file = await manager.act(BOT, { kind: "screenshot" }, hooks("allowed", false));
    expect(file.image).toBeUndefined();
    expect(file.text).toContain("screenshots/");
    expect(readdirSync(join(dir, "ws", "screenshots"))).toHaveLength(1);
    await manager.stop();
  });

  test("safeName keeps a download inside its folder", () => {
    expect(safeName("../../etc/passwd")).toBe("passwd");
    expect(safeName("..")).toBe("download");
    expect(safeName("a:b.txt")).toBe("a_b.txt");
  });
});

// ---- the review round ----

/** The manager's proxy check, which is private: what the proxy would connect to, or null. */
function connect(manager: ScreenManager, botId: string, host: string, port: number) {
  const m = manager as unknown as {
    entry(id: string): unknown;
    allowConnection(entry: unknown, host: string, port: number): Promise<string[] | null>;
  };
  return m.allowConnection(m.entry(botId), host, port);
}

describe("resolving once (rebinding)", () => {
  test("the proxy connects to the address the check resolved, not the name again", async () => {
    const { manager } = setup();
    await enabled(manager);
    expect(await connect(manager, BOT, "example.com", 443)).toEqual([
      expect.stringMatching(/^10\.9\.8\./),
    ]);
  });

  test("a name that does not resolve is refused, never treated as public", async () => {
    const { manager, driver } = setup();
    await enabled(manager);
    const h = hooks();
    const result = await manager.act(BOT, { kind: "open", url: "https://nowhere.test/" }, h);
    expect(result).toMatchObject({ isError: true });
    expect(result.text).toContain("cannot be found");
    expect(h.asked).toHaveLength(0);
    expect(driver.launched).toHaveLength(0);
    expect(await connect(manager, BOT, "nowhere.test", 443)).toBeNull();
  });

  test("a site allowed while public asks again, with the warning, once it resolves local", async () => {
    const { manager } = setup();
    await enabled(manager);
    hosts["shop.test"] = "public";
    await manager.act(BOT, { kind: "open", url: "https://shop.test/" }, hooks());
    expect(await connect(manager, BOT, "shop.test", 443)).not.toBeNull();
    hosts["shop.test"] = "loopback";
    // The proxy refuses it at once, even for the page already open.
    expect(await connect(manager, BOT, "shop.test", 443)).toBeNull();
    const h = hooks("allowed");
    await manager.act(BOT, { kind: "open", url: "https://shop.test/" }, h);
    expect(h.asked[0]).toMatchObject({ title: "Allow shop.test for this bot" });
    expect(h.asked[0]?.warning).toContain("local network");
    expect(await connect(manager, BOT, "shop.test", 443)).not.toBeNull();
    const file = join(dir, "data", "bots", BOT, "browser", "state.json");
    expect(JSON.parse(readFileSync(file, "utf8")).sites).toEqual([
      { site: "shop.test", local: true },
    ]);
    await manager.stop();
  });

  test("sites from an older state file count as allowed while public only", async () => {
    const folder = join(dir, "data", "bots", BOT, "browser");
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, "state.json"),
      JSON.stringify({ enabled: true, sites: ["192.168.1.1"] }),
    );
    const { manager } = setup();
    expect(manager.status(BOT).sites).toEqual(["192.168.1.1"]);
    expect(await connect(manager, BOT, "192.168.1.1", 80)).toBeNull();
  });

  test("an IPv6 local site matches however the address is written", async () => {
    const { manager } = setup();
    await enabled(manager);
    hosts["::1"] = "loopback";
    hosts["0:0:0:0:0:0:0:1"] = "loopback";
    expect(await connect(manager, BOT, "0:0:0:0:0:0:0:1", 8080)).toBeNull();
    const h = hooks("allowed");
    hosts["[::1]"] = "loopback";
    await manager.act(BOT, { kind: "open", url: "http://[::1]:8080/" }, h);
    expect(h.asked[0]?.title).toBe("Allow [::1]:8080 for this bot");
    expect(await connect(manager, BOT, "0:0:0:0:0:0:0:1", 8080)).not.toBeNull();
    expect(await connect(manager, BOT, "::1", 8080)).not.toBeNull();
    await manager.stop();
  });
});

describe("the user drives", () => {
  test("the local rule stays while the user drives; public pages are free", async () => {
    const { manager } = setup();
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    await manager.control(BOT, "user");
    const m = manager as unknown as {
      entry(id: string): unknown;
      allowRequest(e: unknown, r: { url: string; navigation: boolean }): Promise<boolean>;
    };
    const entry = m.entry(BOT);
    expect(await m.allowRequest(entry, { url: "https://other.com/", navigation: true })).toBe(true);
    expect(await m.allowRequest(entry, { url: "http://192.168.1.1/", navigation: false })).toBe(
      false,
    );
    expect(await m.allowRequest(entry, { url: "http://192.168.1.1/", navigation: true })).toBe(
      false,
    );
    expect(await connect(manager, BOT, "192.168.1.1", 80)).toBeNull();
    await manager.stop();
  });

  test("Give back leaves a site the bot has not used", async () => {
    const { manager, driver } = setup();
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    await manager.control(BOT, "user");
    const page = driver.open()[0];
    await page?.goto("https://other.com/");
    expect(page?.url()).toBe("https://other.com/");
    await manager.control(BOT, "bot");
    await Bun.sleep(5);
    expect(page?.url()).toBe("about:blank");
    const result = await manager.act(BOT, { kind: "snapshot" }, hooks());
    expect(result.text).toContain("which you have not used before");
    await manager.stop();
  });
});

describe("the limit of two", () => {
  test("three bots opening at once never pass two open", async () => {
    const { manager, driver } = setup();
    for (const bot of [BOT, BOT2, BOT3]) await enabled(manager, bot);
    let most = 0;
    const launch = driver.launch.bind(driver);
    driver.launch = async (options) => {
      const handle = await launch(options);
      await Bun.sleep(5);
      most = Math.max(most, driver.open().length);
      return handle;
    };
    await Promise.all(
      [BOT, BOT2, BOT3].map((bot) =>
        manager.act(bot, { kind: "open", url: "https://example.com/" }, hooks()),
      ),
    );
    expect(most).toBeLessThanOrEqual(2);
    expect(driver.open()).toHaveLength(2);
    await manager.stop();
  });

  test("the sign-in window counts towards the limit", async () => {
    const { manager, driver } = setup();
    for (const bot of [BOT, BOT2, BOT3]) await enabled(manager, bot);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    await Bun.sleep(2);
    await manager.act(BOT2, { kind: "open", url: "https://example.com/" }, hooks());
    await manager.openWindow(BOT3);
    expect(driver.open()).toHaveLength(2);
    expect(manager.status(BOT).state).toBe("closed");
    expect(manager.status(BOT3)).toMatchObject({ state: "window", openCount: 2 });
    await manager.stop();
  });
});

describe("files in the workspace", () => {
  test("a symlinked downloads/ or screenshots/ is refused, and nothing lands outside", async () => {
    const outside = join(dir, "outside");
    mkdirSync(outside);
    symlinkSync(outside, join(dir, "ws", "downloads"));
    symlinkSync(outside, join(dir, "ws", "screenshots"));
    const { manager, driver } = setup();
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    const download = scratchDownload("notes.txt", "x");
    driver.open()[0]?.options.onDownload(download);
    await Bun.sleep(10);
    const shot = await manager.act(BOT, { kind: "screenshot" }, hooks("allowed", false));
    expect(shot.isError).toBe(true);
    expect(shot.text).toContain("screenshots/ in your workspace is a link");
    expect(shot.text).toContain("downloads/ in your workspace is a link");
    expect(readdirSync(outside)).toEqual([]);
    expect(download.discarded).toBe(true);
    await manager.stop();
  });

  test("a file never replaces another or writes through a link", async () => {
    mkdirSync(join(dir, "ws", "downloads"));
    const target = join(dir, "target.txt");
    writeFileSync(target, "keep");
    symlinkSync(target, join(dir, "ws", "downloads", "notes.txt"));
    const { manager, driver } = setup();
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    driver.open()[0]?.options.onDownload(scratchDownload("notes.txt", "new"));
    await Bun.sleep(10);
    expect(readFileSync(target, "utf8")).toBe("keep");
    expect(readFileSync(join(dir, "ws", "downloads", "notes (2).txt"), "utf8")).toBe("new");
    await manager.stop();
  });

  test("a download over the size cap is dropped", async () => {
    const { manager, driver } = setup({ maxFileBytes: 10 });
    await enabled(manager);
    await manager.act(BOT, { kind: "open", url: "https://example.com/" }, hooks());
    const big = scratchDownload("big.bin", Buffer.alloc(11));
    driver.open()[0]?.options.onDownload(big);
    await Bun.sleep(10);
    const result = await manager.act(BOT, { kind: "snapshot" }, hooks());
    expect(result.text).toContain("larger than");
    expect(existsSync(join(dir, "ws", "downloads", "big.bin"))).toBe(false);
    expect(big.discarded).toBe(true);
    await manager.stop();
  });
});

describe("orphans", () => {
  test("a browser left under <data>/bots/ is stopped by pid; others are not", async () => {
    const bots = join(dir, "data", "bots");
    mkdirSync(bots, { recursive: true });
    const keep = "setInterval(() => {}, 1000)";
    const mine = Bun.spawn(["bun", "-e", keep, `--user-data-dir=${join(bots, "x", "browser")}`]);
    const other = Bun.spawn(["bun", "-e", keep, `--user-data-dir=${join(dir, "elsewhere")}`]);
    try {
      await Bun.sleep(300);
      expect(sweepOrphans(bots)).toBe(1);
      await mine.exited;
      expect(mine.signalCode).toBe("SIGTERM");
      expect(other.exitCode).toBeNull();
      expect(other.signalCode).toBeNull();
    } finally {
      mine.kill();
      other.kill();
      await other.exited;
    }
  });
});
