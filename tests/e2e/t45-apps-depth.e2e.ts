import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { finishFirstRun, isNarrow, openSettings } from "./support/app";
import { expect, test } from "./support/fixtures";

// T45, Apps depth (M2): Find more apps in the MCP registry, adding a registry server through
// the custom connector form, the install command of a local package, and an app whose
// sign-in needs a client id or KivoBot's client file.
//
// Everything runs on this Mac. A fake registry and a fake MCP server start in their own Bun
// processes before the daemon; the daemon reads the fake registry through its dev-only
// KIVOBOT_REGISTRY_URL. No test reads the real registry or signs in to a real service.
// Screenshots go to .artifacts/t45/, light and dark.

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t45");
const FAKE_MCP_SERVER = resolve(
  import.meta.dirname,
  "../../packages/app-gateway/src/testing/fake-mcp-server.ts",
);
const FAKE_REGISTRY = resolve(
  import.meta.dirname,
  "../../packages/app-gateway/src/testing/fake-registry.ts",
);

const children: ChildProcess[] = [];

/** Starts a Bun process that prints "URL <address>", and waits for the address. */
function startChild(args: string[]): Promise<string> {
  const child = spawn("bun", args, { stdio: ["ignore", "pipe", "inherit"] });
  children.push(child);
  return new Promise<string>((done, fail) => {
    let text = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      text += chunk.toString();
      const found = /URL (\S+)/.exec(text);
      if (found?.[1]) done(found[1]);
    });
    child.on("exit", (code) => fail(new Error(`fake server exited with ${code}`)));
  });
}

let mcpUrl = "";

test.beforeAll(async () => {
  const code = `
    import { startFakeMcpServer } from ${JSON.stringify(FAKE_MCP_SERVER)};
    const s = startFakeMcpServer({ era: "modern" });
    console.log("URL " + s.url);
    setInterval(() => {}, 60_000);
  `;
  mcpUrl = await startChild(["-e", code]);
  const registryUrl = await startChild(["run", FAKE_REGISTRY, mcpUrl]);
  // The daemon of each test starts after this, with this in its environment (dev only).
  process.env.KIVOBOT_REGISTRY_URL = registryUrl;
});

test.afterAll(() => {
  delete process.env.KIVOBOT_REGISTRY_URL;
  for (const child of children.splice(0)) child.kill();
});

type Scheme = "dark" | "light";
const SCHEMES: Scheme[] = ["dark", "light"];

async function shot(page: Page, testInfo: TestInfo, name: string, scheme: Scheme): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(300);
  const path = join(SHOTS, `${name}-${scheme}-${testInfo.project.name}.png`);
  await page.screenshot({ path, animations: "disabled" });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

/** The app's own colour scheme, set in Settings as a person does. Dark is the default. */
async function useScheme(page: Page, scheme: Scheme): Promise<void> {
  if (scheme === "dark") return;
  const back = page.getByRole("button", { name: "Back to your bots" });
  if (isNarrow(page) && (await back.isVisible())) await back.click();
  await openSettings(page);
  const dialog = page.getByRole("dialog", { name: /^Settings/ });
  await dialog.getByTestId("settings-nav-appearance").click();
  await dialog.getByRole("radio", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", "light");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

async function openAppsDialog(page: Page): Promise<Locator> {
  const back = page.getByRole("button", { name: "Back to your bots" });
  if (isNarrow(page) && (await back.isVisible())) await back.click();
  await page.getByTestId("open-apps").filter({ visible: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Apps" });
  await expect(dialog.getByTestId("apps-list")).toBeVisible();
  return dialog;
}

for (const scheme of SCHEMES) {
  test(`find a server in the MCP registry and add it as a connector, ${scheme} @widths`, async ({
    page,
    daemon,
  }, testInfo) => {
    await finishFirstRun(page, daemon);
    await useScheme(page, scheme);
    const dialog = await openAppsDialog(page);

    // An Apps search with no match offers the registry, with the same words.
    await dialog.getByTestId("apps-search").fill("notes");
    await expect(dialog.getByTestId("apps-list")).toBeVisible();
    await dialog.getByTestId("apps-search").fill("example notes zz");
    await dialog.getByTestId("apps-empty-registry").click();
    const view = dialog.getByTestId("registry-view");
    await expect(view).toBeVisible();
    const search = view.getByRole("searchbox", { name: "Search the MCP registry" });
    await expect(search).toBeFocused();
    await expect(view.getByTestId("registry-empty")).toContainText("try one word");

    await search.fill("notes");
    const results = view.getByTestId("registry-results");
    await expect(results).toBeVisible();
    const remote = view.getByTestId("registry-row-com.example/notes");
    await expect(remote).toContainText("Example Notes");
    await expect(remote).toContainText("By example.com");
    await expect(remote).toContainText("Connects over the web");
    // The deprecated server is not shown.
    await expect(view.getByTestId("registry-row-com.example/notes-old")).toHaveCount(0);
    // A header KivoBot cannot send: no Add button, and the reason.
    const header = view.getByTestId("registry-row-com.example/notes-header");
    await expect(header.getByTestId("registry-problem")).toContainText("X-Workspace");
    await expect(header.getByTestId("registry-add")).toHaveCount(0);

    // A local package: its install command to copy. KivoBot runs nothing.
    const local = view.getByTestId("registry-row-io.github.someone/notes-files");
    await expect(local).toContainText("Runs on this Mac");
    await local.getByTestId("registry-install").click();
    await expect(local.getByTestId("registry-install").first()).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(local.getByTestId("registry-command")).toHaveText(
      "npx -y @someone/notes-files@0.4.1",
    );
    await expect(local).toContainText("NOTES_DIR");
    await expect(local).toContainText("KivoBot does not install programs.");
    // A package name that is not plain has no command to copy.
    const sneaky = view.getByTestId("registry-row-com.example/notes-sneaky");
    await sneaky.getByTestId("registry-install").click();
    await expect(sneaky.getByTestId("registry-command")).toHaveCount(0);
    await expect(sneaky).toContainText("See its page");
    await expect(sneaky).not.toContainText("curl");
    await shot(page, testInfo, "registry", scheme);

    // Add: the custom connector form, filled in from the registry.
    await remote.getByRole("button", { name: "Add Example Notes" }).click();
    const form = dialog.getByTestId("custom-form");
    await expect(form).toBeVisible();
    await expect(form.getByTestId("custom-name")).toHaveValue("Example Notes");
    await expect(form.getByTestId("custom-url")).toHaveValue(mcpUrl);
    await expect(form.getByTestId("custom-from-registry")).toContainText("com.example/notes");
    await shot(page, testInfo, "prefilled", scheme);
    await form.getByTestId("custom-add").click();

    // The new connector opens, connected through the gateway's own address checks.
    const detail = dialog.locator("[data-testid^='app-detail-custom-']");
    await expect(detail).toBeVisible();
    await expect(detail.locator("[data-testid^='app-button-custom-']")).toHaveAttribute(
      "data-state",
      "connected",
      { timeout: 15_000 },
    );

    // Back in the registry, the server shows as added and opens its connector.
    await dialog.getByTestId("apps-back").click();
    await dialog.getByTestId("apps-search").fill("");
    await dialog.getByTestId("apps-find-more").click();
    await view.getByTestId("registry-search").fill("notes");
    const added = view.getByTestId("registry-row-com.example/notes").getByTestId("registry-added");
    await expect(added).toBeVisible();
    await added.click();
    await expect(detail).toBeVisible();
  });

  test(`an app that needs a client: a client id, and a client file on this Mac, ${scheme} @widths`, async ({
    page,
    daemon,
  }, testInfo) => {
    await finishFirstRun(page, daemon);
    await useScheme(page, scheme);
    const dialog = await openAppsDialog(page);
    await dialog.getByTestId("apps-search").fill("vercel");
    // Vercel waits in the closed group, and still opens: its detail view is where it is set up.
    await dialog.getByTestId("apps-group-notAvailable").locator("summary").click();
    await expect(dialog.getByTestId("app-row-vercel")).toContainText("paste a client id");
    await expect(dialog.getByTestId("app-button-vercel")).toHaveCount(0);
    await dialog.getByTestId("app-open-vercel").click();
    const detail = dialog.getByTestId("app-detail-vercel");
    const setup = detail.getByTestId("client-setup");
    await expect(setup).toBeVisible();
    await expect(setup).toContainText("http://127.0.0.1/callback");
    await expect(setup.getByTestId("client-file-status")).toHaveText("Not set");

    // A client file address on this Mac: a sign-in server out on the web cannot read it.
    await setup.getByTestId("client-file-url").fill("https://127.0.0.1:47240/oauth/client.json");
    await setup.getByTestId("client-file-save").click();
    await expect(setup.getByTestId("client-file-status")).toHaveText("Not reachable");
    await expect(setup.getByTestId("client-file-message")).toContainText("on this Mac");
    await expect(setup.getByTestId("client-file-copy")).toBeVisible();

    // A pasted client id makes Vercel available.
    await setup.getByTestId("client-id").fill("kivobot-test-client");
    await setup.getByTestId("client-id-save").click();
    await expect(setup.getByTestId("client-id-saved")).toBeVisible();
    await expect(detail.getByTestId("app-button-vercel")).toBeEnabled();
    await setup.scrollIntoViewIfNeeded();
    await shot(page, testInfo, "client-setup", scheme);

    // Removing it closes Vercel again. Nothing here signs in.
    await setup.getByTestId("client-id-remove").click();
    await expect(setup.getByTestId("client-id-saved")).toHaveCount(0);
  });
}
