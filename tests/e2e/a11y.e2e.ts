import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Page, TestInfo } from "@playwright/test";
import { chatLog, finishFirstRun, openSettings, send } from "./support/app";
import { expect, test } from "./support/fixtures";

// An axe pass over the main screens in both colour schemes (master plan 10 and 16). The
// results go to .artifacts/t14/axe/ for T15, which fixes the UI. This suite reports and does
// not fail on violations, unless KIVO_AXE_STRICT=1.
//
// axe-core is not a dependency of the repository yet. The script is taken from an installed
// `axe-core` package when there is one, else from Bun's cache on this Mac, else from
// KIVO_AXE (a path to axe.min.js). Without any of them the test is skipped.

const OUT = resolve(import.meta.dirname, "../../.artifacts/t14/axe");
const STRICT = process.env.KIVO_AXE_STRICT === "1";

function axeSource(): string | null {
  if (process.env.KIVO_AXE && existsSync(process.env.KIVO_AXE)) return process.env.KIVO_AXE;
  try {
    return createRequire(import.meta.url).resolve("axe-core/axe.min.js");
  } catch {
    const cached = join(homedir(), ".bun/install/cache/axe-core@4.12.1@@@1/axe.min.js");
    return existsSync(cached) ? cached : null;
  }
}

interface Violation {
  id: string;
  impact: string | null;
  help: string;
  nodes: Array<{ target: string[]; failureSummary?: string }>;
}

async function audit(page: Page, testInfo: TestInfo, name: string): Promise<Violation[]> {
  const source = axeSource();
  if (!source) throw new Error("no axe-core script");
  // Let open and fade animations finish, so contrast is measured on the final colours.
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))),
  );
  await page.waitForTimeout(300);
  await page.addScriptTag({ path: source });
  const violations = (await page.evaluate(async () => {
    // biome-ignore lint/suspicious/noExplicitAny: axe is injected at run time.
    const axe = (window as any).axe;
    const result = await axe.run(document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"],
      },
    });
    return result.violations.map((v: Violation) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n) => ({ target: n.target, failureSummary: n.failureSummary })),
    }));
  })) as Violation[];
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `${name}.json`), JSON.stringify(violations, null, 2));
  const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  testInfo.annotations.push({
    type: "axe",
    description: `${name}: ${violations.length} rules broken, ${serious.length} serious or critical: ${serious.map((v) => `${v.id} (${v.nodes.length})`).join(", ") || "none"}`,
  });
  if (STRICT) expect(serious, `serious axe violations on ${name}`).toEqual([]);
  return violations;
}

/** Sets the colour scheme in Settings, Appearance. The default is dark. */
async function useScheme(page: Page, scheme: "dark" | "light"): Promise<void> {
  if (scheme === "dark") return;
  await openSettings(page);
  const settings = page.getByRole("dialog", { name: /^Settings/ });
  await settings.getByRole("button", { name: "Appearance" }).first().click();
  await settings.getByRole("radio", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", "light");
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
}

for (const scheme of ["dark", "light"] as const) {
  test(`axe on the main screens, ${scheme}`, async ({ page, daemon }, testInfo) => {
    test.skip(axeSource() === null, "axe-core is not installed. Set KIVO_AXE.");
    await finishFirstRun(page, daemon);
    await useScheme(page, scheme);

    // The main screen with a finished turn that used tools.
    await send(page, "Kivo", "/mock tools");
    const log = chatLog(page, "Kivo");
    await expect(log.getByText("Done. I ran 2 commands and edited 1 file.")).toBeVisible();
    await audit(page, testInfo, `main-${scheme}`);

    // The main screen with an approval card open.
    await send(page, "Kivo", "/mock approval");
    await expect(page.getByRole("button", { name: "Allow once" })).toBeVisible();
    await audit(page, testInfo, `approval-${scheme}`);
    await page.getByRole("button", { name: "Allow once" }).click();
    await expect(log.getByText("Done. The build folder is gone.")).toBeVisible();

    // The create bot dialog.
    await page.getByRole("button", { name: /^New bot/ }).click();
    await expect(page.getByRole("dialog", { name: "New bot" })).toBeVisible();
    await audit(page, testInfo, `create-bot-${scheme}`);
    await page.keyboard.press("Escape");

    // Settings, Providers: the connections screen.
    await openSettings(page);
    const settings = page.getByRole("dialog", { name: "Settings" });
    await expect(settings).toBeVisible();
    await settings.getByRole("button", { name: "Providers" }).first().click();
    await expect(settings.getByText("Mock A").first()).toBeVisible();
    await audit(page, testInfo, `providers-${scheme}`);
  });
}

for (const scheme of ["dark", "light"] as const) {
  test(`axe on each panel tab, ${scheme}`, async ({ page, daemon }, testInfo) => {
    test.skip(axeSource() === null, "axe-core is not installed. Set KIVO_AXE.");
    await finishFirstRun(page, daemon);
    await useScheme(page, scheme);
    await send(page, "Kivo", "/mock tools");
    await expect(chatLog(page, "Kivo").getByText(/Done\. I ran 2 commands/)).toBeVisible();
    await page.getByRole("button", { name: /Open details/ }).click();
    const panel = page.getByRole("complementary", { name: "Kivo's details" });
    for (const tab of ["Details", "Activity", "Routines", "Memory"]) {
      await panel.getByRole("tab", { name: tab }).click();
      await expect(panel.getByRole("tabpanel", { name: tab })).toBeVisible();
      await audit(page, testInfo, `panel-${tab.toLowerCase()}-${scheme}`);
    }
  });
}
