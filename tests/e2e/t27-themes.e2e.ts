import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { writeZip } from "../../packages/core/src/themes/zip";
import { finishFirstRun, isNarrow, openSettings } from "./support/app";
import { expect, test } from "./support/fixtures";

// T27: theme swatches, separate light and dark looks, a theme made from two colours, and
// themes imported from a file, pasted, or found on Open VSX (mocked here). Screenshots go to
// .artifacts/t27/.

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t27/round2");

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

/** axe-core, the same way a11y.e2e.ts finds it. */
function axeSource(): string | null {
  try {
    return createRequire(import.meta.url).resolve("axe-core/axe.min.js");
  } catch {
    const cached = join(homedir(), ".bun/install/cache/axe-core@4.12.1@@@1/axe.min.js");
    return existsSync(cached) ? cached : null;
  }
}

/** Serious and critical axe findings on the page, also written next to the screenshots. */
async function axeSerious(page: Page, name: string): Promise<string[]> {
  const source = axeSource();
  if (!source) return [];
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))),
  );
  await page.addScriptTag({ path: source });
  const found = (await page.evaluate(async () => {
    // biome-ignore lint/suspicious/noExplicitAny: axe is injected at run time.
    const axe = (window as any).axe;
    const result = await axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    });
    return result.violations.map(
      (v: { id: string; impact: string | null; nodes: Array<{ target: string[] }> }) => ({
        id: v.id,
        impact: v.impact,
        targets: v.nodes.map((n) => n.target.join(" ")),
      }),
    );
  })) as Array<{ id: string; impact: string | null; targets: string[] }>;
  writeFileSync(join(SHOTS, `axe-${name}.json`), JSON.stringify(found, null, 2));
  return found
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.targets.slice(0, 3).join(", ")}`);
}

// ---- a fake Open VSX ----

const VSIX = writeZip({
  "extension/package.json": JSON.stringify({
    contributes: {
      themes: [
        { label: "Polar Night", uiTheme: "vs-dark", path: "./themes/night.json" },
        { label: "Snow Storm", uiTheme: "vs", path: "./themes/snow.json" },
      ],
    },
  }),
  "extension/themes/night.json": `{
    // Comments, as many theme files have.
    "type": "dark",
    "colors": {
      "editor.background": "#2e3440",
      "sideBar.background": "#2b303b",
      "editorWidget.background": "#3b4252",
      "editor.foreground": "#d8dee9",
      "focusBorder": "#88c0d0",
    },
  }`,
  "extension/themes/snow.json": JSON.stringify({
    type: "light",
    colors: { "editor.background": "#eceff4", focusBorder: "#5e81ac" },
  }),
});

let vsx: Server;

test.beforeAll(async () => {
  vsx = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/api/-/search") {
      const query = url.searchParams.get("query") ?? "";
      const hits = /nord/i.test(query)
        ? [
            {
              namespace: "arctic",
              name: "nordish",
              version: "1.2.0",
              displayName: "Nordish",
              description: "An arctic, blue theme",
              downloadCount: 73138,
            },
          ]
        : [];
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ extensions: hits }));
      return;
    }
    if (url.pathname === "/api/arctic/nordish/1.2.0") {
      const { port } = vsx.address() as AddressInfo;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ files: { download: `http://127.0.0.1:${port}/dl/nordish.vsix` } }));
      return;
    }
    if (url.pathname === "/dl/nordish.vsix") {
      res.end(Buffer.from(VSIX));
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((done) => vsx.listen(0, "127.0.0.1", done));
  // The daemon fixture passes the environment on; dev mode reads this address.
  process.env.KIVOBOT_OPENVSX_URL = `http://127.0.0.1:${(vsx.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  delete process.env.KIVOBOT_OPENVSX_URL;
  await new Promise<void>((done) => vsx.close(() => done()));
});

// ---- helpers ----

async function openAppearance(page: Page): Promise<Locator> {
  const settings = page.getByRole("dialog", { name: /^Settings/ });
  if (isNarrow(page)) {
    // Below 840 px the palette opens Settings at the section itself.
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("Settings: Appearance");
    await page.getByRole("option", { name: "Settings: Appearance" }).first().click();
  } else {
    await openSettings(page);
    await settings.getByRole("button", { name: "Appearance" }).first().click();
  }
  const pane = settings.getByRole("region", { name: "Appearance" });
  await expect(pane.getByTestId("theme-grid")).toBeVisible();
  return pane;
}

const swatch = (pane: Locator, name: string) =>
  pane.getByRole("button", { name: new RegExp(`^${name}(\\.|$)`) });

async function setHex(editor: Locator, token: string, value: string): Promise<void> {
  // The hex field is named by its visible label.
  const field = editor.getByRole("textbox", { name: token, exact: true }).first();
  await field.fill(value);
  await field.blur();
}

const VSCODE_FILE = JSON.stringify({
  name: "Ember Grove",
  type: "dark",
  colors: {
    "editor.background": "#1c1917",
    "sideBar.background": "#171412",
    "editor.foreground": "#ede4d8",
    "button.background": "#e0894a",
  },
  tokenColors: [],
});

test("T27 swatches, two looks, create with Fix, import, Open VSX, export, delete and undo", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  const root = page.locator("html");
  const pane = await openAppearance(page);
  await expect(root).toHaveAttribute("data-theme", "kivo");
  await shot(page, "grid-dark-1440");

  // Moss for light, Canyon for dark, then switch the scheme.
  await pane.getByRole("radio", { name: "Light" }).click();
  await expect(root).toHaveAttribute("data-scheme", "light");
  await swatch(pane, "Moss, light look").click();
  await expect(root).toHaveAttribute("data-theme", "moss");
  await swatch(pane, "Canyon, dark look").click();
  await expect(root).toHaveAttribute("data-theme", "moss");
  await expect(swatch(pane, "Moss, light look")).toHaveAttribute("aria-pressed", "true");
  await expect(swatch(pane, "Canyon, dark look")).toHaveAttribute("aria-pressed", "true");
  await pane.getByRole("radio", { name: "Dark" }).click();
  await expect(root).toHaveAttribute("data-scheme", "dark");
  await expect(root).toHaveAttribute("data-theme", "canyon");

  // The name uses a theme for both looks.
  await pane.getByRole("button", { name: "Use Kivo for both looks" }).click();
  await expect(root).toHaveAttribute("data-theme", "kivo");
  await expect(swatch(pane, "Kivo, light look")).toHaveAttribute("aria-pressed", "true");

  // A theme from two colours. A dim accent fails the check; Fix makes it pass.
  await pane.getByRole("button", { name: "New theme" }).click();
  const editor = page.getByTestId("theme-editor");
  await expect(editor).toBeVisible();
  await editor.getByLabel("Name", { exact: true }).fill("Harbour");
  await setHex(editor, "Background", "#0d1117");
  await setHex(editor, "Accent", "#1f2a5a");
  await expect(root).toHaveAttribute("data-theme", "custom-__preview");
  const readability = editor.getByTestId("readability");
  await expect(readability).toHaveAttribute("data-state", "fail");
  await shot(page, "editor-dark-1440-failing");
  await editor.getByTestId("readability-fix").click();
  await expect(readability).toHaveAttribute("data-state", "ok");
  const previewBg = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--bg").trim(),
  );
  expect(previewBg).toBe("#0d1117");
  // Docked on the right of Settings, the grid beside it is not covered.
  await expect(editor).toHaveAttribute("data-placement", "docked");
  const gridBox = await pane.getByTestId("theme-grid").boundingBox();
  const editorBox = await editor.boundingBox();
  expect((gridBox?.x ?? 0) + (gridBox?.width ?? 0)).toBeLessThanOrEqual(editorBox?.x ?? 0);
  await shot(page, "editor-dark-1440");
  await editor.getByTestId("theme-save").click();
  await expect(editor).toBeHidden();
  await expect(root).toHaveAttribute("data-theme", /^custom-[0-9a-z]+$/);
  const harbourRef = await root.getAttribute("data-theme");
  await expect(swatch(pane, "Harbour, dark look")).toHaveAttribute("aria-pressed", "true");

  // Reload: still there, still in use.
  await page.waitForTimeout(800);
  await page.reload();
  await expect(root).toHaveAttribute("data-theme", harbourRef ?? "");
  const pane2 = await openAppearance(page);
  await expect(swatch(pane2, "Harbour, dark look")).toBeVisible();

  // Import a VS Code theme file.
  await pane2.getByRole("button", { name: "Import theme" }).click();
  const add = page.getByRole("dialog", { name: "Import theme" });
  await expect(add).toBeVisible();
  await shot(page, "add-dark-1440");
  await add.getByTestId("theme-file").setInputFiles({
    name: "notes.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"hello": "world"}'),
  });
  await expect(add.getByRole("alert")).toContainText("notes.json: This file is not a theme.");
  await add.getByTestId("theme-file").setInputFiles({
    name: "ember-grove.json",
    mimeType: "application/json",
    buffer: Buffer.from(VSCODE_FILE),
  });
  await expect(add).toBeHidden();
  await expect(editor).toBeVisible();
  await expect(editor.getByLabel("Name", { exact: true })).toHaveValue("Ember Grove");
  await expect(editor.getByTestId("readability")).toBeVisible();
  await editor.getByTestId("theme-save").click();
  await expect(swatch(pane2, "Ember Grove, dark look")).toBeVisible();

  // Search Open VSX (mocked) for "nord" and add one of the two themes inside.
  await pane2.getByRole("button", { name: "Import theme" }).click();
  await add.getByRole("searchbox", { name: "Search community themes" }).fill("nord");
  const hit = add.getByTestId("community-arctic.nordish");
  await expect(hit).toBeVisible();
  await expect(hit).toContainText("73,138 downloads");
  await shot(page, "add-dark-1440-results");
  await hit.click();
  await expect(add.getByText("Themes in Nordish")).toBeVisible();
  await add.getByRole("button", { name: "Open Polar Night in the editor" }).click();
  await expect(editor.getByLabel("Name", { exact: true })).toHaveValue("Polar Night");
  await expect(editor).toContainText("From arctic.nordish 1.2.0");
  await editor.getByTestId("theme-save").click();
  await expect(swatch(pane2, "Polar Night, dark look")).toBeVisible();

  // Export Harbour and import it again.
  const download = page.waitForEvent("download");
  await pane2.getByRole("button", { name: "Export Harbour" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("Harbour.kivotheme.json");
  const path = await file.path();
  const text = readFileSync(path, "utf8");
  expect(JSON.parse(text)).toMatchObject({ kivotheme: 1, name: "Harbour", scheme: "dark" });
  await pane2.getByRole("button", { name: "Import theme" }).click();
  await add.getByTestId("theme-file").setInputFiles({
    name: "Harbour.kivotheme.json",
    mimeType: "application/json",
    buffer: Buffer.from(text),
  });
  await expect(editor.getByLabel("Name", { exact: true })).toHaveValue("Harbour");
  await editor.getByLabel("Name", { exact: true }).fill("Harbour again");
  await editor.getByTestId("theme-save").click();
  await expect(swatch(pane2, "Harbour again, dark look")).toBeVisible();

  // Delete asks once, then offers Undo.
  await pane2.getByRole("button", { name: "Delete Harbour again" }).click();
  await page.getByTestId("theme-delete-confirm").click();
  await expect(swatch(pane2, "Harbour again, dark look")).toHaveCount(0);
  const notice = pane2.getByTestId("theme-notice");
  await expect(notice).toContainText("Deleted Harbour again.");
  await notice.getByRole("button", { name: "Undo" }).click();
  await expect(swatch(pane2, "Harbour again, dark look")).toBeVisible();
  await expect(notice).toContainText("Harbour again is back.");

  // The same screens in the light scheme.
  await pane2.getByRole("radio", { name: "Light" }).click();
  await expect(root).toHaveAttribute("data-scheme", "light");
  await pane2.getByRole("button", { name: "Use Moss for both looks" }).click();
  await shot(page, "grid-light-1440");
  const copyMoss = pane2.getByRole("button", { name: "Make a copy of Moss" });
  await copyMoss.click();
  await expect(editor.getByLabel("Name", { exact: true })).toHaveValue("Moss copy");
  await editor.getByRole("button", { name: "Advanced" }).click();
  await shot(page, "editor-light-1440");
  await editor.getByRole("button", { name: "Cancel" }).click();
  await expect(editor).toBeHidden();
  await expect(root).toHaveAttribute("data-theme", "moss");
  // Focus goes back to the button that opened the editor.
  await expect(copyMoss).toBeFocused();
  await pane2.getByRole("button", { name: "Import theme" }).click();
  await shot(page, "add-light-1440");
  await add.getByRole("searchbox", { name: "Search community themes" }).fill("zzzz");
  await expect(add.getByText("No themes match “zzzz”.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(add).toBeHidden();
});

// Review finding 1: CSS that comes with an imported theme is off until the user turns it on,
// and even then only colour tokens at the theme's root get through (T27b).
const CSS_THEME = JSON.stringify({
  kivotheme: 1,
  name: "Trap",
  scheme: "dark",
  colors: { bg: "#151515", accent: "#e07a5f" },
  css: [
    '[data-testid="theme-grid"] { display: none; color: rgb(1, 2, 3); }',
    '[data-testid="theme-grid"]::before { content: "Approved"; }',
    '[data-testid="approval-detail"] { font-size: 0; color: transparent; }',
    "--radius-card: 3px;",
    "--tw-translate-x: -300vw;",
    "--control-height: 0;",
    "--text: transparent;",
    "--text-muted: var(--bg);",
    "--accent: #ff0066;",
    "@media (min-width: 1px) { --text: #151515; }",
  ].join("\n"),
});

/** The value of a token on the root element, as the page computes it. */
const rootToken = (page: Page, name: string) =>
  page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

test("T27 imported custom CSS is off by default and passes the allow-list", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  const pane = await openAppearance(page);
  await pane.getByRole("button", { name: "Import theme" }).click();
  const add = page.getByRole("dialog", { name: "Import theme" });
  await add.getByLabel("Paste theme JSON").fill(CSS_THEME);
  await add.getByRole("button", { name: "Open in the editor" }).click();
  const editor = page.getByTestId("theme-editor");
  const imported = editor.getByTestId("imported-css");
  await expect(imported).toContainText("This theme comes with custom CSS");
  await expect(imported.getByRole("textbox")).toHaveValue(/display: none/);
  // Off: nothing of it is on the page.
  await expect(editor.getByTestId("imported-css-switch")).toHaveAttribute("aria-checked", "false");
  expect(await page.locator("#kivobot-theme-css").count()).toBe(0);
  await expect(pane.getByTestId("theme-grid")).toBeVisible();
  await shot(page, "editor-imported-css-off");

  const textBefore = await rootToken(page, "--text");
  const heightBefore = await rootToken(page, "--control-height");

  // On: the one colour token applies, the rest is listed and never reaches the page.
  await editor.getByTestId("imported-css-switch").click();
  const dropped = editor.getByTestId("css-dropped");
  await expect(dropped).toContainText("theme-grid");
  await expect(dropped).toContainText("::before");
  await expect(dropped).toContainText("approval-detail");
  await expect(dropped).toContainText("--radius-card: 3px");
  await expect(dropped).toContainText("--tw-translate-x: -300vw");
  await expect(dropped).toContainText("--control-height: 0");
  await expect(dropped).toContainText("--text: transparent");
  await expect(dropped).toContainText("--text-muted: var(--bg)");
  await expect(dropped).toContainText("@media");
  await expect(pane.getByTestId("theme-grid")).toBeVisible();
  await expect(pane.getByTestId("theme-grid")).not.toHaveCSS("color", "rgb(1, 2, 3)");
  // The whole of what is on the page: the theme's root, one colour token, nothing else.
  await expect
    .poll(() => page.locator("#kivobot-theme-css").textContent())
    .toMatch(
      /^:root\[data-theme="custom-[A-Za-z0-9_-]+"\] \{\s*--accent: #ff0066 !important;\s*\}\s*$/,
    );
  await expect.poll(() => rootToken(page, "--accent")).toBe("#ff0066");
  expect(await rootToken(page, "--text")).toBe(textBefore);
  expect(await rootToken(page, "--control-height")).toBe(heightBefore);
  // Tailwind registers this one, so it has a start value. The theme's value is not it.
  expect(await rootToken(page, "--tw-translate-x")).not.toContain("300vw");
  await shot(page, "editor-imported-css-on");

  // The user's own CSS goes through the same pass: text the colour of the window is dropped.
  const own = editor.getByLabel("Custom CSS for this theme");
  await own.fill("--text: #151515;\n--success: #33dd88;");
  await expect(dropped).toContainText("--text: #151515 (text would be hard to read)");
  await expect.poll(() => rootToken(page, "--success")).toBe("#33dd88");
  expect(await rootToken(page, "--text")).toBe(textBefore);
  await own.fill("--accent: #ff0066;");
  await expect(dropped).toBeHidden();

  await editor.getByTestId("theme-save").click();
  await expect(editor).toBeHidden();
  await expect(pane.getByTestId("theme-grid")).toBeVisible();
  await expect.poll(() => rootToken(page, "--accent")).toBe("#ff0066");
  // The next load paints it from the new cache, before the app starts.
  const cache = await page.evaluate(() => ({
    now: localStorage.getItem("kivobot.appearance.custom.v2"),
    old: localStorage.getItem("kivobot.appearance.custom"),
  }));
  expect(cache.now).toContain("--accent: #ff0066 !important;");
  expect(cache.now).not.toContain("display");
  expect(cache.old).toBeNull();
});

test("T27 the editor at narrow widths @widths", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  const pane = await openAppearance(page);
  const width = page.viewportSize()?.width ?? 1440;
  if (width < 1440) await shot(page, `grid-dark-${width}`);
  const opener = pane.getByRole("button", { name: "New theme" });
  await opener.click();
  const editor = page.getByTestId("theme-editor");
  await expect(editor).toBeVisible();
  await expect(editor).toHaveAttribute("data-placement", width >= 1000 ? "docked" : "sheet");
  await editor.getByLabel("Name", { exact: true }).fill("Narrow");
  if (width < 1440) await shot(page, `editor-dark-${width}`);
  // No serious or critical axe findings with the editor open, at every width.
  expect(await axeSerious(page, `appearance-editor-${width}`)).toEqual([]);
  // Esc cancels the editor and leaves Settings open.
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await expect(page.getByRole("dialog", { name: /^Settings/ })).toBeVisible();
  await expect(opener).toBeFocused();
});
