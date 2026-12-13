import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import {
  chatLog,
  composer,
  createBot,
  finishFirstRun,
  isNarrow,
  rosterRow,
  send,
} from "./support/app";
import { expect, test } from "./support/fixtures";

// T48: the roster folds in one slide, its width can be dragged or set with the keyboard and
// is remembered, and the Kivo card says what Kivo is doing instead of its last line.

const OUT = resolve(import.meta.dirname, "../../.artifacts/t48");

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: join(OUT, `${name}.png`) });
}

async function setScheme(page: Page, scheme: "dark" | "light"): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type(`Colour scheme: ${scheme === "dark" ? "Dark" : "Light"}`);
  await page
    .getByRole("option", { name: /^Colour scheme/ })
    .first()
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme);
}

/** Waits until every animation and transition on the page has ended. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))),
  );
}

const aside = (page: Page) => page.getByTestId("roster-aside");
const resizer = (page: Page) => page.getByTestId("sidebar-resizer");
const toggle = (page: Page) => page.getByTestId("sidebar-toggle");

async function width(el: Locator): Promise<number> {
  return Math.round((await el.boundingBox())?.width ?? 0);
}

/** Holds the aside's width transition at `ms` from its start, so a frame can be checked. */
async function holdSlideAt(page: Page, ms: number): Promise<void> {
  await aside(page).evaluate(async (el, at) => {
    const started = performance.now();
    while (el.getAnimations().length === 0 && performance.now() - started < 1000) {
      await new Promise((r) => requestAnimationFrame(r));
    }
    for (const a of el.getAnimations()) {
      a.pause();
      a.currentTime = at;
    }
    await new Promise((r) => requestAnimationFrame(r));
  }, ms);
}

async function releaseSlide(page: Page): Promise<void> {
  await aside(page).evaluate((el) => {
    for (const a of el.getAnimations()) a.play();
  });
}

/** Drags the resize edge by `dx` px and lets go. */
async function dragEdge(page: Page, dx: number, opts: { hold?: () => Promise<void> } = {}) {
  const box = await resizer(page).boundingBox();
  if (!box) throw new Error("no resize edge");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 4 });
  await page.mouse.move(x + dx, y, { steps: 4 });
  await opts.hold?.();
  await page.mouse.up();
}

test("a fold is one slide: the full roster stays, clipped, then the rail; it reverses mid-slide", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  await createBot(page, { name: "Scout", runsOn: "Mock B" });
  await send(page, "Scout", "/mock hello");
  await expect(chatLog(page, "Scout").getByText("the mock engine").first()).toBeVisible({
    timeout: 20_000,
  });
  await settle(page);
  await expect(aside(page)).toHaveAttribute("data-view", "full");
  expect(await width(aside(page))).toBe(288);
  await shot(page, "full-dark");
  await setScheme(page, "light");
  await settle(page);
  await shot(page, "full-light");

  const row = rosterRow(page, "Scout");
  const rowWidth = await width(row);

  // Collapse: 120 ms in, the full roster is still there at its own width, clipped.
  await toggle(page).click();
  await holdSlideAt(page, 120);
  await expect(aside(page)).toHaveAttribute("data-collapsed", "true");
  await expect(aside(page)).toHaveAttribute("data-view", "full");
  await expect(page.getByTestId("sidebar")).toBeVisible();
  await expect(page.getByTestId("sidebar-rail")).toHaveCount(0);
  const mid = await width(aside(page));
  expect(mid).toBeGreaterThan(64);
  expect(mid).toBeLessThan(288);
  // The rows do not squeeze or reflow.
  expect(await width(row)).toBe(rowWidth);
  await shot(page, "mid-slide");
  await releaseSlide(page);

  // When the width reaches the rail's, the rail takes over.
  await expect(aside(page)).toHaveAttribute("data-view", "rail");
  await settle(page);
  expect(await width(aside(page))).toBe(64);
  await expect(page.getByTestId("sidebar-rail")).toBeVisible();
  // Pointer and focus away from the button, so its tooltip does not cover the rail.
  await page.mouse.move(700, 500);
  await composer(page, "Scout").focus();
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await settle(page);
  await shot(page, "rail");

  // Expand: the full roster comes back first, then the width grows.
  await toggle(page).click();
  await expect(aside(page)).toHaveAttribute("data-view", "full");
  await holdSlideAt(page, 100);
  const opening = await width(aside(page));
  expect(opening).toBeGreaterThan(64);
  expect(opening).toBeLessThan(288);
  expect(await width(row)).toBe(rowWidth);
  // A second press mid-slide turns it back from where it is, not from either end.
  await toggle(page).click();
  await expect(aside(page)).toHaveAttribute("data-collapsed", "true");
  const turned = await width(aside(page));
  expect(Math.abs(turned - opening)).toBeLessThan(40);
  await expect(aside(page)).toHaveAttribute("data-view", "full");
  await expect(aside(page)).toHaveAttribute("data-view", "rail");
  await settle(page);
  expect(await width(aside(page))).toBe(64);

  // Focus inside the roster goes to the fold button in the new view.
  await toggle(page).focus();
  await page.keyboard.press("Enter");
  await expect(aside(page)).toHaveAttribute("data-view", "full");
  await expect(toggle(page)).toBeFocused();
  await expect(toggle(page)).toHaveAccessibleName(/^Collapse sidebar/);
  // Focus elsewhere stays where it was.
  await composer(page, "Scout").focus();
  await page.keyboard.press("ControlOrMeta+Backslash");
  await expect(aside(page)).toHaveAttribute("data-view", "rail");
  await expect(composer(page, "Scout")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+Backslash");
  await expect(aside(page)).toHaveAttribute("data-view", "full");
  // The resize edge counts as inside the roster: its focus goes to the fold button.
  await resizer(page).focus();
  await page.keyboard.press("ControlOrMeta+Backslash");
  await expect(aside(page)).toHaveAttribute("data-view", "rail");
  await expect(toggle(page)).toBeFocused();
});

test("with reduced motion the fold is instant", async ({ page, daemon }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await finishFirstRun(page, daemon);
  await settle(page);
  await toggle(page).click();
  // No slide: the rail is there at once, and nothing on the aside animates.
  expect(await aside(page).getAttribute("data-view")).toBe("rail");
  expect(await aside(page).evaluate((el) => getComputedStyle(el).transitionProperty)).toBe("none");
  expect(await aside(page).evaluate((el) => el.getAnimations().length)).toBe(0);
  expect(await width(aside(page))).toBe(64);
  await toggle(page).click();
  expect(await aside(page).getAttribute("data-view")).toBe("full");
  expect(await aside(page).evaluate((el) => el.getAnimations().length)).toBe(0);
  expect(await width(aside(page))).toBe(288);
});

test("drag to resize, kept after a reload; double-click resets; a drag below 180 px folds", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  await settle(page);
  const edge = resizer(page);
  await expect(edge).toHaveAttribute("aria-valuenow", "288");
  await expect(edge).toHaveAttribute("aria-valuetext", "288 pixels");

  // A press with no move saves nothing.
  await edge.click();
  expect(await page.evaluate(() => localStorage.getItem("kivobot.sidebarWidth"))).toBeNull();
  expect(await aside(page).getAttribute("data-dragging")).toBeNull();

  // While dragging: no text selection, the resize cursor, and no animation.
  await dragEdge(page, 112, {
    hold: async () => {
      expect(await aside(page).getAttribute("data-dragging")).toBe("true");
      // The width follows on the next frame.
      await expect.poll(() => width(aside(page))).toBe(400);
      // The fold shortcut waits while the edge is held.
      await page.keyboard.press("ControlOrMeta+Backslash");
      expect(await aside(page).getAttribute("data-collapsed")).toBe("false");
      expect(await aside(page).getAttribute("data-dragging")).toBe("true");
      expect(await aside(page).evaluate((el) => getComputedStyle(el).transitionProperty)).toBe(
        "none",
      );
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).userSelect)).toBe(
        "none",
      );
      expect(await page.evaluate(() => document.documentElement.style.cursor)).toBe("col-resize");
      expect(await width(aside(page))).toBe(400);
      await expect(edge).toHaveAttribute("aria-valuenow", "400");
    },
  });
  await settle(page);
  expect(await width(aside(page))).toBe(400);
  expect(await page.evaluate(() => localStorage.getItem("kivobot.sidebarWidth"))).toBe("400");
  expect(await page.evaluate(() => document.documentElement.style.userSelect)).toBe("");

  await page.reload();
  await expect(composer(page, "Kivo")).toBeVisible();
  await settle(page);
  expect(await width(aside(page))).toBe(400);
  await expect(edge).toHaveAttribute("aria-valuenow", "400");

  // Past the ends it stops at 420 and 240.
  await dragEdge(page, 200);
  await settle(page);
  expect(await width(aside(page))).toBe(420);
  await dragEdge(page, -150);
  await settle(page);
  expect(await width(aside(page))).toBe(270);

  // Double-click goes back to 288 px.
  await edge.dblclick();
  await settle(page);
  expect(await width(aside(page))).toBe(288);
  await expect(edge).toHaveAttribute("aria-valuenow", "288");

  // Set 352, then drag below 180 px: the roster folds and keeps 352 for the next expand.
  await dragEdge(page, 64);
  await settle(page);
  expect(await width(aside(page))).toBe(352);
  await dragEdge(page, -250);
  await expect(aside(page)).toHaveAttribute("data-collapsed", "true");
  await expect(aside(page)).toHaveAttribute("data-view", "rail");
  await settle(page);
  expect(await width(aside(page))).toBe(64);
  await toggle(page).click();
  await expect(aside(page)).toHaveAttribute("data-view", "full");
  await settle(page);
  expect(await width(aside(page))).toBe(352);
});

test("an edge that leaves mid-drag gives the page its cursor and selection back", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  await settle(page);
  const size = page.viewportSize() ?? { width: 1440, height: 900 };
  const box = await resizer(page).boundingBox();
  if (!box) throw new Error("no resize edge");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 4 });
  await expect(aside(page)).toHaveAttribute("data-dragging", "true");
  expect(await page.evaluate(() => document.documentElement.style.cursor)).toBe("col-resize");

  // The window gets as narrow as a phone: the roster and its edge go away mid-drag.
  await page.setViewportSize({ width: 390, height: size.height });
  await expect(resizer(page)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.style.cursor)).toBe("");
  expect(await page.evaluate(() => document.documentElement.style.userSelect)).toBe("");
  await page.mouse.up();

  // Back at full size nothing was saved and nothing is still dragging.
  await page.setViewportSize(size);
  await expect(resizer(page)).toHaveAttribute("aria-valuenow", "288");
  expect(await aside(page).getAttribute("data-dragging")).toBeNull();
  expect(await width(aside(page))).toBe(288);
  expect(await page.evaluate(() => localStorage.getItem("kivobot.sidebarWidth"))).toBeNull();
});

test("the edge works with only the keyboard, and the palette resets the width", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  await settle(page);
  const edge = page.getByRole("separator", { name: "Resize sidebar" });
  await expect(edge).toHaveAttribute("aria-orientation", "vertical");
  await expect(edge).toHaveAttribute("aria-valuemin", "240");
  await expect(edge).toHaveAttribute("aria-valuemax", "420");

  // Tab reaches it after the last control in the roster.
  await page.getByTestId("your-menu").filter({ visible: true }).first().focus();
  for (let i = 0; i < 4; i++) {
    if (await edge.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(edge).toBeFocused();

  const steps: Array<[string, string]> = [
    ["ArrowRight", "304"],
    ["Shift+ArrowRight", "352"],
    ["ArrowLeft", "336"],
    ["Shift+ArrowLeft", "288"],
    ["Home", "240"],
    ["ArrowLeft", "240"],
    ["End", "420"],
    ["ArrowRight", "420"],
  ];
  for (const [key, value] of steps) {
    await page.keyboard.press(key);
    await expect(edge).toHaveAttribute("aria-valuenow", value);
    await expect(edge).toHaveAttribute("aria-valuetext", `${value} pixels`);
    // A step moves the edge at once: the width does not ease.
    expect(await aside(page).evaluate((el) => el.getAnimations().length)).toBe(0);
    expect(await width(aside(page))).toBe(Number(value));
  }
  // With Cmd, Ctrl, or Alt held the keys are not the edge's.
  await page.keyboard.press("Control+ArrowLeft");
  await page.keyboard.press("Alt+Home");
  await page.keyboard.press("Meta+Enter");
  await expect(edge).toHaveAttribute("aria-valuenow", "420");
  await settle(page);
  expect(await width(aside(page))).toBe(420);
  // The line turns the accent colour while the edge has keyboard focus.
  const line = await edge.evaluate((el) => getComputedStyle(el, "::after").backgroundColor);
  const accent = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.color = "var(--accent)";
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  });
  expect(line).toBe(accent);
  await shot(page, "edge-focus");
  await shot(page, "wide-420");

  await page.keyboard.press("Enter");
  await expect(edge).toHaveAttribute("aria-valuenow", "288");
  await page.keyboard.press("Home");
  await settle(page);
  expect(await width(aside(page))).toBe(240);
  await composer(page, "Kivo").focus();
  await settle(page);
  await shot(page, "narrow-240");
  expect(await page.evaluate(() => localStorage.getItem("kivobot.sidebarWidth"))).toBe("240");

  // The palette resets it.
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Reset sidebar width");
  await page.getByRole("option", { name: /Reset sidebar width/ }).click();
  await expect(edge).toHaveAttribute("aria-valuenow", "288");

  // At 200 % zoom on a 1760 px screen the window is 880 CSS px: the edge is still there and
  // the chat keeps 480 px, so End stops at 400.
  await page.setViewportSize({ width: 880, height: 600 });
  await edge.focus();
  await page.keyboard.press("End");
  await expect(edge).toHaveAttribute("aria-valuenow", "400");
  await settle(page);
  const main = await page.locator("main").boundingBox();
  expect(Math.round(main?.width ?? 0)).toBeGreaterThanOrEqual(480);
});

test.describe("the Kivo card", () => {
  // Slow tool calls, so the card can be seen while Kivo works on one.
  test.use({ delayScale: 6 });

  test("says what Kivo is doing, never its last message", async ({ page, daemon }) => {
    await finishFirstRun(page, daemon);
    const hero = page.getByTestId("primary-bot");
    const status = hero.getByTestId("hero-status");
    await expect(status).toHaveText("Ready");
    await expect(status).toHaveAttribute("data-status", "ready");
    await settle(page);
    await hero.screenshot({ path: join(OUT, "kivo-ready.png") });

    // While the reply streams: Thinking, never a line of the reply.
    await send(page, "Kivo", "/mock long");
    await expect(status).toHaveText("Thinking", { timeout: 15_000 });
    await expect(chatLog(page, "Kivo").getByText("This is a long reply").first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(status).toHaveText("Thinking");
    await page.keyboard.press("ControlOrMeta+.");
    await expect(status).toHaveText("Ready", { timeout: 15_000 });

    // A tool call: Working on what it does.
    await send(page, "Kivo", "/mock tools");
    await expect(status).toHaveText(/^Working on \S/, { timeout: 15_000 });
    await expect(status).toHaveAttribute("data-status", "workingOn");
    await settle(page);
    await hero.screenshot({ path: join(OUT, "kivo-working.png") });
    await expect(status).toHaveText("Ready", { timeout: 40_000 });

    // A card that waits: Needs you, with its mark.
    await send(page, "Kivo", "/mock approval");
    await expect(status).toHaveText("Needs you");
    await expect(status).toHaveAttribute("data-tone", "needsYou");
    await settle(page);
    await hero.screenshot({ path: join(OUT, "kivo-needs-you.png") });
    await page.getByRole("button", { name: "Deny" }).first().click();
    await expect(chatLog(page, "Kivo").getByText("I left the build folder alone.")).toBeVisible({
      timeout: 40_000,
    });
    await expect(status).toHaveText("Ready");
    await expect(hero).not.toContainText("build folder");

    // Paused, from the bot menu.
    const menu = page.getByRole("menu");
    await hero.click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Pause bot" }).click();
    await expect(status).toHaveText("Paused");
    await hero.click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Resume bot" }).click();
    await expect(status).toHaveText("Ready");

    // The bot menu has no Snooze for the main bot, so "Snoozed until" is covered by the unit
    // tests of heroStatus.

    // A run that fails.
    await send(page, "Kivo", "/mock crash");
    await expect(status).toHaveText("Last run failed", { timeout: 60_000 });

    // Never a bare count or a reply line.
    await expect(status).not.toHaveText("0");
  });
});

test("@widths the fold and the edge at 1440, 1000, and 390 px", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await settle(page);
  const name = `w${page.viewportSize()?.width ?? 0}`;
  if (isNarrow(page)) {
    // On a phone the roster is home: it does not fold or resize.
    await page.getByRole("button", { name: "Back to your bots" }).click();
    await expect(page.getByTestId("sidebar")).toBeVisible();
    await expect(resizer(page)).toHaveCount(0);
    await expect(toggle(page)).toHaveCount(0);
    await expect(page.getByTestId("roster-aside")).toHaveCount(0);
    await settle(page);
    await shot(page, name);
    return;
  }
  // Two columns; the widest the edge goes still leaves the chat 480 px or more.
  await resizer(page).focus();
  await page.keyboard.press("End");
  await settle(page);
  expect(await width(aside(page))).toBe(420);
  const main = await page.locator("main").boundingBox();
  expect(Math.round(main?.width ?? 0)).toBeGreaterThanOrEqual(480);
  await page.keyboard.press("Enter");
  await composer(page, "Kivo").focus();
  await settle(page);
  await shot(page, name);
});
