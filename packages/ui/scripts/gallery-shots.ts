// Evidence for T03: gallery screenshots in each theme and scheme, one set at reduced motion,
// the outline test, and a keyboard pass over the primitives.
// Start the gallery first (`bun run gallery`), then, under the heavy lock:
//   scripts/heavy-lock.sh run t03-shots -- bun packages/ui/scripts/gallery-shots.ts [outDir] [--only=avatars]

import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type CDPSession, chromium, type Page } from "@playwright/test";

const BASE = process.env.KIVO_GALLERY_URL ?? "http://127.0.0.1:47132/";
const outDir = resolve(
  process.argv.find((a, i) => i > 1 && !a.startsWith("--")) ?? ".artifacts/t03",
);
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
const THEMES = ["kivo", "graphite", "moss", "canyon", "orchid", "paper"];
const SCHEMES = ["dark", "light"];

await mkdir(outDir, { recursive: true });
// KIVO_CHROMIUM points at a local Chromium when the bundled one is not installed.
const browser = await chromium.launch(
  process.env.KIVO_CHROMIUM ? { executablePath: process.env.KIVO_CHROMIUM } : {},
);
const log: string[] = [];

async function forceStates(page: Page): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
  for (const state of ["hover", "active", "focus-visible"]) {
    const { nodeIds } = await cdp.send("DOM.querySelectorAll", {
      nodeId: root.nodeId,
      selector: `[data-force="${state}"]`,
    });
    const classes = state === "focus-visible" ? ["focus", "focus-visible"] : [state];
    if (state === "active") classes.push("hover");
    for (const nodeId of nodeIds) {
      await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: classes });
    }
  }
  return cdp;
}

async function open(page: Page, query: string) {
  await page.goto(`${BASE}?${query}`);
  await page.waitForSelector("#folds");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
}

async function shoot(name: string, query: string, options: { reducedMotion?: boolean } = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    reducedMotion: options.reducedMotion ? "reduce" : "no-preference",
  });
  const page = await context.newPage();
  await open(page, query);
  await forceStates(page);
  const path = join(outDir, `${name}.png`);
  await page.screenshot({ path, fullPage: true, animations: "disabled" });
  log.push(path);
  await context.close();
}

async function shootAvatars(name: string, query: string) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  await open(page, query);
  for (const id of ["folds", "outline", "states"]) {
    const path = join(outDir, `${name}-${id}.png`);
    await page.locator(`#${id}`).screenshot({ path, animations: "disabled" });
    log.push(path);
  }
  await context.close();
}

async function keyboardPass() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  await open(page, "theme=kivo&scheme=dark");
  const results: string[] = [];
  const press = async (key: string) => {
    await page.keyboard.press(key);
    await page.waitForTimeout(150);
  };
  const focusedName = () =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return "none";
      const visible = el.matches(":focus-visible");
      const outline = getComputedStyle(el).outlineStyle;
      const name =
        el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 40) ?? el.tagName;
      return `${el.tagName.toLowerCase()} "${name}" focus-visible=${visible} outline=${outline}`;
    });

  // Tab through the whole page and record each stop.
  await page.locator("body").click({ position: { x: 1, y: 1 } });
  const stops: string[] = [];
  for (let i = 0; i < 160; i++) {
    await page.keyboard.press("Tab");
    const stop = await focusedName();
    stops.push(stop);
  }
  const noRing = stops.filter(
    (s) => !s.includes("focus-visible=true") || s.includes("outline=none"),
  );
  results.push(
    `Tab stops recorded: ${stops.length}. Stops without a visible ring: ${noRing.length}`,
  );
  for (const s of noRing.slice(0, 20)) results.push(`  no ring: ${s}`);

  // Menu: open with Enter, move with arrows, open submenu with Right, close with Esc.
  const menu = page.getByRole("button", { name: "Bot menu" });
  await menu.focus();
  await press("Enter");
  await page.waitForSelector("[role=menu]");
  await press("ArrowDown");
  await press("ArrowDown");
  results.push(`Menu after Enter and 2x Down: ${await focusedName()}`);
  await press("ArrowRight");
  await page.waitForTimeout(250);
  results.push(`Submenu after Right: ${await focusedName()}`);
  await page.screenshot({ path: join(outDir, "keyboard-menu.png") });
  log.push(join(outDir, "keyboard-menu.png"));
  await press("Escape");
  await press("Escape");
  await page.waitForTimeout(250);
  results.push(`After Esc: ${await focusedName()}`);

  // Dialog: open with Enter, focus is inside, Tab stays inside, Esc returns focus.
  const dialogButton = page.getByRole("button", { name: "Open dialog" });
  await dialogButton.focus();
  await press("Enter");
  await page.waitForSelector("[role=dialog]");
  const inside: boolean[] = [];
  for (let i = 0; i < 6; i++) {
    await press("Tab");
    inside.push(await page.evaluate(() => !!document.activeElement?.closest("[role=dialog]")));
  }
  results.push(`Dialog: focus stayed inside for 6 Tabs: ${inside.every(Boolean)}`);
  await page.screenshot({ path: join(outDir, "keyboard-dialog.png") });
  log.push(join(outDir, "keyboard-dialog.png"));
  await press("Escape");
  await page.waitForTimeout(250);
  results.push(`Dialog closed with Esc, focus back on: ${await focusedName()}`);

  // Select: open with Enter, pick with arrows and Enter.
  const select = page.getByRole("combobox", { name: "Runs on" });
  await select.focus();
  await press("Enter");
  await page.waitForSelector("[role=listbox]");
  await press("ArrowDown");
  await press("Enter");
  await page.waitForTimeout(200);
  results.push(`Select after Enter, Down, Enter: ${(await select.textContent())?.trim()}`);

  // Switch: Space toggles.
  const sw = page.getByRole("switch", { name: "Helpers" });
  await sw.focus();
  const before = await sw.getAttribute("aria-checked");
  await press("Space");
  results.push(`Switch Helpers: ${before} -> ${await sw.getAttribute("aria-checked")}`);

  // Slider: arrows move it.
  const slider = page.getByRole("slider", { name: "Volume" });
  await slider.focus();
  await press("ArrowRight");
  await press("ArrowRight");
  results.push(`Slider Volume after 2x Right: ${await slider.getAttribute("aria-valuenow")}`);

  // Tabs: arrows move between tabs.
  const firstTab = page.getByRole("tab", { name: "Details" });
  await firstTab.focus();
  await press("ArrowRight");
  results.push(`Tabs after Right: ${await focusedName()}`);

  // Popover: Enter opens, Esc closes and returns focus.
  const pop = page.getByRole("button", { name: "Snooze…" });
  await pop.focus();
  await press("Enter");
  await page.waitForTimeout(200);
  results.push(
    `Popover open: ${await page.locator("[role=dialog]").count()} dialog-role element(s)`,
  );
  await press("Escape");
  await page.waitForTimeout(200);
  results.push(`Popover closed, focus on: ${await focusedName()}`);

  // Context menu: Shift+F10 on the trigger.
  const ctx = page.getByText("Right-click here, or Shift+F10");
  await ctx.click({ button: "right" });
  await page.waitForSelector("[role=menu]");
  results.push(
    `Context menu opened by right-click: ${await page.locator("[role=menu]").count()} menu`,
  );
  await press("Escape");

  // Notice: opens, has Undo, can be reached with F8 (Radix hotkey).
  await page.getByRole("button", { name: "Show notice" }).focus();
  await press("Enter");
  await page.waitForTimeout(300);
  await press("F8");
  await page.waitForTimeout(100);
  await press("Tab");
  results.push(`Notice: F8 then Tab lands on: ${await focusedName()}`);
  await page.screenshot({ path: join(outDir, "keyboard-notice.png") });
  log.push(join(outDir, "keyboard-notice.png"));

  // Disabled button with a reason: focusable, says why.
  const disabled = page.getByRole("button", { name: "Create bot" }).nth(4);
  // Radix closes a tooltip when the page scrolls, so scroll first, then focus.
  await disabled.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await disabled.focus();
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(outDir, "keyboard-disabled-reason.png") });
  log.push(join(outDir, "keyboard-disabled-reason.png"));
  results.push(
    `Disabled button: aria-disabled=${await disabled.getAttribute("aria-disabled")}, tooltip shows: ${await page.locator("[role=tooltip]").allTextContents()}`,
  );

  const path = join(outDir, "keyboard-pass.txt");
  await Bun.write(path, `${results.join("\n")}\n\nAll tab stops:\n${stops.join("\n")}\n`);
  log.push(path);
  console.log(results.join("\n"));
  await context.close();
}

if (!only || only === "avatars") {
  await shootAvatars("avatars-dark", "theme=kivo&scheme=dark&animate=0");
  await shootAvatars("avatars-light", "theme=kivo&scheme=light&animate=0");
}
if (!only || only === "themes") {
  for (const theme of THEMES) {
    for (const scheme of SCHEMES) {
      await shoot(`gallery-${theme}-${scheme}`, `theme=${theme}&scheme=${scheme}`);
    }
  }
  await shoot("gallery-kivo-dark-reduced-motion", "theme=kivo&scheme=dark", {
    reducedMotion: true,
  });
  await shoot("gallery-kivo-light-reduced-motion", "theme=kivo&scheme=light", {
    reducedMotion: true,
  });
  await shoot("gallery-kivo-dark-contrast-150", "theme=kivo&scheme=dark&contrast=1.5");
}
if (!only || only === "keyboard") await keyboardPass();

await browser.close();
console.log(`\nSaved:\n${log.join("\n")}`);
