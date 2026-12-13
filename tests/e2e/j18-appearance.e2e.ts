import { endShot, finishFirstRun, openSettings } from "./support/app";
import { expect, test } from "./support/fixtures";

// J18, master plan 5.1: in Settings, Appearance, the user picks a colour scheme and a theme,
// moves the contrast slider, and sets a font size. Each change shows at once and is still
// there after a reload.

test("J18 a scheme, theme, contrast, and font change survives a reload", async ({
  page,
  daemon,
}, testInfo) => {
  await finishFirstRun(page, daemon);
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-scheme", "dark");
  await expect(root).toHaveAttribute("data-theme", "kivo");
  const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

  await openSettings(page);
  const settings = page.getByRole("dialog", { name: /^Settings/ });
  await settings.getByRole("button", { name: "Appearance" }).first().click();
  const pane = settings.getByRole("region", { name: "Appearance" });

  await pane.getByRole("radio", { name: "Light" }).click();
  await expect(root).toHaveAttribute("data-scheme", "light");
  await pane.getByRole("button", { name: "Use Moss for both looks" }).click();
  await expect(root).toHaveAttribute("data-theme", "moss");
  const lightBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(lightBg).not.toBe(darkBg);

  const contrast = pane.getByRole("slider", { name: "Contrast" });
  await contrast.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  const contrastValue = await contrast.getAttribute("aria-valuenow");
  expect(Number(contrastValue)).toBeGreaterThan(100);

  await pane.getByRole("combobox", { name: "Interface size" }).click();
  await page.getByRole("option", { name: "16 px" }).click();
  await expect(pane.getByRole("combobox", { name: "Interface size" })).toHaveText(/16 px/);
  await endShot(page, testInfo, "j18-appearance-changed");

  // Give the save a moment to reach the daemon, then reload.
  await page.waitForTimeout(800);
  await page.reload();
  await expect(root).toHaveAttribute("data-scheme", "light");
  await expect(root).toHaveAttribute("data-theme", "moss");
  await openSettings(page);
  await page
    .getByRole("dialog", { name: /^Settings/ })
    .getByRole("button", { name: "Appearance" })
    .first()
    .click();
  const after = page.getByRole("region", { name: "Appearance" });
  await expect(after.getByRole("radio", { name: "Light" })).toBeChecked();
  await expect(after.getByRole("button", { name: /^Moss, light look/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(after.getByRole("slider", { name: "Contrast" })).toHaveAttribute(
    "aria-valuenow",
    contrastValue ?? "",
  );
  await expect(after.getByRole("combobox", { name: "Interface size" })).toHaveText(/16 px/);
  await endShot(page, testInfo, "j18-appearance-after-reload");
});
