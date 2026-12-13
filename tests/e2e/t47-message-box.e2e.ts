import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import {
  composer,
  createBot,
  finishFirstRun,
  isNarrow,
  openBot,
  openSettings,
} from "./support/app";
import { expect, test } from "./support/fixtures";

// T47 (UI round 3): the message box. It grows with the text and scrolls past 40 % of the
// window; a long paste becomes a chip that opens, edits, goes into the message, or leaves;
// a message over 100,000 characters cannot be sent and its paste can be attached as a file;
// Attach, Snapshot, the model pill and Send sit in one tool row in Tab order; a draft
// survives a reload; a group chat's box looks and grows the same way. Screenshots in
// .artifacts/t47/.

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t47");

async function shot(page: Page, name: string, target?: Locator): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(200);
  const path = join(SHOTS, `${name}.png`);
  if (target) await target.screenshot({ path, animations: "disabled" });
  else await page.screenshot({ path, animations: "disabled" });
}

const box = (page: Page) => page.getByTestId("message-box").first();

/** Pastes plain text into the message box the way the browser does. True when it went in. */
async function paste(page: Page, text: string): Promise<boolean> {
  return composer(page, "Kivo").evaluate((el, value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    const event = new ClipboardEvent("paste", {
      clipboardData: data,
      bubbles: true,
      cancelable: true,
    });
    return el.dispatchEvent(event);
  }, text);
}

/** The text area's height, its full height, and where it is scrolled to. */
async function metrics(area: Locator) {
  return area.evaluate((el) => {
    const t = el as HTMLTextAreaElement;
    const style = getComputedStyle(t);
    return {
      height: t.getBoundingClientRect().height,
      scrollHeight: t.scrollHeight,
      clientHeight: t.clientHeight,
      scrollTop: t.scrollTop,
      overflowY: style.overflowY,
      line: Number.parseFloat(style.lineHeight),
      padding: Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom),
      viewport: window.innerHeight,
      scrollbarWidth: style.getPropertyValue("scrollbar-width"),
    };
  });
}

/** Every chat.send the page sends, as the daemon gets it. */
function watchSends(page: Page): Array<{ text: string }> {
  const sent: Array<{ text: string }> = [];
  page.on("websocket", (ws) => {
    ws.on("framesent", (frame) => {
      const raw = typeof frame.payload === "string" ? frame.payload : frame.payload.toString();
      try {
        const msg = JSON.parse(raw) as { m?: string; p?: { text?: string } };
        if (msg.m === "chat.send" && typeof msg.p?.text === "string")
          sent.push({ text: msg.p.text });
      } catch {
        // Not JSON: not a request.
      }
    });
  });
  return sent;
}

async function useLook(page: Page, scheme: "light" | "dark", theme?: string): Promise<void> {
  const back = page.getByRole("button", { name: "Back to your bots" });
  if (isNarrow(page) && (await back.isVisible())) await back.click();
  await openSettings(page);
  const dialog = page.getByRole("dialog", { name: /^Settings/ });
  await dialog.getByTestId("settings-nav-appearance").click();
  await dialog.getByRole("radio", { name: scheme === "light" ? "Light" : "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme);
  if (theme) {
    const swatch = dialog.getByRole("button", { name: new RegExp(`^${theme}, ${scheme} look`) });
    await swatch.click();
    await expect(swatch).toHaveAttribute("aria-pressed", "true");
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

test("grows from one line, scrolls past 40 % of the window, keeps the last line in view", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  const area = composer(page, "Kivo");
  await useLook(page, "light");
  await openBot(page, "Kivo");
  await shot(page, "empty-light");
  await shot(page, "w1440-light");
  await useLook(page, "dark");
  await openBot(page, "Kivo");
  await shot(page, "empty-dark");
  await shot(page, "w1440");

  // The placeholder names the keys on a pointer device.
  await expect(area).toHaveAttribute(
    "placeholder",
    "Message Kivo · Enter to send, Shift+Enter for a new line",
  );

  const one = await metrics(area);
  expect(Math.abs(one.height - (one.line + one.padding))).toBeLessThan(2);
  expect(one.overflowY).toBe("hidden");

  // Five lines: five lines tall, no scrolling.
  await area.click();
  await area.pressSequentially("one");
  for (const word of ["two", "three", "four", "five"]) {
    await area.press("Shift+Enter");
    await area.pressSequentially(word);
  }
  const five = await metrics(area);
  expect(Math.abs(five.height - (5 * five.line + five.padding))).toBeLessThan(2);
  expect(five.overflowY).toBe("hidden");
  await shot(page, "five-lines");

  // Thirty lines: capped at 40 % of the window, scrolling inside, the last line in view.
  for (let i = 6; i <= 30; i++) {
    await area.press("Shift+Enter");
    await area.pressSequentially(`line ${i}`);
  }
  const capped = await metrics(area);
  const cap = Math.max(capped.viewport * 0.4, 6 * capped.line + capped.padding);
  expect(Math.abs(capped.height - cap)).toBeLessThan(2);
  expect(capped.overflowY).toBe("auto");
  expect(capped.scrollbarWidth).toBe("thin");
  expect(capped.scrollHeight).toBeGreaterThan(capped.clientHeight);
  expect(capped.scrollTop + capped.clientHeight).toBeGreaterThanOrEqual(capped.scrollHeight - 2);
  await shot(page, "capped-scroll");

  // Enter sends the whole message and the box goes back to one line.
  const sent = watchSends(page);
  await page.reload();
  await expect(area).toHaveValue(/line 30$/);
  await area.press("End");
  await area.press("ControlOrMeta+End");
  await area.press("Enter");
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]?.text.split("\n")).toHaveLength(30);
  await expect(area).toHaveValue("");
  const after = await metrics(area);
  expect(Math.abs(after.height - (after.line + after.padding))).toBeLessThan(2);
});

test("a long paste becomes a chip that opens, edits, goes into the message, and leaves", async ({
  page,
  daemon,
}) => {
  // Watch the socket from the start, before the page opens it.
  const sent = watchSends(page);
  await finishFirstRun(page, daemon);
  const area = composer(page, "Kivo");
  const chips = page.getByTestId("paste-chip");

  // 2,000 characters stay plain text; 2,001 make one chip.
  expect(await paste(page, "a".repeat(2000))).toBe(true);
  await expect(chips).toHaveCount(0);
  const long = `${"Line of pasted text, with  two spaces and a tab\t.\n".repeat(48)}end`;
  expect(long.length).toBeGreaterThan(2000);
  expect(await paste(page, long)).toBe(false);
  await expect(chips).toHaveCount(1);
  await expect(chips.first()).toContainText(
    `Pasted text · ${long.length.toLocaleString("en-US")} characters`,
  );
  await area.fill("Please read this");
  await shot(page, "paste-chip", box(page));

  // Click opens the text to read and edit. Cancel keeps it as it was.
  await chips.first().getByTestId("paste-chip-open").click();
  const dialog = page.getByRole("dialog", { name: "Pasted text" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("paste-edit")).toHaveValue(long);
  await shot(page, "paste-dialog");
  await dialog.getByTestId("paste-edit").fill(`${long}!`);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await chips.first().getByTestId("paste-chip-open").press("Enter");
  await expect(dialog.getByTestId("paste-edit")).toHaveValue(long);
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // A second paste; Send sends the typed text, then each paste in order, a blank line apart.
  const second = `${"b".repeat(2500)}\n\n  tail with spaces  `;
  expect(await paste(page, second)).toBe(false);
  await expect(chips).toHaveCount(2);
  await page.getByTestId("composer-send").click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]?.text).toBe(`Please read this\n\n${long}\n\n${second}`);
  await expect(chips).toHaveCount(0);

  // Save keeps an edit. Put in message moves the text to the caret. The cross removes it.
  expect(await paste(page, long)).toBe(false);
  await chips.first().getByTestId("paste-chip-open").click();
  await dialog.getByTestId("paste-edit").fill(`${"c".repeat(2100)}`);
  await dialog.getByTestId("paste-save").click();
  await expect(chips.first()).toContainText("2,100 characters");
  await area.fill("before after");
  await area.evaluate((el) => (el as HTMLTextAreaElement).setSelectionRange(7, 7));
  await chips.first().getByTestId("paste-chip-menu").click();
  await page.getByRole("menuitem", { name: "Put in message" }).click();
  await expect(chips).toHaveCount(0);
  await expect(area).toHaveValue(`before ${"c".repeat(2100)}after`);
  await expect(area).toBeFocused();
  await area.fill("");
  expect(await paste(page, long)).toBe(false);
  await chips.first().getByTestId("paste-chip-remove").click();
  await expect(chips).toHaveCount(0);

  // At most five chips; a sixth long paste is plain text again.
  for (let i = 0; i < 5; i++) expect(await paste(page, long)).toBe(false);
  await expect(chips).toHaveCount(5);
  expect(await paste(page, long)).toBe(true);
  await expect(chips).toHaveCount(5);
});

test("over 100,000 characters: Send says why, and the paste can go as a file", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  const send = page.getByTestId("composer-send");
  const huge = "x".repeat(100_001);
  expect(await paste(page, huge)).toBe(false);
  await expect(send).toHaveAttribute("aria-disabled", "true");
  const reason = "This message is over 100,000 characters. Attach the long text as a file instead.";
  await expect(page.getByTestId("composer-limit")).toHaveText(reason);
  await composer(page, "Kivo").press("Enter");
  await expect(page.getByTestId("paste-chip")).toHaveCount(1);

  // An upload that fails keeps the chip and says why.
  let refuse = true;
  await page.route("**/attachments/upload", (route) =>
    refuse
      ? route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ message: "The disk is full." }),
        })
      : route.continue(),
  );
  await page.getByTestId("paste-chip-menu").click();
  await page.getByRole("menuitem", { name: "Attach as a file" }).click();
  await expect(page.getByTestId("attachment-problems")).toContainText("The disk is full.");
  await expect(page.getByTestId("paste-chip")).toHaveCount(1);
  await expect(page.getByTestId("attachment-chip")).toHaveCount(0);
  await expect(page.getByTestId("composer-limit")).toHaveText(reason);
  await shot(page, "attach-failed-chip-kept", box(page));

  // The chip leaves once the file is attached, and focus goes to the text.
  refuse = false;
  await page.getByTestId("paste-chip-menu").click();
  await page.getByRole("menuitem", { name: "Attach as a file" }).click();
  const file = page.getByTestId("attachment-chip");
  await expect(file).toHaveAttribute("data-status", "ready");
  await expect(file).toContainText("pasted-text.txt");
  await expect(page.getByTestId("paste-chip")).toHaveCount(0);
  await expect(composer(page, "Kivo")).toBeFocused();
  await expect(send).not.toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("composer-limit")).toHaveCount(0);
});

test("paste chips: numbered names, where focus goes, and Esc asks before an edit is lost", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  const area = composer(page, "Kivo");
  const chips = page.getByTestId("paste-chip");
  const long = "z".repeat(2100);
  const button = (name: string) => page.getByRole("button", { name, exact: true });

  // A paste that becomes a chip takes the place of the selected text.
  await area.fill("keep REPLACED keep");
  await area.evaluate((el) => (el as HTMLTextAreaElement).setSelectionRange(5, 13));
  expect(await paste(page, long)).toBe(false);
  await expect(area).toHaveValue("keep  keep");
  expect(await paste(page, long)).toBe(false);
  expect(await paste(page, long)).toBe(false);
  await expect(chips).toHaveCount(3);
  await expect(button("More for paste 2")).toBeVisible();
  await expect(button("Remove paste 3")).toBeVisible();

  // Remove by keyboard: focus goes to the chip that takes its place, or the last chip.
  await button("Remove paste 2").focus();
  await page.keyboard.press("Enter");
  await expect(chips).toHaveCount(2);
  await expect(chips.nth(1).getByTestId("paste-chip-open")).toBeFocused();
  await button("Remove paste 2").focus();
  await page.keyboard.press("Enter");
  await expect(chips).toHaveCount(1);
  await expect(chips.first().getByTestId("paste-chip-open")).toBeFocused();

  // A menu closed with Esc gives focus back to its button.
  await button("More for paste 1").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu", { name: "More for paste 1" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button("More for paste 1")).toBeFocused();

  // Esc with an unsaved edit asks first. Keep editing goes back to the text.
  await chips.first().getByTestId("paste-chip-open").click();
  const dialog = page.getByRole("dialog", { name: "Pasted text" });
  await dialog.getByTestId("paste-edit").fill("an edit not saved yet");
  await page.keyboard.press("Escape");
  await expect(dialog.getByTestId("paste-discard-ask")).toHaveText("Discard changes?");
  await expect(dialog.getByRole("button", { name: "Keep editing" })).toBeFocused();
  await shot(page, "paste-discard-ask");
  await page.keyboard.press("Enter");
  await expect(dialog.getByTestId("paste-edit")).toBeFocused();
  await expect(dialog.getByTestId("paste-edit")).toHaveValue("an edit not saved yet");
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Discard changes" }).click();
  await expect(dialog).toBeHidden();
  await expect(chips.first()).toContainText("2,100 characters");

  // Esc with no edit closes at once.
  await chips.first().getByTestId("paste-chip-open").click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // When the last chip leaves, focus goes to the text.
  await button("Remove paste 1").focus();
  await page.keyboard.press("Enter");
  await expect(chips).toHaveCount(0);
  await expect(area).toBeFocused();
});

test("two tabs share drafts, and a sent draft does not come back", async ({
  page,
  daemon,
  context,
}) => {
  await finishFirstRun(page, daemon);
  const other = await context.newPage();
  await other.goto("/");
  await expect(composer(other, "Kivo")).toBeVisible();

  // What one tab types reaches the other, both ways.
  await composer(page, "Kivo").fill("typed in the first tab");
  await expect(composer(other, "Kivo")).toHaveValue("typed in the first tab");
  await composer(other, "Kivo").fill("changed in the second tab");
  await expect(composer(page, "Kivo")).toHaveValue("changed in the second tab");

  // Sent from the first tab: the second tab's box empties too.
  await composer(page, "Kivo").press("Enter");
  await expect(composer(page, "Kivo")).toHaveValue("");
  await expect(composer(other, "Kivo")).toHaveValue("");
  // The second tab writes its copy as it goes away. The sent words stay gone.
  await other.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await other.close();
  await page.reload();
  await expect(composer(page, "Kivo")).toBeVisible();
  await expect(composer(page, "Kivo")).toHaveValue("");
});

test("a narrower window wraps the text again, and the box grows to fit", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  const area = composer(page, "Kivo");
  await area.fill("word ".repeat(120).trim());
  const wide = await metrics(area);
  expect(wide.overflowY).toBe("hidden");
  // Only the width changes, so only the text area's own size says to measure again.
  await page.setViewportSize({ width: 880, height: 900 });
  await expect
    .poll(async () => {
      const now = await metrics(area);
      return now.height > wide.height && now.scrollHeight <= now.clientHeight + 1;
    })
    .toBe(true);
});

test("keyboard only: Attach, Snapshot, the model pill, then Send; the picker opens upward", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  const area = composer(page, "Kivo");
  await area.focus();
  await area.fill("Hello");
  const order = ["attach-files", "snapshot-window", "model-picker", "composer-send"];
  const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
  for (const id of mac ? order : order.filter((o) => o !== "snapshot-window")) {
    await page.keyboard.press("Tab");
    await expect(page.getByTestId(id)).toBeFocused();
  }
  // The focus border: 2 px of accent inside the box while the text has focus.
  await area.focus();
  const border = await box(page).evaluate((el) => {
    const s = getComputedStyle(el);
    return { width: s.borderTopWidth, shadow: s.boxShadow };
  });
  expect(border.width).toBe("1px");
  expect(border.shadow).toContain("inset");

  // The pill opens the picker above itself.
  const pill = page.getByTestId("model-picker");
  await pill.focus();
  await page.keyboard.press("Enter");
  const panel = page.getByTestId("model-picker-panel");
  await expect(panel).toBeVisible();
  const pillBox = await pill.boundingBox();
  const panelBox = await panel.boundingBox();
  expect((panelBox?.y ?? 0) + (panelBox?.height ?? 0)).toBeLessThanOrEqual((pillBox?.y ?? 0) + 1);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(pill).toBeFocused();

  // Nothing sits above the box: the pill is inside the tool row.
  await expect(page.getByTestId("message-tools").getByTestId("model-picker")).toBeVisible();
});

test("a draft for each of two bots survives a reload", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await createBot(page, { name: "Penny", runsOn: "Mock A" });
  await composer(page, "Penny").fill("Penny's draft\nsecond line");
  await openBot(page, "Kivo");
  await composer(page, "Kivo").fill("Kivo's draft");
  expect(await paste(page, "p".repeat(3000))).toBe(false);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(composer(page, "Kivo")).toHaveValue("Kivo's draft");
  await expect(page.getByTestId("paste-chip")).toContainText("3,000 characters");
  await openBot(page, "Penny");
  await expect(composer(page, "Penny")).toHaveValue("Penny's draft\nsecond line");

  // A sent message clears its draft, also after a reload.
  await composer(page, "Penny").press("Enter");
  await expect(composer(page, "Penny")).toHaveValue("");
  await page.waitForTimeout(400);
  await page.reload();
  await openBot(page, "Penny");
  await expect(composer(page, "Penny")).toHaveValue("");
});

test("the group chat's box looks and grows the same way", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await createBot(page, { name: "Scout", runsOn: "Mock B" });
  await page.getByTestId("new-group").click();
  const dialog = page.getByRole("dialog", { name: "New group" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Launch team");
  for (const bot of ["Kivo", "Scout"]) {
    const row = dialog.getByTestId("group-member-option").filter({ hasText: bot });
    await row.click();
  }
  await dialog.getByRole("button", { name: "Create group" }).click();
  const area = page.getByRole("textbox", { name: "Chat in Launch team" });
  await expect(area).toBeVisible();
  await expect(page.getByTestId("message-tools").getByTestId("group-send")).toBeVisible();
  const one = await metrics(area);
  expect(Math.abs(one.height - (one.line + one.padding))).toBeLessThan(2);
  await area.fill(Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n"));
  const capped = await metrics(area);
  const cap = Math.max(capped.viewport * 0.4, 6 * capped.line + capped.padding);
  expect(Math.abs(capped.height - cap)).toBeLessThan(2);
  expect(capped.overflowY).toBe("auto");
  await shot(page, "group-capped");
});

test("the focus border in every theme, light and dark", async ({ page, daemon }) => {
  test.setTimeout(180_000);
  await finishFirstRun(page, daemon);
  for (const scheme of ["light", "dark"] as const) {
    for (const theme of ["Kivo", "Graphite", "Moss", "Canyon", "Orchid", "Paper"]) {
      await useLook(page, scheme, theme);
      await composer(page, "Kivo").focus();
      await expect(box(page)).toHaveCSS("border-top-color", /rgb/);
      await shot(page, `focus-border-${theme.toLowerCase()}-${scheme}`, box(page));
    }
  }
});

test("at 1000 px the box fits the column", async ({ page, daemon }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await finishFirstRun(page, daemon);
  await composer(page, "Kivo").fill("A short message at 1000 px");
  await shot(page, "w1000");
  await useLook(page, "light");
  await openBot(page, "Kivo");
  await shot(page, "w1000-light");
});

test.describe("390 px on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("one tool row, 44 px targets, a short pill, the short placeholder", async ({
    page,
    daemon,
  }) => {
    await finishFirstRun(page, daemon);
    const area = composer(page, "Kivo");
    await expect(area).toHaveAttribute("placeholder", "Message Kivo");
    const row = page.getByTestId("message-tools");
    const ids = ["attach-files", "model-picker", "composer-send"];
    const boxes = [];
    for (const id of ids) {
      const b = await row.getByTestId(id).boundingBox();
      expect(b).not.toBeNull();
      boxes.push(b as { x: number; y: number; width: number; height: number });
    }
    for (const b of boxes) expect(b.height).toBeGreaterThanOrEqual(44);
    // Nothing wraps: every control has its middle on the same line.
    const middles = boxes.map((b) => b.y + b.height / 2);
    for (const m of middles) expect(Math.abs(m - (middles[0] ?? 0))).toBeLessThan(2);
    const label = row.getByTestId("model-picker").locator("span.truncate");
    expect((await label.boundingBox())?.width ?? 0).toBeLessThanOrEqual(96);
    await area.fill("A message on a phone");
    await shot(page, "w390");
    await useLook(page, "light");
    await openBot(page, "Kivo");
    await shot(page, "w390-light");
  });

  test("paste chips stay in one row that scrolls sideways", async ({ page, daemon }) => {
    await finishFirstRun(page, daemon);
    for (let i = 0; i < 4; i++) expect(await paste(page, "p".repeat(2100 + i))).toBe(false);
    const chips = page.getByTestId("paste-chip");
    await expect(chips).toHaveCount(4);
    const tops = await chips.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
    for (const top of tops) expect(Math.abs(top - (tops[0] ?? 0))).toBeLessThan(1);
    const row = page.getByRole("list", { name: "Pasted text" });
    const size = await row.evaluate((el) => ({
      scroll: el.scrollWidth,
      client: el.clientWidth,
      overflowX: getComputedStyle(el).overflowX,
    }));
    expect(size.overflowX).toBe("auto");
    expect(size.scroll).toBeGreaterThan(size.client);
    // The page itself does not scroll sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await chips.last().scrollIntoViewIfNeeded();
    await expect(page.getByRole("button", { name: "Remove paste 4" })).toBeInViewport();
    await shot(page, "w390-paste-chips", box(page));
  });
});
