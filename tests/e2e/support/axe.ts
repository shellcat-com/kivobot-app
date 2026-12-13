import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";

// The axe pass of a11y.e2e.ts, shared with later tours (T46). axe-core comes from an installed
// package, else Bun's cache on this Mac, else KIVO_AXE (a path to axe.min.js).

export interface Violation {
  id: string;
  impact: string | null;
  help: string;
  nodes: Array<{ target: string[]; failureSummary?: string }>;
}

export function axeSource(): string | null {
  if (process.env.KIVO_AXE && existsSync(process.env.KIVO_AXE)) return process.env.KIVO_AXE;
  try {
    return createRequire(import.meta.url).resolve("axe-core/axe.min.js");
  } catch {
    const cached = join(homedir(), ".bun/install/cache/axe-core@4.12.1@@@1/axe.min.js");
    return existsSync(cached) ? cached : null;
  }
}

/**
 * Runs axe on the whole page and writes the violations to `<outDir>/<name>.json`.
 *
 * `modalMenu`: a Radix menu is open. It traps focus and hides the rest of the page with
 * aria-hidden, as a dialog does, so the hidden page's buttons, heading, and main landmark are
 * not flagged, and the menu, like a dialog, needs no landmark around it. The caller checks
 * that Tab stays in the menu, which is what makes the hidden buttons unreachable.
 */
export async function runAxe(
  page: Page,
  outDir: string,
  name: string,
  options: { modalMenu?: boolean } = {},
): Promise<Violation[]> {
  const source = axeSource();
  if (!source) throw new Error("no axe-core script");
  // Let open and fade animations finish, so contrast is measured on the final colours.
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))),
  );
  await page.waitForTimeout(300);
  await page.addScriptTag({ path: source });
  const violations = (await page.evaluate(async (modalMenu) => {
    // biome-ignore lint/suspicious/noExplicitAny: axe is injected at run time.
    const axe = (window as any).axe;
    if (modalMenu) {
      axe.configure({
        checks: [
          {
            id: "region",
            options: {
              regionMatcher: "dialog, [role=dialog], [role=alertdialog], svg, [role=menu]",
            },
          },
        ],
      });
    }
    const result = await axe.run(document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"],
      },
      ...(modalMenu
        ? {
            rules: {
              "aria-hidden-focus": { enabled: false },
              "page-has-heading-one": { enabled: false },
              "landmark-one-main": { enabled: false },
            },
          }
        : {}),
    });
    return result.violations.map((v: Violation) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n) => ({ target: n.target, failureSummary: n.failureSummary })),
    }));
  }, options.modalMenu ?? false)) as Violation[];
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, `${name}.json`), JSON.stringify(violations, null, 2));
  return violations;
}

/** "region (2), heading-order (1)", or "none". */
export function summary(violations: readonly Violation[]): string {
  return violations.map((v) => `${v.id} (${v.nodes.length})`).join(", ") || "none";
}
