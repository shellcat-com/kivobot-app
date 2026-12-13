import type { ScreenInput } from "@kivobot/contracts";
import type { BrowserContext, CDPSession, Page } from "playwright-core";
import type { ChromiumPaths } from "./chromium";
import type { BrowserDriver, BrowserHandle, FieldInfo, Frame, LaunchOptions } from "./driver";
import { PASSWORD_GUARD } from "./password-guard";
import { loadChromium } from "./playwright-load";

// The cached Chromium, driven through playwright-core (M2, T42). One persistent context per
// bot. Every request goes through one route, so the manager sees each address before it is
// fetched; service workers are blocked so none slips past it. The page that opened last is
// the one the bot and the Screen tab see.

const LAUNCH_TIMEOUT_MS = 30_000;
const ACTION_TIMEOUT_MS = 10_000;
const NAVIGATION_TIMEOUT_MS = 30_000;
const SETTLE_MS = 5_000;
const JPEG_QUALITY = 60;

/** The Playwright driver, or null when the headless Chromium is not on this Mac. */
export function playwrightDriver(paths: ChromiumPaths): BrowserDriver | null {
  const headless = paths.headless;
  if (!headless) return null;
  return {
    canOpenWindow: () => paths.headed !== null,
    async launch(options) {
      const executablePath = options.headed ? paths.headed : headless;
      if (!executablePath) throw new Error("Chrome for Testing is not on this Mac.");
      const chromium = await loadChromium();
      const context = await chromium.launchPersistentContext(options.profileDir, {
        executablePath,
        headless: !options.headed,
        viewport: options.headed ? null : options.viewport,
        acceptDownloads: true,
        downloadsPath: options.downloadsDir,
        serviceWorkers: "block",
        // Every connection, loopback too, goes through the manager's proxy.
        proxy: { server: options.proxyServer },
        timeout: LAUNCH_TIMEOUT_MS,
        // The daemon stops the browser itself.
        handleSIGINT: false,
        handleSIGTERM: false,
        handleSIGHUP: false,
        args: [
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-sync",
          // Loopback goes through the proxy too. Playwright adds this as well; it is set here
          // so it does not depend on Playwright.
          "--proxy-bypass-list=<-loopback>",
          // WebRTC may not go around the proxy.
          "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
        ],
      });
      try {
        return await PlaywrightHandle.create(context, options);
      } catch (error) {
        await context.close().catch(() => {});
        throw error;
      }
    },
  };
}

class PlaywrightHandle implements BrowserHandle {
  private pages: Page[] = [];
  private cdp: CDPSession | null = null;
  private onFrame: ((frame: Frame) => void) | null = null;
  private page!: Page;

  private constructor(
    private readonly context: BrowserContext,
    private readonly options: LaunchOptions,
  ) {}

  static async create(context: BrowserContext, options: LaunchOptions): Promise<PlaywrightHandle> {
    const handle = new PlaywrightHandle(context, options);
    context.setDefaultTimeout(ACTION_TIMEOUT_MS);
    context.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
    // Before any page script, in every frame: see password-guard.ts.
    await context.addInitScript({ content: PASSWORD_GUARD });
    await context.route("**/*", async (route) => {
      const request = route.request();
      let navigation = false;
      try {
        navigation = request.isNavigationRequest() && request.frame().parentFrame() === null;
      } catch {
        // A request without a frame, such as a worker's.
      }
      let ok = false;
      try {
        ok = await options.allowRequest({ url: request.url(), navigation });
      } catch {
        ok = false;
      }
      if (ok) await route.continue().catch(() => {});
      else await route.abort("blockedbyclient").catch(() => {});
    });
    context.on("page", (page) => handle.adopt(page));
    context.on("close", () => options.onClosed());
    for (const page of context.pages()) handle.adopt(page);
    if (handle.pages.length === 0) handle.adopt(await context.newPage());
    return handle;
  }

  private adopt(page: Page): void {
    if (this.pages.includes(page)) return;
    this.pages.push(page);
    page.on("download", (download) => {
      this.options.onDownload({
        name: download.suggestedFilename(),
        path: () => download.path().catch(() => null),
        discard: () => download.delete().catch(() => {}),
      });
    });
    page.on("filechooser", (chooser) => {
      // No file is ever handed to a page.
      void chooser.setFiles([]).catch(() => {});
      this.options.onUploadRefused();
    });
    page.on("framenavigated", (frame) => {
      if (page === this.page && frame === page.mainFrame()) this.options.onNavigated();
    });
    page.on("close", () => {
      this.pages = this.pages.filter((p) => p !== page);
      const last = this.pages.at(-1);
      if (page === this.page && last) void this.show(last);
    });
    void this.show(page);
  }

  /** Makes a page the one the bot and the Screen tab see. */
  private async show(page: Page): Promise<void> {
    this.page = page;
    this.options.onNavigated();
    if (this.onFrame) {
      const onFrame = this.onFrame;
      await this.stopScreencast();
      await this.startScreencast(onFrame);
    }
  }

  private locate(ref: string) {
    return this.page.locator(`aria-ref=${ref}`);
  }

  async goto(url: string): Promise<void> {
    await this.page.goto(url, { waitUntil: "domcontentloaded" });
  }

  url(): string {
    return this.page.url();
  }

  async title(): Promise<string> {
    return this.page.title().catch(() => "");
  }

  async snapshot(): Promise<string> {
    return this.page.ariaSnapshot({ mode: "ai" });
  }

  async field(ref: string): Promise<FieldInfo | null> {
    const locator = this.locate(ref);
    if ((await locator.count().catch(() => 0)) === 0) return null;
    return locator.evaluate((el) => {
      const guard = (window as unknown as { __kivoPw?: { info(e: Element): FieldInfo } }).__kivoPw;
      if (guard) return guard.info(el);
      // No guard on this page, such as one opened before it was added: judge it as it is now,
      // and never treat it as a plain field when it might hold a password.
      const input = el as HTMLInputElement;
      const auto = (el.getAttribute("autocomplete") ?? "").toLowerCase();
      return {
        password: el.tagName !== "INPUT" || input.type === "password" || auto.includes("password"),
        label: (el.getAttribute("aria-label") ?? "").trim(),
        token: "unguarded",
      };
    });
  }

  async focusedPassword(): Promise<FieldInfo | null> {
    for (const frame of this.page.frames()) {
      const found = await frame
        .evaluate(() => {
          const guard = (window as unknown as { __kivoPw?: { focused(): FieldInfo | null } })
            .__kivoPw;
          if (!guard) {
            const el = document.activeElement as HTMLInputElement | null;
            const password = el?.tagName === "INPUT" && el.type === "password";
            return password ? { password, label: "", token: "unguarded" } : null;
          }
          const info = guard.focused();
          return info?.password ? info : null;
        })
        .catch(() => null);
      if (found) return found;
    }
    return null;
  }

  async click(ref: string): Promise<void> {
    await this.locate(ref).click();
    await this.settle();
  }

  async fill(ref: string, text: string): Promise<void> {
    await this.locate(ref).fill(text);
  }

  async press(key: string): Promise<void> {
    await this.page.keyboard.press(key);
    await this.settle();
  }

  async back(): Promise<void> {
    await this.page.goBack({ waitUntil: "domcontentloaded" });
  }

  async screenshot(): Promise<Uint8Array> {
    return this.page.screenshot({ type: "png" });
  }

  async startScreencast(onFrame: (frame: Frame) => void): Promise<void> {
    this.onFrame = onFrame;
    const cdp = await this.context.newCDPSession(this.page);
    this.cdp = cdp;
    cdp.on("Page.screencastFrame", (event) => {
      void cdp.send("Page.screencastFrameAck", { sessionId: event.sessionId }).catch(() => {});
      if (this.cdp !== cdp) return;
      onFrame({
        data: event.data,
        width: Math.round(event.metadata.deviceWidth),
        height: Math.round(event.metadata.deviceHeight),
      });
    });
    const size = this.page.viewportSize() ?? this.options.viewport;
    await cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: JPEG_QUALITY,
      maxWidth: size.width,
      maxHeight: size.height,
    });
  }

  async stopScreencast(): Promise<void> {
    const cdp = this.cdp;
    this.cdp = null;
    this.onFrame = null;
    if (!cdp) return;
    await cdp.send("Page.stopScreencast").catch(() => {});
    await cdp.detach().catch(() => {});
  }

  async input(input: ScreenInput): Promise<void> {
    const size = this.page.viewportSize() ?? this.options.viewport;
    const { mouse, keyboard } = this.page;
    switch (input.kind) {
      case "mouse": {
        const x = input.x * size.width;
        const y = input.y * size.height;
        const button = input.button ?? "left";
        if (input.action === "move") await mouse.move(x, y);
        else if (input.action === "down") {
          await mouse.move(x, y);
          await mouse.down({ button });
        } else await mouse.up({ button });
        return;
      }
      case "wheel":
        await mouse.move(input.x * size.width, input.y * size.height);
        await mouse.wheel(input.dx, input.dy);
        return;
      case "key":
        await keyboard.press(input.key);
        return;
      case "text":
        await keyboard.type(input.text);
        return;
    }
  }

  async close(): Promise<void> {
    this.onFrame = null;
    this.cdp = null;
    await this.context.close().catch(() => {});
  }

  /** A click or a key may start a navigation. Give it a moment to land. */
  private async settle(): Promise<void> {
    await this.page.waitForLoadState("domcontentloaded", { timeout: SETTLE_MS }).catch(() => {});
  }
}
