import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { finishFirstRun, openSettings } from "./support/app";
import { axeSource, runAxe, summary } from "./support/axe";
import { TestDaemon } from "./support/daemon";

// T54: phone access. The Mac's page turns it on in Settings → Phone and shows a code and a
// QR code. A phone (a second browser at 390 px) opens the address from the QR code, checks
// the fingerprint, pairs, and uses the app. The Mac revokes it and the phone is back at the
// pairing page. The phone listener runs in test mode: HTTPS on 127.0.0.1 only, on a free
// port. No local network or public address is bound.

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t54");
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

function settingsDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: /^Settings/ });
}

async function openPane(page: Page, id: string): Promise<Locator> {
  const dialog = settingsDialog(page);
  if (!(await dialog.isVisible())) await openSettings(page);
  await expect(dialog).toBeVisible();
  await dialog.getByTestId(`settings-nav-${id}`).click();
  return dialog;
}

async function useScheme(page: Page, scheme: "dark" | "light"): Promise<void> {
  const dialog = await openPane(page, "appearance");
  await dialog.getByRole("radio", { name: scheme === "light" ? "Light" : "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme);
}

async function phonePage(browser: Browser, scheme: "dark" | "light") {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    userAgent: IPHONE_UA,
    colorScheme: scheme,
    // The listener's certificate is self-signed: the person accepts the warning once.
    ignoreHTTPSErrors: true,
  });
  return { context, page: await context.newPage() };
}

/** axe on the whole page, with no violations allowed. Results go to .artifacts/t54/axe/. */
async function axe(page: Page, name: string): Promise<void> {
  if (axeSource() === null) return;
  const violations = await runAxe(page, `${SHOTS}/axe`, name);
  expect(violations, `axe on ${name}: ${summary(violations)}`).toEqual([]);
}

async function noSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("phone access: turn on, pair a 390 px phone, use it, revoke it, turn off", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one Mac page and one 390 px phone");
  mkdirSync(SHOTS, { recursive: true });
  const daemon = new TestDaemon({
    env: { KIVOBOT_PHONE_TEST_LOOPBACK: "1", KIVOBOT_PHONE_PORT: "0" },
  });
  await daemon.start();
  try {
    await finishFirstRun(page, daemon);

    // Off by default.
    let pane = await openPane(page, "phone");
    const toggle = pane.getByTestId("phone-enabled");
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(pane.getByText("No phones yet.")).toBeVisible();
    await expect(pane.getByTestId("phone-show-code")).toHaveCount(0);
    for (const scheme of ["dark", "light"] as const) {
      await useScheme(page, scheme);
      pane = await openPane(page, "phone");
      await expect(pane.getByTestId("phone-enabled")).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/settings-phone-off-${scheme}.png` });
      await axe(page, `settings-phone-off-${scheme}`);
    }

    // On: the address, the fingerprint, then a code with its QR code.
    await pane.getByTestId("phone-enabled").click();
    await expect(pane.getByTestId("phone-enabled")).toHaveAttribute("aria-checked", "true");
    const url = (await pane.getByTestId("phone-url").textContent()) ?? "";
    expect(url).toMatch(/^https:\/\/127\.0\.0\.1:\d+\/$/);
    const fingerprint = ((await pane.getByTestId("phone-fingerprint").textContent()) ?? "").trim();
    expect(fingerprint.replace(/\s/g, "")).toMatch(/^[0-9A-F]{64}$/);
    // The Mac says so in a banner that stays until it is dismissed.
    await expect(page.getByTestId("phone-alert-turned_on")).toContainText(
      "Phone access was turned on. Not you?",
    );
    // For the first 10 seconds no code can be shown: the Mac's own notice comes first.
    const showCode = pane.getByTestId("phone-show-code");
    await expect(showCode).toBeDisabled();
    await expect(pane.getByTestId("phone-code-wait")).toContainText(
      /Phone access was just turned on\. You can show a code in \d+ s\./,
    );
    await page.screenshot({ path: `${SHOTS}/settings-phone-on-wait-light.png` });
    await axe(page, "settings-phone-on-wait-light");
    await expect(showCode).toBeEnabled({ timeout: 15_000 });
    await expect(pane.getByTestId("phone-code-wait")).toHaveCount(0);
    await showCode.click();
    const code = ((await pane.getByTestId("phone-code").textContent()) ?? "").replace(/\s/g, "");
    expect(code).toMatch(/^\d{8}$/);
    await expect(pane.getByTestId("phone-code-ends")).toContainText(/Ends in [45]:\d\d/);
    const qr = pane.getByTestId("phone-qr");
    await expect(qr).toBeVisible();
    // What a camera reads from the QR code: the address with the code after #pair=.
    const link = (await qr.getAttribute("data-value")) ?? "";
    expect(link).toBe(`${url}#pair=${code}`);
    for (const scheme of ["light", "dark"] as const) {
      await useScheme(page, scheme);
      pane = await openPane(page, "phone");
      await expect(pane.getByTestId("phone-qr")).toBeVisible();
      await pane.getByTestId("phone-cancel-code").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/settings-phone-on-code-${scheme}.png` });
      await axe(page, `settings-phone-on-code-${scheme}`);
    }

    // The phone opens the link. Before it pairs, it gets the pairing page, never the app.
    const phone = await phonePage(browser, "dark");
    await phone.page.goto(link);
    await expect(phone.page.getByTestId("phone-pair-page")).toBeVisible();
    await expect(phone.page.getByRole("heading", { name: "Pair this phone" })).toBeVisible();
    await expect(phone.page.getByTestId("phone-page-code")).toHaveValue(code);
    // The code left the address bar.
    expect(new URL(phone.page.url()).hash).toBe("");
    await expect(phone.page.getByTestId("phone-page-name")).toHaveValue("iPhone");
    const shown = (
      (await phone.page.getByTestId("phone-page-fingerprint").textContent()) ?? ""
    ).trim();
    expect(shown.replace(/\s/g, "")).toBe(fingerprint.replace(/\s/g, ""));
    await noSidewaysScroll(phone.page);
    await phone.page.screenshot({ path: `${SHOTS}/phone-pair-page-dark.png` });
    await axe(phone.page, "phone-pair-page-dark");
    const light = await phonePage(browser, "light");
    await light.page.goto(url);
    await expect(light.page.getByTestId("phone-pair-page")).toBeVisible();
    await expect(light.page.getByTestId("phone-page-code")).toHaveValue("");
    await light.page.screenshot({ path: `${SHOTS}/phone-pair-page-light.png` });
    await axe(light.page, "phone-pair-page-light");
    // A wrong code says so and does not pair.
    await light.page
      .getByTestId("phone-page-code")
      .fill(code === "00000000" ? "11111111" : "00000000");
    await light.page.getByTestId("phone-page-submit").click();
    await expect(light.page.getByTestId("phone-page-error")).toHaveText(
      "That code is not right, or it has ended. Check it on your Mac, or show a new one.",
    );
    // The page says its own numbers prove nothing, and where to check instead.
    await expect(light.page.getByText("These numbers prove nothing here")).toBeVisible();
    await light.page.screenshot({ path: `${SHOTS}/phone-pair-page-wrong-light.png` });
    await axe(light.page, "phone-pair-page-wrong-light");
    await light.context.close();

    // Pair. The phone gets the app at its 390 px layout.
    await phone.page.getByTestId("phone-page-name").fill("Test iPhone");
    await phone.page.getByTestId("phone-page-submit").click();
    await expect(phone.page.getByTestId("phone-pair-page")).toHaveCount(0);
    await expect(
      phone.page.getByRole("navigation", { name: "Bots" }).getByRole("button", { name: /^Kivo,/ }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(phone.page.getByRole("navigation", { name: "Sections" })).toBeVisible();
    await noSidewaysScroll(phone.page);
    await phone.page.waitForTimeout(600);
    await phone.page.screenshot({
      path: `${SHOTS}/phone-app-roster-dark.png`,
      animations: "disabled",
    });
    // The cookie the phone holds.
    const cookies = await phone.context.cookies();
    const cookie = cookies.find((c) => c.name === "__Host-kivobot_phone");
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Strict", path: "/" });

    // The Mac lists the phone as connected. The code is used up.
    pane = await openPane(page, "phone");
    const devices = pane.getByTestId("phone-devices");
    await expect(devices.getByText("Test iPhone")).toBeVisible();
    await expect(devices.getByText("Connected")).toBeVisible({ timeout: 5_000 });
    await expect(pane.getByTestId("phone-code")).toHaveCount(0);
    for (const scheme of ["dark", "light"] as const) {
      await useScheme(page, scheme);
      pane = await openPane(page, "phone");
      await expect(pane.getByTestId("phone-devices").getByText("Connected")).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/settings-phone-devices-${scheme}.png` });
      await axe(page, `settings-phone-devices-${scheme}`);
    }

    // The Mac's banner names the phone that paired, with Revoke. It stays over a reload.
    await page.keyboard.press("Escape");
    await expect(settingsDialog(page)).toBeHidden();
    const alerts = page.getByTestId("phone-alerts");
    await expect(alerts.getByTestId("phone-alert-paired")).toContainText(
      "A phone was paired: Test iPhone. Not you?",
    );
    await expect(alerts.getByRole("button", { name: "Revoke Test iPhone" })).toBeVisible();
    await expect(alerts.getByRole("button", { name: "Turn off phone access" })).toBeVisible();
    for (const scheme of ["dark", "light"] as const) {
      await useScheme(page, scheme);
      await page.keyboard.press("Escape");
      await expect(settingsDialog(page)).toBeHidden();
      await expect(alerts.getByTestId("phone-alert-paired")).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/mac-phone-alerts-${scheme}.png` });
      await axe(page, `mac-phone-alerts-${scheme}`);
    }
    // Dismissing the "turned on" alert leaves the other one.
    await alerts
      .getByTestId("phone-alert-turned_on")
      .getByRole("button", { name: "Dismiss: Phone access was turned on." })
      .click();
    await expect(alerts.getByTestId("phone-alert-turned_on")).toHaveCount(0);
    await expect(alerts.getByTestId("phone-alert-paired")).toBeVisible();

    // Limited to cards: the phone's page loads again with the cards view of the app. It
    // gets no provider, no settings, and no chat text.
    // Every frame the phone's page gets from here on, over each socket it opens.
    const frames: string[] = [];
    phone.page.on("websocket", (ws) => {
      ws.on("framereceived", (f) => frames.push(String(f.payload)));
    });
    pane = await openPane(page, "phone");
    await pane.getByRole("combobox", { name: "What Test iPhone can do" }).click();
    await page.getByRole("option", { name: "Read and answer cards" }).click();
    const snapshotFrame = () => frames.find((f) => f.includes('"bots"')) ?? "";
    await expect.poll(snapshotFrame, { timeout: 15_000 }).not.toBe("");
    const snapshot = JSON.parse(snapshotFrame()) as {
      r: {
        connections: unknown[];
        bots: Array<{ instructions: string | null; workspacePath: string }>;
      };
    };
    expect(snapshot.r.connections).toEqual([]);
    expect(snapshot.r.bots.length).toBeGreaterThan(0);
    for (const b of snapshot.r.bots) {
      expect(b).toMatchObject({ instructions: null, workspacePath: "-" });
    }
    await expect(
      phone.page.getByRole("navigation", { name: "Bots" }).getByRole("button", { name: /^Kivo/ }),
    ).toBeVisible({ timeout: 15_000 });
    await noSidewaysScroll(phone.page);
    await phone.page.waitForTimeout(600);
    await phone.page.screenshot({
      path: `${SHOTS}/phone-cards-roster-dark.png`,
      animations: "disabled",
    });

    // Revoke: the phone's socket closes at once and the phone is back at the pairing page.
    await pane.getByRole("button", { name: "Revoke Test iPhone" }).click();
    await expect(pane.getByText("No phones yet.")).toBeVisible();
    // Its alert goes with it.
    await expect(page.getByTestId("phone-alerts")).toHaveCount(0, { timeout: 10_000 });
    await expect(phone.page.getByTestId("phone-pair-page")).toBeVisible({ timeout: 15_000 });
    await expect(phone.page.getByTestId("phone-revoked")).toBeVisible();
    await phone.page.screenshot({ path: `${SHOTS}/phone-pair-page-revoked-dark.png` });

    // Off: the listener closes.
    await pane.getByTestId("phone-enabled").click();
    await expect(pane.getByTestId("phone-enabled")).toHaveAttribute("aria-checked", "false");
    await expect(pane.getByTestId("phone-url")).toHaveCount(0);
    const gone = await phone.page.request.get(`${url}healthz`).then(
      () => "answered",
      () => "closed",
    );
    expect(gone).toBe("closed");
    await phone.context.close();
  } finally {
    await daemon.dispose();
  }
});
