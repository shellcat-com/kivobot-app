import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Locator, type Page, request, type TestInfo } from "@playwright/test";
import { finishFirstRun, isNarrow, openSettings } from "./support/app";
import { expect, test } from "./support/fixtures";
import { DAEMON_PORT } from "./support/ports";

// T29, real app logos and a cleaner Apps screen (UI round 1).
//
// The daemon serves each logo at /app-icons/<id>: a brand glyph tile, a site's icon, or the
// Mac app's own icon. The four site icons (Canva, monday.com, Slack, Microsoft 365) are
// fetched by the daemon from the internet, so this test accepts either the logo or the
// letter tile for them; the daemon's unit tests cover the fetch with the network mocked.
// Screenshots go to .artifacts/t29/.

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t29");
const SITE_APPS = new Set(["canva", "monday", "slack", "microsoft-365"]);

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(300);
  const path = join(SHOTS, `${name}-${testInfo.project.name}.png`);
  await page.screenshot({ path, animations: "disabled" });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

async function openAppsDialog(page: Page): Promise<Locator> {
  const back = page.getByRole("button", { name: "Back to your bots" });
  if (isNarrow(page) && (await back.isVisible())) await back.click();
  await page.getByTestId("open-apps").filter({ visible: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Apps" });
  await expect(dialog.getByTestId("apps-list")).toBeVisible();
  return dialog;
}

/** Waits until no tile is still loading, and returns each tile's state by app id. */
async function tileStates(dialog: Locator): Promise<Record<string, string>> {
  await expect(dialog.locator("[data-logo='loading']")).toHaveCount(0, { timeout: 30_000 });
  const pairs = await dialog
    .locator("[data-logo]")
    .evaluateAll((els) =>
      els.map((el) => [
        (el.getAttribute("data-testid") ?? "").replace("app-tile-", ""),
        el.getAttribute("data-logo") ?? "",
      ]),
    );
  return Object.fromEntries(pairs);
}

function viewport(dialog: Locator): Locator {
  return dialog.locator("[data-radix-scroll-area-viewport]").first();
}

async function useLight(page: Page): Promise<void> {
  await openSettings(page);
  const settings = page.getByRole("dialog", { name: /^Settings/ });
  // The rail at every width; on a narrow screen it is a row of chips.
  await settings
    .getByRole("button", { name: "Appearance" })
    .filter({ visible: true })
    .first()
    .click();
  await settings
    .getByRole("region", { name: "Appearance" })
    .getByRole("radio", { name: "Light" })
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", "light");
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
}

test("every app shows its real logo; the list scrolls under sticky headings @widths", async ({
  page,
  daemon,
}, testInfo) => {
  await finishFirstRun(page, daemon);
  const dialog = await openAppsDialog(page);

  const states = await tileStates(dialog);
  expect(Object.keys(states).length).toBeGreaterThanOrEqual(30);
  for (const [id, state] of Object.entries(states)) {
    // A glyph or a Mac icon always loads; a site icon may fall back when the site is away.
    if (SITE_APPS.has(id)) expect(["ready", "failed"], id).toContain(state);
    else expect(state, id).toBe("ready");
  }
  // The logo is an image, and the letter is gone.
  await expect(dialog.getByTestId("app-tile-notion").locator("img")).toHaveJSProperty(
    "naturalWidth",
    128,
  );
  await expect(dialog.getByTestId("app-tile-notion")).not.toContainText("N");
  await expect(dialog.getByTestId("app-tile-notes").locator("img")).toHaveJSProperty(
    "naturalWidth",
    128,
  );

  // At the top, the first heading and row sit fully below the search and the chips.
  const list = dialog.locator("[data-scrolled]");
  await expect(list).toHaveAttribute("data-scrolled", "false");
  const chips = await dialog.getByTestId("apps-chip-all").boundingBox();
  const firstHeading = await dialog
    .getByRole("heading", { name: "This Mac", exact: true })
    .boundingBox();
  const firstRow = await dialog.locator("[data-testid^='app-row-']").first().boundingBox();
  expect(firstHeading && chips && firstHeading.y >= chips.y + chips.height).toBe(true);
  expect(firstRow && firstHeading && firstRow.y >= firstHeading.y + firstHeading.height).toBe(true);
  await shot(page, testInfo, "apps-dark");

  // Scrolled into Online: its heading stays at the top of the pane, and a hairline marks
  // where the list goes under the filters.
  const pane = viewport(dialog);
  const online = dialog.getByRole("heading", { name: "Online", exact: true });
  await online.evaluate((el) => {
    const pane = el.closest("[data-radix-scroll-area-viewport]") as HTMLElement;
    pane.scrollTop = (el.parentElement as HTMLElement).offsetTop + 160;
  });
  await expect(list).toHaveAttribute("data-scrolled", "true");
  const paneBox = await pane.boundingBox();
  const stuck = await online.boundingBox();
  expect(paneBox && stuck && Math.abs(stuck.y - paneBox.y)).toBeLessThanOrEqual(1);
  await expect(online).toBeInViewport();
  await shot(page, testInfo, "apps-scrolled-dark");

  // Light.
  await page.keyboard.press("Escape");
  await useLight(page);
  const light = await openAppsDialog(page);
  await tileStates(light);
  await shot(page, testInfo, "apps-light");
  const lightOnline = light.getByRole("heading", { name: "Online", exact: true });
  await lightOnline.evaluate((el) => {
    const pane = el.closest("[data-radix-scroll-area-viewport]") as HTMLElement;
    pane.scrollTop = (el.parentElement as HTMLElement).offsetTop + 160;
  });
  await expect(light.locator("[data-scrolled]")).toHaveAttribute("data-scrolled", "true");
  await shot(page, testInfo, "apps-scrolled-light");
});

test("a connected app is marked on its tile and its button; details show the logo", async ({
  page,
  daemon,
}, testInfo) => {
  await finishFirstRun(page, daemon);
  // The Apps fixtures: Linear and Notes connected, Stripe needing a new sign-in.
  await page.goto("/?fixtures=1&appsFixtures=force");
  await expect(page.getByTestId("app-shell")).toBeVisible();
  const dialog = await openAppsDialog(page);
  await tileStates(dialog);
  await expect(dialog.getByTestId("app-tile-connected-linear")).toBeVisible();
  await expect(dialog.getByTestId("app-tile-connected-notes")).toBeVisible();
  await expect(dialog.getByTestId("app-tile-connected-stripe")).toHaveCount(0);
  await expect(dialog.getByTestId("app-button-linear")).toHaveText("Connected");
  await shot(page, testInfo, "connected-dark");

  await dialog.getByTestId("app-open-linear").click();
  const tile = dialog.getByTestId("app-detail-linear").getByTestId("app-tile-linear");
  await expect(tile).toHaveAttribute("data-logo", "ready");
  await shot(page, testInfo, "detail-dark");
});

test("offline or no icon: the letter tile stays", async ({ page, daemon }) => {
  // The daemon answers 404 when it has no icon, and the page keeps the letter.
  await page.route("**/app-icons/linear", (route) => route.fulfill({ status: 404, body: "" }));
  await page.route("**/app-icons/notes", (route) => route.abort("internetdisconnected"));
  await finishFirstRun(page, daemon);
  const dialog = await openAppsDialog(page);
  const states = await tileStates(dialog);
  expect(states.linear).toBe("failed");
  expect(states.notes).toBe("failed");
  await expect(dialog.getByTestId("app-tile-linear")).toHaveText("L");
  await expect(dialog.getByTestId("app-tile-linear").locator("img")).toHaveCount(0);
  await expect(dialog.getByTestId("app-tile-notes").locator("svg")).toBeVisible();
});

test("the icon route: an SVG tile, a PNG Mac icon, 404 for an unknown id, 401 signed out", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  const glyph = await page.request.get("/app-icons/notion");
  expect(glyph.status()).toBe(200);
  expect(glyph.headers()["content-type"]).toBe("image/svg+xml");
  const mac = await page.request.get("/app-icons/notes");
  expect(mac.status()).toBe(200);
  expect(mac.headers()["content-type"]).toBe("image/png");
  expect((await page.request.get("/app-icons/no-such-app")).status()).toBe(404);

  // Without the session cookie, the daemon does not fetch or serve anything.
  const stranger = await request.newContext({ baseURL: `http://127.0.0.1:${DAEMON_PORT}` });
  try {
    expect((await stranger.get("/app-icons/notion")).status()).toBe(401);
  } finally {
    await stranger.dispose();
  }
});
