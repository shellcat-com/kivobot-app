import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { test as base, type Locator, type Page, type TestInfo } from "@playwright/test";
import { chatLog, composer, finishFirstRun, isNarrow, openSettings, send } from "./support/app";
import { TestDaemon } from "./support/daemon";
import { expect } from "./support/fixtures";

// T52b (M2): the bots' reply tools. Reply style in bot details, the free-model note, choice
// questions with a recommended option, the live progress line, sources as chips, charts
// (valid and invalid) and a csv table in replies, and the Web search pane against a fake
// search service. Tagged @widths, so it also runs at 1000 and 390 px.

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t52");

/** Each test gets a daemon with a free Mock A and the fake web search service. */
const test = base.extend<{ daemon: TestDaemon }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's needs from this pattern; this one needs none.
  daemon: async ({}, use, testInfo) => {
    const daemon = new TestDaemon({
      delayScale: 0.5,
      env: { KIVOBOT_MOCK_BILLING: "mock-a=free", KIVOBOT_FAKE_WEB_SEARCH: "1" },
    });
    await daemon.start();
    try {
      await use(daemon);
    } finally {
      if (testInfo.status !== testInfo.expectedStatus) {
        await testInfo.attach("daemon-log", { body: daemon.log, contentType: "text/plain" });
      }
      await daemon.dispose();
    }
  },
});

function width(testInfo: TestInfo): string {
  return testInfo.project.name === "desktop" ? "w1440" : testInfo.project.name;
}

/** Saves a screenshot. The packet's names are for 1440 px; other widths add a suffix. */
async function shot(page: Page, testInfo: TestInfo, name: string, exact = false): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  const suffix = exact || testInfo.project.name === "desktop" ? "" : `-${testInfo.project.name}`;
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/${name}${suffix}.png`, animations: "disabled" });
}

async function waitIdle(page: Page): Promise<void> {
  await expect(composer(page, "Kivo")).toHaveAttribute("placeholder", /^Message Kivo/, {
    timeout: 30_000,
  });
}

function noOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

function settingsDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: /^Settings/ });
}

/** On a narrow screen, leaves the chat for the bot list, where Settings is. */
async function backToBots(page: Page): Promise<void> {
  if (!isNarrow(page)) return;
  const back = page.getByRole("button", { name: "Back to your bots" });
  if (await back.isVisible()) await back.click();
}

/** On a narrow screen, opens Kivo's chat from the bot list when it is not open. */
async function openKivo(page: Page): Promise<void> {
  if (!isNarrow(page)) return;
  if (await composer(page, "Kivo").isVisible()) return;
  await page
    .getByRole("navigation", { name: "Bots" })
    .getByRole("button", { name: /^Kivo,/ })
    .click();
}

async function useScheme(page: Page, scheme: "dark" | "light"): Promise<void> {
  await backToBots(page);
  await openSettings(page);
  const dialog = settingsDialog(page);
  await dialog.getByTestId("settings-nav-appearance").click();
  await dialog.getByRole("radio", { name: scheme === "light" ? "Light" : "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  if (isNarrow(page)) {
    await page
      .getByRole("navigation", { name: "Bots" })
      .getByRole("button", { name: /^Kivo,/ })
      .click();
  }
}

async function openDetails(page: Page): Promise<Locator> {
  await page
    .getByRole("button", { name: /Open details/ })
    .filter({ visible: true })
    .first()
    .click();
  const panel = page.getByTestId("details-panel");
  await expect(panel.getByTestId("details-tab")).toBeVisible();
  return panel;
}

test("@widths reply style saves, and a free provider shows the model note", async ({
  page,
  daemon,
}, testInfo) => {
  await finishFirstRun(page, daemon);
  const panel = await openDetails(page);
  const style = panel.getByTestId("reply-style");
  await style.scrollIntoViewIfNeeded();
  await expect(style.getByRole("radio", { name: "Normal" })).toBeChecked();
  await expect(panel.getByTestId("reply-style-help")).toHaveText(
    "Answer first, then what you need to act",
  );

  // Keyboard: arrow keys move through the three parts and each saves.
  await style.getByRole("radio", { name: "Normal" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(style.getByRole("radio", { name: "Short" })).toBeChecked();
  await expect(style.getByTestId("save-line")).toHaveText("Saved");
  await expect(panel.getByTestId("reply-style-help")).toHaveText(
    "The answer and the key detail, up to about 8 lines",
  );
  await style.getByTestId("reply-style-detailed").click();
  await expect(style.getByRole("radio", { name: "Detailed" })).toBeChecked();
  await expect(panel.getByTestId("reply-style-help")).toHaveText(
    "Full reasons, steps, and examples",
  );

  // It is stored: a reload reads it back.
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Bots" }).first()).toBeVisible();
  await openKivo(page);
  await expect(composer(page, "Kivo")).toBeVisible();
  const again = await openDetails(page);
  await expect(again.getByRole("radio", { name: "Detailed" })).toBeChecked();
  await again.getByTestId("reply-style").scrollIntoViewIfNeeded();
  if (testInfo.project.name === "desktop") await shot(page, testInfo, "reply-style");

  // Mock A bills as free in this test, so the details say so once, quietly.
  const note = again.getByTestId("free-model-note");
  await expect(note).toHaveText(
    "Free models may give weaker answers for writing and planning. Claude Code or Codex will do better if you have them.",
  );
  await note.scrollIntoViewIfNeeded();
  if (testInfo.project.name === "desktop") await shot(page, testInfo, "free-model-note");
  expect(await noOverflow(page)).toBeLessThanOrEqual(0);
});

test("@widths a choice question puts the recommended option first, with details", async ({
  page,
  daemon,
}, testInfo) => {
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "/mock choices");
  const options = page.getByTestId("question-option");
  await expect(options.first()).toBeVisible({ timeout: 20_000 });
  await expect(options).toHaveCount(3);
  await expect(options.first()).toHaveAttribute("data-recommended", "true");
  await expect(options.first()).toContainText("Full plan");
  await expect(options.first()).toContainText("Bot's pick");
  await expect(options.first().getByTestId("question-option-detail")).toHaveText(
    "Goals, steps, owners, and dates",
  );
  await expect(options.nth(1).getByTestId("question-option-detail")).toHaveText(
    "Five lines you can act on today",
  );
  await expect(options.nth(2).getByTestId("question-option-detail")).toHaveCount(0);
  await shot(page, testInfo, "choices");
  expect(await noOverflow(page)).toBeLessThanOrEqual(0);

  // One question with one choice sends on a click.
  await options.first().click();
  await waitIdle(page);
  await expect(chatLog(page, "Kivo")).toContainText("Full plan");
});

test("@widths the progress line updates in place and reads finished at the end", async ({
  page,
  daemon,
}, testInfo) => {
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "/mock progress");
  const row = chatLog(page, "Kivo").getByTestId("progress-item");
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row).toContainText(/Step [1-4] of 4 · /);
  await expect(row.getByTestId("progress-bar")).toBeVisible();
  // Kivo's card in the roster says what it is working on.
  if (!isNarrow(page)) {
    await expect(page.getByRole("navigation", { name: "Bots" })).toContainText(
      /Working on (Reading|Adding|Comparing|Writing)/,
    );
  }
  await shot(page, testInfo, "progress-active");
  await waitIdle(page);
  await expect(row).toHaveText(/Finished 4 of 4 steps/);
  await expect(row.getByTestId("progress-bar")).toHaveCount(0);
  await expect(chatLog(page, "Kivo").getByTestId("progress-item")).toHaveCount(1);
  await shot(page, testInfo, "progress-done");
});

test("@widths sources show as chips under the reply, with +3 more", async ({
  page,
  daemon,
}, testInfo) => {
  await finishFirstRun(page, daemon);
  const iconsAsked = new Set<string>();
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/site-icons/")) iconsAsked.add(decodeURIComponent(path.slice(12)));
  });
  await send(page, "Kivo", "/mock sources");
  await waitIdle(page);
  const row = chatLog(page, "Kivo").getByTestId("sources-row");
  await expect(row).toBeVisible();
  const chips = row.getByTestId("source-chip");
  await expect(chips).toHaveCount(6);
  // An icon is asked for only where a web tool fetched a page: the two fetched sites. A
  // site a search result or the reply only names keeps its letter tile.
  await expect(row.locator('[data-testid="site-icon"][data-icon="none"]').first()).toBeVisible();
  await expect(row.locator('[data-testid="site-icon"]:not([data-icon="none"])')).toHaveCount(2);
  expect([...iconsAsked].sort()).toEqual(["news.example.net", "weather.example.com"]);
  for (const chip of await chips.all()) {
    await expect(chip).toHaveAttribute("target", "_blank");
    await expect(chip).toHaveAttribute("rel", /noopener/);
    await expect(chip).not.toHaveText(/^www\./);
  }
  const more = row.getByTestId("sources-more");
  await expect(more).toHaveText("+3 more");
  await shot(page, testInfo, "sources");
  await more.click();
  const list = page.getByTestId("sources-list");
  await expect(list).toBeVisible();
  await expect(list.getByRole("link")).toHaveCount(9);
  await shot(page, testInfo, "sources-more");
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  expect(await noOverflow(page)).toBeLessThanOrEqual(0);

  // A run with no web tools and no links has no row at all.
  await send(page, "Kivo", "/mock sources none");
  await waitIdle(page);
  await expect(chatLog(page, "Kivo").getByTestId("sources-row")).toHaveCount(1);
});

test("@widths charts draw in replies, switch to a table, and a bad one says why", async ({
  page,
  daemon,
}, testInfo) => {
  await finishFirstRun(page, daemon);
  await useScheme(page, "light");
  await send(page, "Kivo", "/mock chart");
  await waitIdle(page);
  const charts = chatLog(page, "Kivo").getByTestId("chart");
  await expect(charts).toHaveCount(2);
  const bar = charts.first();
  await expect(bar.getByTestId("chart-svg")).toBeVisible();
  await expect(bar.getByTestId("chart-legend")).toContainText("October");
  await expect(bar.getByTestId("chart-legend")).toContainText("November");
  await bar.scrollIntoViewIfNeeded();
  await shot(page, testInfo, "chart-bar-light");

  // The same numbers as a table, and back.
  await bar.getByTestId("chart-toggle").click();
  await expect(bar.getByRole("table")).toBeVisible();
  await expect(bar.getByRole("table")).toContainText("150");
  await bar.getByTestId("chart-toggle").click();
  await expect(bar.getByTestId("chart-svg")).toBeVisible();

  await useScheme(page, "dark");
  const line = chatLog(page, "Kivo").getByTestId("chart").nth(1);
  await line.scrollIntoViewIfNeeded();
  await expect(line.getByTestId("chart-svg")).toBeVisible();
  await shot(page, testInfo, "chart-line-dark");

  await send(page, "Kivo", "/mock chart invalid");
  await waitIdle(page);
  const bad = chatLog(page, "Kivo").getByTestId("chart-invalid").last();
  await expect(bad).toBeVisible();
  await expect(bad.getByTestId("chart-error")).toHaveText(/^This chart could not be drawn: .+\.$/);
  await bad.scrollIntoViewIfNeeded();
  await shot(page, testInfo, "chart-invalid");

  // 60 labels: they thin out and never overlap, even at 390 px.
  await send(page, "Kivo", "/mock chart many");
  await waitIdle(page);
  const many = chatLog(page, "Kivo").getByTestId("chart").last();
  await many.scrollIntoViewIfNeeded();
  const boxes = await many
    .getByTestId("chart-x-labels")
    .locator("text")
    .evaluateAll((nodes) =>
      nodes.map((n) => {
        const r = n.getBoundingClientRect();
        return { left: r.left, right: r.right };
      }),
    );
  expect(boxes.length).toBeGreaterThan(1);
  expect(boxes.length).toBeLessThan(60);
  const sorted = [...boxes].sort((a, b) => a.left - b.left);
  for (let i = 1; i < sorted.length; i++) {
    expect(sorted[i]?.left ?? 0).toBeGreaterThanOrEqual((sorted[i - 1]?.right ?? 0) - 0.5);
  }

  await send(page, "Kivo", "/mock chart csv");
  await waitIdle(page);
  await expect(chatLog(page, "Kivo").getByTestId("csv-block").last()).toBeVisible();
  expect(await noOverflow(page)).toBeLessThanOrEqual(0);
  await shot(page, testInfo, width(testInfo), true);
});

test("@widths the Web search pane saves, tests, and removes a key with a fake service", async ({
  page,
  daemon,
}, testInfo) => {
  await finishFirstRun(page, daemon);
  await backToBots(page);
  await openSettings(page);
  const dialog = settingsDialog(page);
  await dialog.getByTestId("settings-nav-webSearch").click();
  const pane = dialog.getByTestId("web-search-pane");
  await expect(pane).toBeVisible();
  await expect(pane.getByTestId("web-search-provider")).toBeVisible();
  await expect(pane.getByTestId("web-search-sign-up")).toHaveAttribute("href", /^https:\/\//);

  // A refused key: the test says why.
  await pane.getByTestId("web-search-key").fill("tvly-wrong");
  await pane.getByTestId("web-search-save").click();
  await pane.getByTestId("web-search-test").click();
  await expect(pane.getByTestId("web-search-test-result")).toBeVisible();
  await expect(pane.getByTestId("web-search-test-result")).not.toContainText("tvly-wrong");
  await pane.getByTestId("web-search-remove").click();

  // A good key: saved, never shown again, the test passes, and the count goes up.
  await pane.getByTestId("web-search-key").fill("tvly-good");
  await pane.getByTestId("web-search-save").click();
  await expect(pane.getByTestId("web-search-remove")).toBeVisible();
  await expect(pane).not.toContainText("tvly-good");
  await pane.getByTestId("web-search-test").click();
  await expect(pane.getByTestId("web-search-test-result")).toBeVisible();
  await expect(pane.getByTestId("web-search-used")).toHaveText(/^[1-9]\d* of 1,000$/);
  await shot(page, testInfo, "web-search-pane");
  expect(await noOverflow(page)).toBeLessThanOrEqual(0);

  // Removing it goes back to basic search.
  await pane.getByTestId("web-search-remove").click();
  await expect(pane.getByTestId("web-search-key")).toBeVisible();
});
