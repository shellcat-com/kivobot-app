import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { composer, finishFirstRun, isNarrow, openBot, openSettings } from "./support/app";
import type { TestDaemon } from "./support/daemon";
import { expect, test } from "./support/fixtures";

// T22, the Apps screens (master plan 8.9, J21, and the Apps catalogue row of 5.2).
//
// Most tests use the Apps fixtures (`?fixtures=1&appsFixtures=force`, see
// apps/web/src/features/apps/data/fixtures.ts), so a test never signs in to a real service.
// Their catalogue: Linear and Notes connected, Stripe needing a new sign-in, Sentry failing
// its sign-in, and Notion not connected. One test drives the real gateway (T19) with a
// custom connector on the gateway's own fake servers, on this Mac only: one started by a
// command, and one over HTTP on 127.0.0.1 that asks for a token. No test signs in to a
// real service. The sign-in page flow (Connecting, then Connected) runs on the fixtures,
// because the gateway takes a sign-in page only at a public HTTPS address.
//
// Screenshots go to .artifacts/t22/.

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t22");
const FAKE_MCP_SERVER = resolve(
  import.meta.dirname,
  "../../packages/app-gateway/src/testing/fake-mcp-server.ts",
);
const FAKE_STDIO_SERVER = resolve(
  import.meta.dirname,
  "../../packages/app-gateway/src/testing/fake-stdio-server.ts",
);

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(300);
  const path = join(SHOTS, `${name}-${testInfo.project.name}.png`);
  await page.screenshot({ path, animations: "disabled" });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

/** The first run on the mock engine, then the page again with the Apps fixtures forced on. */
async function startWithFixtures(page: Page, daemon: TestDaemon): Promise<void> {
  await finishFirstRun(page, daemon);
  await page.goto("/?fixtures=1&appsFixtures=force");
  await expect(page.getByTestId("app-shell")).toBeVisible();
}

async function openAppsDialog(page: Page): Promise<Locator> {
  const back = page.getByRole("button", { name: "Back to your bots" });
  if (isNarrow(page) && (await back.isVisible())) await back.click();
  await page.getByTestId("open-apps").filter({ visible: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Apps" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("apps-list")).toBeVisible();
  return dialog;
}

async function width(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("not visible");
  return Math.round(box.width);
}

test("J21 connect Notion from the catalogue @widths", async ({ page, daemon }, testInfo) => {
  await startWithFixtures(page, daemon);
  const dialog = await openAppsDialog(page);
  const search = dialog.getByRole("searchbox", { name: "Search apps" });
  await expect(search).toBeFocused();
  for (const group of ["Connected", "This Mac", "Online"]) {
    await expect(dialog.getByRole("heading", { name: group, exact: true })).toBeVisible();
  }
  await expect(dialog.getByText("Not available yet (14)")).toBeVisible();
  await expect(dialog.getByTestId("app-button-linear")).toContainText("Connected");
  await shot(page, testInfo, "dialog-dark");

  // Search by name.
  await search.fill("notion");
  await expect(dialog.locator("[data-testid^='app-row-']")).toHaveCount(1);
  await dialog.getByTestId("app-open-notion").click();

  // The detail view says what bots can read and change before Connect.
  const detail = dialog.getByTestId("app-detail-notion");
  await expect(detail.getByRole("heading", { name: "Can read" })).toBeVisible();
  await expect(detail.getByRole("heading", { name: "Can change" })).toBeVisible();
  await expect(detail.getByText("Notion runs this server.")).toBeVisible();
  await expect(detail.getByTestId("app-host")).toHaveText("mcp.notion.com");

  const button = detail.getByTestId("app-button-notion");
  const start = await width(button);
  const signIn = page.context().waitForEvent("page");
  await button.click();
  // The app's own sign-in page opens in the browser (an address that never resolves in the
  // fixtures).
  const tab = await signIn;
  await tab.close();
  await expect(button).toHaveAttribute("data-state", "connecting");
  await expect(button).toContainText("Connecting");
  expect(await width(button)).toBe(start);
  await expect(detail.getByTestId("app-connecting")).toBeVisible();
  await expect(button).toHaveAttribute("data-state", "connected", { timeout: 10_000 });
  await expect(button).toContainText("Connected");
  expect(await width(button)).toBe(start);

  await dialog.getByTestId("apps-back").click();
  await expect(dialog.getByTestId("app-button-notion")).toHaveAttribute("data-state", "connected");
});

test("each button state, one width, Cancel, and a failure with Try again", async ({
  page,
  daemon,
}) => {
  await startWithFixtures(page, daemon);
  const dialog = await openAppsDialog(page);
  const connected = dialog.getByTestId("app-button-linear");
  const reconnect = dialog.getByTestId("app-button-stripe");
  const connect = dialog.getByTestId("app-button-sentry");
  await expect(connected).toHaveText("Connected");
  await expect(reconnect).toHaveText("Reconnect");
  await expect(connect).toHaveText("Connect");
  // The broken connection shows its reason in the row.
  await expect(dialog.getByTestId("app-row-stripe")).toContainText(
    "Stripe ends a sign-in after 14 days.",
  );
  const w = await width(connect);
  expect(await width(connected)).toBe(w);
  expect(await width(reconnect)).toBe(w);

  // Connect from a row opens the detail view, where the sign-in page can be opened again.
  await connect.click();
  const sentry = dialog.getByTestId("app-detail-sentry");
  await expect(sentry.getByRole("button", { name: "Open the sign-in page again" })).toBeVisible();
  await expect(connect).toHaveAttribute("data-state", "connecting");
  expect(await width(connect)).toBe(w);
  // The fixture sign-in for Sentry fails: the reason shows, and the button offers Try again.
  await expect(connect).toHaveText("Try again", { timeout: 10_000 });
  expect(await width(connect)).toBe(w);
  // The sign-in address is not kept once the app stops connecting.
  await expect(sentry.getByRole("button", { name: "Open the sign-in page again" })).toHaveCount(0);
  await dialog.getByTestId("apps-back").click();
  await expect(dialog.getByTestId("app-row-sentry")).toContainText(
    "Sentry's sign-in page did not answer.",
  );
  // A first connect that failed is not a connected app.
  await expect(dialog.getByTestId("apps-group-online").getByTestId("app-row-sentry")).toBeVisible();

  // Cancel while connecting returns to Connect.
  await dialog.getByTestId("app-button-trello").click();
  await expect(dialog.getByTestId("app-button-trello")).toHaveAttribute("data-state", "connecting");
  await dialog.getByTestId("app-cancel").click();
  await expect(dialog.getByTestId("app-button-trello")).toHaveAttribute("data-state", "connect");
  await page.waitForTimeout(3_000);
  await expect(dialog.getByTestId("app-button-trello")).toHaveAttribute("data-state", "connect");
});

test("send mail cannot be set to Always allow; levels change with the keyboard", async ({
  page,
  daemon,
}, testInfo) => {
  await startWithFixtures(page, daemon);
  const dialog = await openAppsDialog(page);
  // A Mac app's Connect opens the detail view first, with the macOS prompt explained.
  await dialog.getByTestId("app-button-mail").click();
  const detail = dialog.getByTestId("app-detail-mail");
  await expect(detail.getByTestId("app-mac-notice")).toContainText("usually Terminal");

  const send = detail.getByTestId("tool-send_mail");
  await expect(send.getByTestId("level-send_mail-always_allow")).toBeDisabled();
  await expect(send).toContainText("Sending mail or a message cannot be set to Always allow.");
  await expect(send.getByTestId("level-send_mail-ask_first")).toBeChecked();

  const draft = detail.getByTestId("level-draft_message-ask_first");
  await expect(draft).toBeChecked();
  await draft.focus();
  await page.keyboard.press("ArrowRight");
  await expect(detail.getByTestId("level-draft_message-blocked")).toBeChecked();
  await shot(page, testInfo, "detail-dark");

  await detail.getByTestId("app-button-mail").click();
  await expect(detail.getByTestId("app-button-mail")).toHaveAttribute("data-state", "connected");
  await expect(detail.getByTestId("app-mac-notice")).toHaveCount(0);
});

test("Disconnect asks once, names what stops working, and returns to Connect", async ({
  page,
  daemon,
}) => {
  await startWithFixtures(page, daemon);
  const dialog = await openAppsDialog(page);
  await dialog.getByTestId("app-open-linear").click();
  const detail = dialog.getByTestId("app-detail-linear");
  await expect(detail.getByRole("switch", { name: "Kivo may use Linear" })).toBeChecked();
  await detail.getByTestId("app-disconnect-button").click();
  const confirm = detail.getByTestId("app-disconnect-confirm");
  await expect(confirm).toContainText("Disconnect Linear?");
  await expect(confirm).toContainText("Bots can no longer read or change anything in Linear.");
  await expect(confirm).toContainText("These bots lose it at once: Kivo.");
  await confirm.getByRole("button", { name: "Disconnect" }).click();
  await expect(detail.getByTestId("app-button-linear")).toHaveAttribute("data-state", "connect");
  await expect(confirm).toHaveCount(0);
  await dialog.getByTestId("apps-back").click();
  await expect(dialog.getByTestId("app-button-linear")).toHaveText("Connect");
});

test("no match offers the custom connector; the token is never shown again", async ({
  page,
  daemon,
}, testInfo) => {
  await startWithFixtures(page, daemon);
  const dialog = await openAppsDialog(page);
  await dialog.getByRole("searchbox", { name: "Search apps" }).fill("team wiki");
  await expect(dialog.getByText("No apps match")).toBeVisible();
  await dialog.getByRole("button", { name: "Add a custom connector" }).click();

  const form = dialog.getByTestId("custom-form");
  await expect(form.getByTestId("custom-warning")).toContainText("Add only a server you trust.");
  await expect(form.getByLabel("Name")).toBeFocused();
  await shot(page, testInfo, "custom-dark");
  await form.getByLabel("Name").fill("Team wiki");
  await form.getByLabel("Web address", { exact: true }).fill("http://wiki.example.com/mcp");
  await form.getByLabel("Token (optional)").fill("secret-token-1234");
  await form.getByRole("button", { name: "Add connector" }).click();
  await expect(form.getByText("Use a full address that starts with https://")).toBeVisible();
  // A credential in the address is refused before anything is sent.
  for (const address of [
    "https://user:pass@wiki.example.com/mcp",
    "https://wiki.example.com/mcp?api_key=abc",
  ]) {
    await form.getByLabel("Web address", { exact: true }).fill(address);
    await form.getByRole("button", { name: "Add connector" }).click();
    await expect(
      form.getByText("Put the token in the token field, not in the address."),
    ).toBeVisible();
  }
  await form.getByLabel("Web address", { exact: true }).fill("https://wiki.example.com/mcp");
  await form.getByRole("button", { name: "Add connector" }).click();

  const detail = dialog.getByTestId("app-detail-custom-team-wiki");
  await expect(detail.getByTestId("app-host")).toHaveText("wiki.example.com");
  await expect(detail.getByText("You added this server.")).toBeVisible();
  expect(await page.content()).not.toContain("secret-token-1234");

  // The form starts empty again.
  await dialog.getByTestId("apps-back").click();
  await dialog.getByTestId("apps-add-custom").click();
  await expect(form.getByLabel("Token (optional)")).toHaveValue("");
  await dialog.getByTestId("apps-back").click();

  // Remove it, with a confirm step.
  await dialog.getByTestId("app-open-custom-team-wiki").click();
  await detail.getByTestId("app-remove-button").click();
  await detail.getByTestId("app-remove-confirm").getByRole("button", { name: "Remove" }).click();
  // Back on the list, the search "team wiki" matches nothing again.
  await expect(dialog.getByTestId("apps-empty")).toBeVisible();
  await expect(dialog.getByTestId("app-row-custom-team-wiki")).toHaveCount(0);
});

test("keyboard only: the palette, search, Enter, Escape", async ({ page, daemon }) => {
  await startWithFixtures(page, daemon);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Apps");
  await expect(page.getByRole("option", { name: /^Apps/ }).first()).toBeVisible();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Apps" });
  const search = dialog.getByRole("searchbox", { name: "Search apps" });
  await expect(search).toBeFocused();
  await expect(dialog.getByTestId("app-row-linear")).toBeVisible();
  await page.keyboard.type("linear");
  await page.keyboard.press("Enter");
  await expect(dialog.getByTestId("apps-back")).toBeFocused();
  await expect(dialog.getByTestId("app-detail-linear")).toBeVisible();
  // Connected is a word and a check, never a colour alone.
  await expect(dialog.getByTestId("app-button-linear")).toHaveAccessibleName(
    "Linear is connected. Open details",
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("the Connect card, the bot's Apps list, a broken app, and light screenshots", async ({
  page,
  daemon,
}, testInfo) => {
  test.skip(isNarrow(page), "Desktop only");
  await startWithFixtures(page, daemon);
  await openBot(page, "Kivo");
  await expect(composer(page, "Kivo")).toBeVisible();
  // T20's apps_request_connect is not merged: the fixture hook adds the same note.
  await page.waitForFunction(() => "__kivoAppsFixtures" in globalThis);
  await page.evaluate(() =>
    (
      globalThis as unknown as {
        __kivoAppsFixtures: { addConnectNote(bot: string, app: string, text: string): void };
      }
    ).__kivoAppsFixtures.addConnectNote("Kivo", "notion", "I need Notion to read the roadmap."),
  );
  const card = page.getByTestId("connect-card").filter({ has: page.getByText("Notion") });
  await expect(card.getByRole("heading", { name: /Kivo asks to use Notion/ })).toBeVisible();
  await expect(card.getByTestId("app-button-notion")).toHaveText("Connect");
  await shot(page, testInfo, "connect-card-dark");

  // A broken app the bot tried to use shows as a notice in its chat.
  await page.evaluate(() =>
    (
      globalThis as unknown as {
        __kivoAppsFixtures: { addConnectNote(bot: string, app: string, text: string): void };
      }
    ).__kivoAppsFixtures.addConnectNote("Kivo", "stripe", ""),
  );
  const broken = page.getByTestId("connect-card").filter({ has: page.getByText("Stripe") });
  await expect(broken.getByRole("heading", { name: /Stripe needs you/ })).toBeVisible();
  await expect(broken.getByTestId("app-button-stripe")).toHaveText("Reconnect");

  // The bot's details: a switch per connected app; the broken one is marked.
  await page.getByRole("button", { name: /Open details/ }).click();
  const panel = page.getByRole("complementary", { name: "Kivo's details" });
  const apps = panel.getByTestId("bot-apps");
  await expect(apps.getByRole("switch", { name: "Kivo may use Linear" })).toBeChecked();
  await expect(apps.getByTestId("bot-app-stripe")).toContainText("Needs sign-in");
  await apps.getByRole("switch", { name: "Kivo may use Linear" }).click();
  await expect(apps.getByRole("switch", { name: "Kivo may use Linear" })).not.toBeChecked();
  await shot(page, testInfo, "bot-apps-dark");
  await page
    .getByRole("button", { name: /Close details/ })
    .first()
    .click();

  // Connect from the card.
  const signIn = page.context().waitForEvent("page");
  await card.getByTestId("app-button-notion").click();
  await (await signIn).close();
  // The detail view opens, with the sign-in page at hand.
  const notionDetail = page.getByRole("dialog", { name: "Apps" }).getByTestId("app-detail-notion");
  await expect(notionDetail.getByTestId("app-connecting")).toBeVisible();
  await expect(card.getByTestId("app-button-notion")).toHaveText("Connected", { timeout: 10_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Apps" })).toHaveCount(0);

  // Light screenshots of the card, the dialog, a detail view, and the custom form.
  await openSettings(page);
  const settings = page.getByRole("dialog", { name: /^Settings/ });
  await settings.getByRole("button", { name: "Appearance" }).first().click();
  await settings
    .getByRole("region", { name: "Appearance" })
    .getByRole("radio", { name: "Light" })
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", "light");
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await shot(page, testInfo, "connect-card-light");

  const dialog = await openAppsDialog(page);
  await shot(page, testInfo, "dialog-light");
  await dialog.getByTestId("app-open-mail").click();
  await expect(dialog.getByTestId("tool-send_mail")).toBeVisible();
  await shot(page, testInfo, "detail-light");
  await dialog.getByTestId("apps-back").click();
  await dialog.getByTestId("apps-add-custom").click();
  await shot(page, testInfo, "custom-light");
});

test("catalogue states: empty, error row, needs permission, read only @widths", async ({
  page,
  daemon,
}, testInfo) => {
  await startWithFixtures(page, daemon);
  const dialog = await openAppsDialog(page);
  // Error: the row shows the reason and Reconnect.
  await expect(dialog.getByTestId("app-row-stripe")).toContainText("Stripe ends a sign-in");
  // Not available yet: closed, and each app gives its reason.
  await dialog.getByText("Not available yet (14)").click();
  await expect(dialog.getByTestId("app-row-slack")).toContainText("approved");
  // Empty search.
  await dialog.getByRole("searchbox", { name: "Search apps" }).fill("zzzz");
  await expect(dialog.getByTestId("apps-empty")).toContainText("No apps match");
  await shot(page, testInfo, "dialog-empty");
  // Needs permission: what the app can read and change, before Connect.
  await dialog.getByRole("searchbox", { name: "Search apps" }).fill("calendar");
  await dialog.getByTestId("app-open-calendar").click();
  await expect(dialog.getByTestId("app-mac-notice")).toBeVisible();
  await expect(dialog.getByTestId("tools-change")).toContainText("Delete an event");
  await shot(page, testInfo, "detail-mac");
  // Daemon unreachable: read only.
  await daemon.stop();
  await expect(dialog.getByTestId("app-button-calendar")).toHaveAttribute("aria-disabled", "true");
  await dialog.getByTestId("apps-back").click();
  await expect(dialog.getByText("Waiting for KivoBot to reconnect.").first()).toBeVisible();
  await shot(page, testInfo, "dialog-offline");
});

test("J21 on the real gateway: the catalogue, and a local connector by command", async ({
  page,
  daemon,
}, testInfo) => {
  await finishFirstRun(page, daemon);
  const dialog = await openAppsDialog(page);
  await expect(dialog.getByRole("heading", { name: "This Mac", exact: true })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Online", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Developer", exact: true })).toBeVisible();
  // The closed group gives the gateway's own reason.
  await dialog.getByText(/^Not available yet \(\d+\)$/).click();
  await expect(dialog.getByTestId("app-row-slack")).toContainText("Slack lets only apps it has");
  await shot(page, testInfo, "dialog-gateway");

  // Notion's detail before Connect. Nothing here signs in.
  const search = dialog.getByRole("searchbox", { name: "Search apps" });
  await search.fill("notion");
  await dialog.getByTestId("app-open-notion").click();
  await expect(dialog.getByTestId("app-host")).toHaveText(/notion\.com/);
  await expect(dialog.getByTestId("tools-after-connect")).toBeVisible();
  await expect(dialog.getByTestId("app-button-notion")).toHaveText("Connect");
  await dialog.getByTestId("apps-back").click();

  // A custom connector by command, on the gateway's fake stdio server.
  await search.fill("local echo");
  await dialog.getByRole("button", { name: "Add a custom connector" }).click();
  const form = dialog.getByTestId("custom-form");
  await form.getByLabel("Name").fill("Local echo");
  await form.getByRole("radio", { name: "A command on this Mac" }).check();
  await form.getByLabel("Command", { exact: true }).fill(`bun ${FAKE_STDIO_SERVER} modern`);
  await form.getByRole("button", { name: "Add connector" }).click();

  const detail = dialog.locator("[data-testid^='app-detail-custom']");
  await expect(detail).toBeVisible({ timeout: 15_000 });
  const button = detail.locator("[data-testid^='app-button-']");
  await expect(button).toHaveAttribute("data-state", "connected", { timeout: 15_000 });
  await expect(detail.getByTestId("tools-read")).toContainText("echo", { timeout: 15_000 });

  // A level saved on the gateway.
  const always = detail.getByTestId("level-echo-always_allow");
  await expect(always).toBeChecked();
  await always.focus();
  await page.keyboard.press("ArrowRight");
  await expect(detail.getByTestId("level-echo-ask_first")).toBeChecked();
  await shot(page, testInfo, "detail-gateway");

  await detail.getByTestId("app-disconnect-button").click();
  await detail
    .getByTestId("app-disconnect-confirm")
    .getByRole("button", { name: "Disconnect" })
    .click();
  await expect(button).toHaveAttribute("data-state", "connect");
  await detail.getByTestId("app-remove-button").click();
  await detail.getByTestId("app-remove-confirm").getByRole("button", { name: "Remove" }).click();
  await expect(dialog.getByTestId("apps-empty")).toBeVisible();
});

/**
 * The gateway's fake MCP server over HTTP on 127.0.0.1, asking for the bearer token
 * `t22-token`. It runs under Bun, so the test starts it as a child process.
 */
async function startTokenServer(): Promise<{ url: string; stop: () => void }> {
  const code = `
    import { startFakeMcpServer } from ${JSON.stringify(FAKE_MCP_SERVER)};
    const s = startFakeMcpServer({
      era: "modern",
      auth: { authorizationServer: "https://auth.example.com", valid: (t) => t === "t22-token" },
    });
    console.log("URL " + s.url);
    setInterval(() => {}, 60_000);
  `;
  const child: ChildProcess = spawn("bun", ["-e", code], { stdio: ["ignore", "pipe", "inherit"] });
  const url = await new Promise<string>((done, fail) => {
    let text = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      text += chunk.toString();
      const found = /URL (\S+)/.exec(text);
      if (found?.[1]) done(found[1]);
    });
    child.on("exit", (code) => fail(new Error(`fake server exited with ${code}`)));
  });
  return { url, stop: () => child.kill() };
}

test("a token connector on the real gateway: connected, then a refused token", async ({
  page,
  daemon,
}) => {
  const server = await startTokenServer();
  try {
    await finishFirstRun(page, daemon);
    const dialog = await openAppsDialog(page);
    const search = dialog.getByRole("searchbox", { name: "Search apps" });

    // The right token connects, and the tools come with levels from the server's hints.
    await search.fill("token wiki");
    await dialog.getByRole("button", { name: "Add a custom connector" }).click();
    let form = dialog.getByTestId("custom-form");
    await form.getByLabel("Name").fill("Token wiki");
    await form.getByLabel("Web address", { exact: true }).fill(server.url);
    await form.getByLabel("Token (optional)").fill("t22-token");
    await form.getByRole("button", { name: "Add connector" }).click();
    const detail = dialog.locator("[data-testid^='app-detail-custom']");
    await expect(detail.locator("[data-testid^='app-button-']")).toHaveAttribute(
      "data-state",
      "connected",
      { timeout: 15_000 },
    );
    await expect(detail.getByTestId("tools-read")).toContainText("echo");
    await expect(detail.getByTestId("tools-change")).toContainText("remove_all");
    await expect(detail.getByTestId("level-remove_all-ask_first")).toBeChecked();
    expect(await page.content()).not.toContain("t22-token");
    await detail.getByTestId("app-remove-button").click();
    await detail.getByTestId("app-remove-confirm").getByRole("button", { name: "Remove" }).click();

    // A refused token: the connector stays, marked broken, with its reason and Reconnect.
    await dialog.getByRole("button", { name: "Add a custom connector" }).click();
    form = dialog.getByTestId("custom-form");
    await form.getByLabel("Name").fill("Token wiki");
    await form.getByLabel("Web address", { exact: true }).fill(server.url);
    await form.getByLabel("Token (optional)").fill("wrong-token");
    await form.getByRole("button", { name: "Add connector" }).click();
    await expect(detail.getByTestId("app-broken")).toBeVisible({ timeout: 15_000 });
    await expect(detail.locator("[data-testid^='app-button-']")).toHaveAttribute(
      "data-state",
      /^(reconnect|tryAgain)$/,
    );
    expect(await page.content()).not.toContain("wrong-token");
  } finally {
    server.stop();
  }
});
