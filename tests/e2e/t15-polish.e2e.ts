import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import {
  chatLog,
  composer,
  createBot,
  finishFirstRun,
  isNarrow,
  rosterRow,
  send,
} from "./support/app";
import { expect, test } from "./support/fixtures";

// T15: a tour of every main screen, in dark and light, at 1440 px; the main window in all
// six themes; and the main screens at 1000 and 390 px. Each stop is checked with axe and
// saved as a screenshot under .artifacts/t15/<label>/ (KIVO_T15_LABEL, "after" by default).
// A serious or critical axe finding fails the test, unless KIVO_T15_REPORT=1, which only
// records them (used once, for the "before" pictures).

const LABEL = process.env.KIVO_T15_LABEL ?? "after";
const REPORT_ONLY = process.env.KIVO_T15_REPORT === "1";
const OUT = resolve(import.meta.dirname, "../../.artifacts/t15", LABEL);

function axeSource(): string | null {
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

class Tour {
  readonly problems: string[] = [];
  readonly summary: string[] = [];

  constructor(
    readonly page: Page,
    readonly tag: string,
  ) {}

  /** Runs one stop. A stop that cannot be reached is recorded, and the tour goes on. */
  async stop(name: string, reach: () => Promise<void>, leave?: () => Promise<void>) {
    try {
      await reach();
      await this.settle();
      await this.capture(name);
    } catch (error) {
      this.problems.push(
        `${this.tag}/${name}: could not reach: ${String(error).split("\n").slice(0, 8).join(" | ")}`,
      );
    }
    try {
      await leave?.();
    } catch {
      await this.page.keyboard.press("Escape").catch(() => {});
    }
  }

  async settle() {
    await this.page.evaluate(() =>
      Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))),
    );
    await this.page.waitForTimeout(250);
  }

  async capture(name: string) {
    const dir = join(OUT, "shots");
    mkdirSync(dir, { recursive: true });
    await this.page.screenshot({ path: join(dir, `${name}-${this.tag}.png`) });
    const source = axeSource();
    if (!source) return;
    await this.page.addScriptTag({ path: source });
    const violations = (await this.page.evaluate(async () => {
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
    const axeDir = join(OUT, "axe");
    mkdirSync(axeDir, { recursive: true });
    writeFileSync(join(axeDir, `${name}-${this.tag}.json`), JSON.stringify(violations, null, 2));
    const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    this.summary.push(
      `${name}-${this.tag}: ${violations.length} rules, ${serious.length} serious: ${serious.map((v) => `${v.id}(${v.nodes.length})`).join(" ") || "none"}`,
    );
    for (const v of serious) {
      this.problems.push(
        `${this.tag}/${name}: ${v.id}: ${v.help}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
      );
    }
  }

  finish(fileName: string) {
    mkdirSync(OUT, { recursive: true });
    writeFileSync(
      join(OUT, `${fileName}.txt`),
      [...this.summary, "", "Problems:", ...this.problems].join("\n"),
    );
    if (!REPORT_ONLY) expect(this.problems, "tour problems").toEqual([]);
  }
}

async function esc(page: Page, gone: Locator) {
  await page.keyboard.press("Escape");
  await expect(gone).toBeHidden();
}

async function palette(page: Page, command: string) {
  await page.keyboard.press("ControlOrMeta+k");
  const box = page.getByTestId("command-palette").getByRole("combobox");
  await expect(box).toBeFocused();
  await page.keyboard.type(command);
  await page.getByRole("option", { name: command }).first().click();
}

async function setScheme(page: Page, scheme: "dark" | "light") {
  await palette(page, `Colour scheme: ${scheme === "dark" ? "Dark" : "Light"}`);
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme);
}

function settingsDialog(page: Page) {
  return page.getByRole("dialog", { name: /^Settings/ });
}

async function openSettings(page: Page, section: string) {
  const settings = settingsDialog(page);
  if (!(await settings.isVisible())) {
    const button = page.getByTestId("your-menu").filter({ visible: true }).first();
    // Below 840 px Settings picks its section from a list box, so the palette goes there.
    if (isNarrow(page) || !(await button.isVisible())) {
      // The palette opens Settings at the section itself.
      await palette(page, `Settings: ${section}`);
      await expect(settings).toBeVisible();
      return;
    }
    await button.click();
    await page.getByRole("menuitem", { name: /^Settings/ }).click();
  }
  await settings.getByRole("button", { name: section }).first().click();
}

test.use({ actionTimeout: 10_000 });

for (const scheme of ["dark", "light"] as const) {
  test(`T15 tour of every screen, ${scheme}`, async ({ page, daemon }) => {
    test.setTimeout(600_000);
    test.skip(axeSource() === null, "axe-core is not installed");
    const tour = new Tour(page, scheme);
    await page.emulateMedia({ colorScheme: scheme });

    // First run.
    await page.goto(`/#k=${daemon.launchKey}`);
    await tour.stop("first-run-welcome", async () => {
      await expect(page.getByRole("button", { name: "Get started" })).toBeVisible();
    });
    await page.getByRole("button", { name: "Get started" }).click();
    await tour.stop("first-run-engines", async () => {
      await expect(page.getByRole("heading", { name: "Agent programs on this Mac" })).toBeVisible();
    });
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Your name").fill("Sam");
    await page.getByRole("button", { name: "Continue" }).click();
    await tour.stop("first-run-primary", async () => {
      await expect(page.getByRole("heading", { name: "Meet Kivo, your first bot" })).toBeVisible();
    });
    await page.getByRole("button", { name: "Start chatting with Kivo" }).click();
    await expect(composer(page, "Kivo")).toBeVisible();
    await setScheme(page, scheme);
    const log = chatLog(page, "Kivo");

    await tour.stop("chat-empty", async () => {});

    // Note 11: the primary bot's card at the top of the roster while Kivo works.
    await tour.stop(
      "chat-running",
      async () => {
        await send(page, "Kivo", "/mock long");
        const hero = page.getByTestId("primary-bot");
        await expect(hero).toHaveAttribute("aria-label", /^Kivo, (thinking|working)/);
        await expect(hero).toContainText(/\S/);
        // The line under the name says what Kivo is doing.
        await expect(hero.locator("span").last()).not.toBeEmpty();
        mkdirSync(join(OUT, "shots"), { recursive: true });
        await hero.screenshot({ path: join(OUT, "shots", `hero-while-running-${scheme}.png`) });
      },
      async () => {
        await page.keyboard.press("ControlOrMeta+.");
        await expect(composer(page, "Kivo")).toHaveAttribute("placeholder", /^Message Kivo/);
      },
    );

    await tour.stop("chat-tools", async () => {
      await send(page, "Kivo", "/mock tools");
      await expect(log.getByText("Done. I ran 2 commands and edited 1 file.")).toBeVisible();
    });

    await tour.stop(
      "chat-approval",
      async () => {
        await send(page, "Kivo", "/mock approval");
        await expect(page.getByRole("button", { name: "Allow once" }).first()).toBeVisible();
      },
      async () => {
        await page.getByRole("button", { name: "Allow once" }).first().click();
        await expect(log.getByText("Done. The build folder is gone.")).toBeVisible();
      },
    );

    await tour.stop(
      "chat-question",
      async () => {
        await send(page, "Kivo", "/mock question");
        await expect(page.getByRole("button", { name: "Send answer" }).first()).toBeVisible();
      },
      async () => {
        await page.waitForTimeout(450);
        const colour = page.getByRole("group", { name: "Which colour should the button be?" });
        await colour.last().getByRole("button", { name: "Teal" }).click();
        const sizes = page.getByRole("group", { name: /Which sizes do you need\?/ });
        await sizes.last().getByRole("button", { name: "Small" }).click();
        await page.getByRole("button", { name: "Send answer" }).first().click();
        await expect(page.getByRole("button", { name: "Send answer" })).toHaveCount(0);
      },
    );

    await tour.stop(
      "chat-helpers",
      async () => {
        await send(page, "Kivo", "/mock helpers");
        await expect(log.getByText("Here is which model did what:")).toBeVisible({
          timeout: 30_000,
        });
      },
      async () => {},
    );

    await tour.stop(
      "second-opinion",
      async () => {
        await send(page, "Kivo", "/mock hello");
        const answer = log.getByTestId("bot-message").last();
        await expect(answer).toHaveAttribute("data-streaming", "false");
        await log.getByRole("button", { name: "Check with another model" }).last().focus();
        await page.keyboard.press("Enter");
        await expect(page.getByTestId("opinion-popover")).toBeVisible();
      },
      async () => {
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("Enter");
      },
    );
    await tour.stop("verdict", async () => {
      await expect(log.getByRole("region", { name: /^Second opinion from/ })).toBeVisible({
        timeout: 20_000,
      });
    });

    for (const tab of ["Details", "Activity", "Routines", "Memory"]) {
      await tour.stop(`panel-${tab.toLowerCase()}`, async () => {
        const panel = page.getByRole("complementary", { name: "Kivo's details" });
        if (!(await panel.isVisible())) {
          await page.getByRole("button", { name: /Open details/ }).click();
        }
        await panel.getByRole("tab", { name: tab }).click();
        await expect(panel.getByRole("tabpanel", { name: tab })).toBeVisible();
      });
    }
    await page.keyboard.press("ControlOrMeta+i");

    await tour.stop(
      "create-bot",
      async () => {
        await page.getByTestId("new-bot").filter({ visible: true }).first().click();
        await expect(page.getByRole("dialog", { name: "New bot" })).toBeVisible();
      },
      async () => {},
    );
    await tour.stop(
      "templates",
      async () => {
        await page.getByRole("button", { name: "Start from a template" }).click();
        await expect(page.getByTestId("template-search")).toBeVisible();
      },
      async () => {},
    );
    await tour.stop(
      "template-detail",
      async () => {
        await page.getByTestId("template-search").fill("research");
        await page.keyboard.press("Enter");
        await expect(page.getByRole("button", { name: /Create bot/ }).first()).toBeVisible();
      },
      async () => {
        await page
          .getByRole("button", { name: /Create bot/ })
          .first()
          .click();
        await expect(composer(page, "Researcher")).toBeVisible();
      },
    );

    await tour.stop(
      "palette",
      async () => {
        await page.keyboard.press("ControlOrMeta+k");
        await expect(page.getByTestId("command-palette")).toBeVisible();
      },
      () => esc(page, page.getByTestId("command-palette")),
    );

    await tour.stop(
      "bot-menu",
      async () => {
        await rosterRow(page, "Researcher").click({ button: "right" });
        await expect(page.getByTestId("bot-menu")).toBeVisible();
      },
      async () => {},
    );
    await tour.stop(
      "snooze-menu",
      async () => {
        await page.getByTestId("bot-menu").getByTestId("bot-menu-snooze").hover();
        await expect(page.getByTestId("bot-menu-snooze-sub")).toBeVisible();
      },
      async () => {
        await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("bot-menu")).toBeHidden();
      },
    );
    await tour.stop(
      "hand-off",
      async () => {
        await rosterRow(page, "Kivo").click({ button: "right" });
        await page.getByTestId("bot-menu").getByRole("menuitem", { name: "Hand off…" }).click();
        await expect(page.getByRole("dialog", { name: "Hand off from Kivo" })).toBeVisible();
      },
      () => esc(page, page.getByRole("dialog", { name: "Hand off from Kivo" })),
    );

    await tour.stop(
      "team-board",
      async () => {
        await page.keyboard.press("ControlOrMeta+b");
        await expect(page.getByRole("heading", { name: "Team board" })).toBeVisible();
      },
      async () => {
        await page.keyboard.press("ControlOrMeta+b");
        await expect(page.getByRole("heading", { name: "Team board" })).toBeHidden();
      },
    );

    await tour.stop(
      "apps",
      async () => {
        await page.getByTestId("open-apps").filter({ visible: true }).first().click();
        const dialog = page.getByRole("dialog", { name: "Apps" });
        await expect(dialog.getByTestId("apps-list")).toBeVisible();
      },
      async () => {},
    );
    await tour.stop(
      "app-detail",
      async () => {
        const dialog = page.getByRole("dialog", { name: "Apps" });
        await dialog.getByTestId("apps-list").getByRole("button").first().click();
        await page.waitForTimeout(300);
      },
      () => esc(page, page.getByRole("dialog", { name: "Apps" })),
    );

    for (const section of ["General", "Appearance", "Providers", "Diagnostics", "About"]) {
      await tour.stop(`settings-${section.toLowerCase()}`, () => openSettings(page, section));
    }
    await esc(page, settingsDialog(page));

    tour.finish(`tour-${scheme}`);
  });
}

test("T15 the main window in all six themes", async ({ page, daemon }) => {
  test.setTimeout(240_000);
  test.skip(axeSource() === null, "axe-core is not installed");
  const tour = new Tour(page, "themes");
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "/mock tools");
  await expect(chatLog(page, "Kivo").getByText(/Done\. I ran 2 commands/)).toBeVisible();
  await send(page, "Kivo", "/mock approval");
  await expect(page.getByRole("button", { name: "Allow once" }).first()).toBeVisible();
  for (const theme of ["Kivo", "Graphite", "Moss", "Canyon", "Orchid", "Paper"]) {
    for (const scheme of ["Dark", "Light"]) {
      await openSettings(page, "Appearance");
      const pane = settingsDialog(page).getByRole("region", { name: "Appearance" });
      await pane.getByRole("radio", { name: scheme }).click();
      await pane.getByRole("button", { name: `Use ${theme} for both looks` }).click();
      await esc(page, settingsDialog(page));
      await tour.stop(`theme-${theme.toLowerCase()}-${scheme.toLowerCase()}`, async () => {});
    }
  }
  tour.finish("themes");
});

for (const width of [1000, 390] as const) {
  test(`T15 the main screens at ${width} px`, async ({ page, daemon }) => {
    test.setTimeout(240_000);
    test.skip(axeSource() === null, "axe-core is not installed");
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    for (const scheme of ["dark", "light"] as const) {
      const tour = new Tour(page, `${width}-${scheme}`);
      if (scheme === "dark") {
        await finishFirstRun(page, daemon);
        await send(page, "Kivo", "/mock tools");
        await expect(chatLog(page, "Kivo").getByText(/Done\. I ran 2 commands/)).toBeVisible();
        await send(page, "Kivo", "/mock approval");
        await expect(page.getByRole("button", { name: "Allow once" }).first()).toBeVisible();
      }
      await setScheme(page, scheme);
      await tour.stop("main", async () => {});
      await tour.stop(
        "details",
        async () => {
          await page.getByRole("button", { name: /Open details/ }).click();
          await expect(page.getByRole("tab", { name: "Details" })).toBeVisible();
        },
        async () => {
          await page.keyboard.press("Escape");
          await page.waitForTimeout(300);
        },
      );
      if (isNarrow(page)) {
        await tour.stop(
          "roster",
          async () => {
            await page.getByRole("button", { name: "Back to your bots" }).click();
            await expect(rosterRow(page, "Kivo")).toBeVisible();
          },
          async () => {},
        );
      }
      await tour.stop(
        "bot-menu",
        async () => {
          await rosterRow(page, "Kivo").click({ button: "right" });
          await expect(
            page.getByTestId(isNarrow(page) ? "bot-menu-sheet" : "bot-menu"),
          ).toBeVisible();
        },
        async () => {
          await page.keyboard.press("Escape");
          await expect(page.getByTestId("bot-menu")).toBeHidden();
        },
      );
      await tour.stop(
        "team-board",
        async () => {
          await page.keyboard.press("ControlOrMeta+b");
          await expect(page.getByRole("heading", { name: "Team board" })).toBeVisible();
        },
        async () => {
          await page.keyboard.press("ControlOrMeta+b");
          await expect(page.getByRole("heading", { name: "Team board" })).toBeHidden();
        },
      );
      await tour.stop(
        "settings",
        () => openSettings(page, "Appearance"),
        () => esc(page, settingsDialog(page)),
      );
      if (isNarrow(page) && (await rosterRow(page, "Kivo").isVisible())) {
        await rosterRow(page, "Kivo").click();
      }
      tour.finish(`widths-${width}-${scheme}`);
    }
  });
}

// Note 4: a Select opened from the keyboard answers the arrow keys at once.
test("T15 a Select takes arrow keys straight after it opens from the keyboard", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  await openSettings(page, "Appearance");
  const pane = settingsDialog(page).getByRole("region", { name: "Appearance" });
  const size = pane.getByRole("combobox", { name: "Interface size" });
  await expect(size).toHaveText(/14 px/);
  await size.focus();
  // No wait between the keys: a person who knows the list types them in one go.
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(size).toHaveText(/15 px/);
  await expect(size).toBeFocused();
});

// Note 17: a message action that opens a dialog leaves no tooltip behind, so one Esc closes
// the dialog.
test("T15 one Esc closes a dialog opened from a message action", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "/mock hello");
  const log = chatLog(page, "Kivo");
  await expect(log.getByTestId("bot-message").last()).toHaveAttribute("data-streaming", "false");
  const action = log.getByRole("button", { name: "Hand off from here…" }).last();
  for (const how of ["pointer", "keyboard"] as const) {
    if (how === "pointer") {
      await action.hover();
      await expect(page.getByRole("tooltip")).toBeVisible();
      await action.click();
    } else {
      await action.focus();
      await expect(page.getByRole("tooltip")).toBeVisible();
      await page.keyboard.press("Enter");
    }
    const dialog = page.getByRole("dialog", { name: /^Hand off from Kivo/ });
    await expect(dialog).toBeVisible();
    // A CSS match: an open dialog hides the rest of the page from getByRole.
    await expect(page.locator('[role="tooltip"]')).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }
});

// The cause of the two-Esc bug: a tooltip closed before the first frame of its enter animation
// stayed on the page until that animation ended, and still took Esc. Focus and Enter happen
// here in one browser task, so the press always comes before that first frame.
test("T15 a tooltip leaves the page the moment its button is pressed", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "/mock hello");
  const log = chatLog(page, "Kivo");
  await expect(log.getByTestId("bot-message").last()).toHaveAttribute("data-streaming", "false");
  const action = log.getByRole("button", { name: "Hand off from here…" }).last();
  const left = await action.evaluate(async (button: HTMLElement) => {
    const label = () => document.querySelector<HTMLElement>('[role="tooltip"]');
    const animated = () => {
      const box = label()?.closest<HTMLElement>("[data-state]");
      return box ? getComputedStyle(box).animationName !== "none" : false;
    };
    button.focus();
    // The label gets its animation once it has a position. Wait in small steps, not frames.
    for (let i = 0; i < 500 && !animated(); i++) await new Promise((r) => setTimeout(r, 0));
    const shown = animated();
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    button.click();
    await new Promise((r) => setTimeout(r, 0));
    return { shown, labels: document.querySelectorAll('[role="tooltip"]').length };
  });
  expect(left).toEqual({ shown: true, labels: 0 });
  const dialog = page.getByRole("dialog", { name: /^Hand off from Kivo/ });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("T15 one Esc closes the second-opinion sheet at 390 px", async ({ page, daemon }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "/mock hello");
  const log = chatLog(page, "Kivo");
  await expect(log.getByTestId("bot-message").last()).toHaveAttribute("data-streaming", "false");
  const action = log.getByRole("button", { name: "Check with another model" }).last();
  await action.hover();
  await action.click();
  const sheet = page.getByRole("dialog").filter({ has: page.getByTestId("opinion-sheet") });
  await expect(sheet).toBeVisible();
  await expect(page.locator('[role="tooltip"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
});

// Note 8: "Show in chat" on an Activity step brings that item into view and focuses it.
test("T15 Show in chat on an Activity step reveals the item", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "/mock tools");
  const log = chatLog(page, "Kivo");
  await expect(log.getByText("Done. I ran 2 commands and edited 1 file.")).toBeVisible();
  // Push the run out of view with more turns.
  for (let i = 0; i < 4; i++) {
    await send(page, "Kivo", "/mock long");
    await expect(composer(page, "Kivo")).toHaveAttribute("placeholder", /^Message Kivo/, {
      timeout: 30_000,
    });
  }
  await page.getByRole("button", { name: /Open details/ }).click();
  const panel = page.getByRole("complementary", { name: "Kivo's details" });
  await panel.getByRole("tab", { name: "Activity" }).click();
  await panel.getByRole("button", { name: "Show in chat" }).first().click();
  const shown = log.locator("[data-revealed=true]");
  await expect(shown).toBeFocused();
  await expect(shown).toBeInViewport();
});

// Note 15: "Connect provider" on a helper note opens Providers with that provider selected.
test("T15 Connect provider selects the provider", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "/mock helpers");
  const note = chatLog(page, "Kivo").locator('[data-note="helper_unavailable"]');
  await note.getByRole("button", { name: "Connect provider" }).click();
  const settings = settingsDialog(page);
  await expect(settings.getByTestId("providers-pane")).toBeVisible();
  await expect(settings.locator('[aria-current="true"]')).toContainText("Mock C");
});

// Note 23: the palette offers "Check with another model" on the open chat's last answer.
test("T15 the palette checks the last answer with another model", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "/mock hello");
  const log = chatLog(page, "Kivo");
  await expect(log.getByTestId("bot-message").last()).toHaveAttribute("data-streaming", "false");
  await palette(page, "Check with another model: Kivo");
  await expect(page.getByTestId("opinion-popover")).toBeVisible();
});

// Master plan 10: the chat column works at 200% zoom without sideways scrolling. 200% of a
// 1440 px window leaves 720 CSS px.
test("T15 the chat column at 200% zoom has no sideways scroll", async ({ page, daemon }) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "/mock tools");
  const log = chatLog(page, "Kivo");
  await expect(log.getByText("Done. I ran 2 commands and edited 1 file.")).toBeVisible();
  await send(page, "Kivo", "/mock approval");
  await expect(page.getByRole("button", { name: "Allow once" }).first()).toBeVisible();
  const sideways = await page.evaluate(() => {
    const out: string[] = [];
    const log = document.querySelector<HTMLElement>("[role=log]");
    if (log && log.scrollWidth > log.clientWidth + 1) out.push("log");
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push("page");
    return out;
  });
  expect(sideways).toEqual([]);
  mkdirSync(join(OUT, "shots"), { recursive: true });
  await page.screenshot({ path: join(OUT, "shots", "zoom-200.png") });
});

// The phone's bottom bar answers a tap anywhere on its buttons. The empty notice area used
// to sit over its lower half.
test("T15 the bottom bar takes taps at 390 px", async ({ page, daemon }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await finishFirstRun(page, daemon);
  await page.getByRole("button", { name: "Back to your bots" }).click();
  const bar = page.getByRole("navigation", { name: "Sections" });
  const settings = bar.getByRole("button", { name: "Settings" });
  const box = await settings.boundingBox();
  if (!box) throw new Error("no Settings button");
  // The lower part of the button, where the notice area was.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 6);
  await expect(settingsDialog(page)).toBeVisible();
});

// A click leaves focus on the clicked row. That must not hold the roster's order: a bot that
// starts to need the user still moves into Needs you once the pointer is off the roster.
test("T15 a bot that needs you moves into Needs you after a click on its row", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  await createBot(page, { name: "Scout" });
  await send(page, "Scout", "/mock approval");
  const row = rosterRow(page, "Scout");
  await row.click();
  await expect(row).toBeFocused();
  // The pointer leaves the roster; focus stays on the row.
  await composer(page, "Scout").hover();
  const needsYou = page
    .getByRole("navigation", { name: "Bots" })
    .getByRole("region", { name: "Needs you" });
  await expect(needsYou.getByRole("button", { name: /^Scout,/ })).toBeVisible();
});

// A notice sits above everything at the bottom of the chat, the pinned card included.
test("T15 a notice does not cover the pinned approval card", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "/mock approval");
  const allow = page.getByRole("button", { name: "Allow once" }).last();
  await expect(allow).toBeVisible();
  // How far the notice area's bottom edge is above the card's button, in px.
  const clearance = async () => {
    const box = await allow.boundingBox();
    const height = page.viewportSize()?.height ?? 0;
    const noticeBottom = await page.evaluate(() =>
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue("--notice-bottom"),
      ),
    );
    return box ? noticeBottom - (height - box.y) : -1;
  };
  await expect.poll(clearance).toBeGreaterThanOrEqual(0);
});

/** Presses Tab until `target` has focus. Keyboard only: no clicks. */
async function tabTo(page: Page, target: Locator, max = 40): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

// Master plan 10: J1 to J6 with the keyboard alone. Every step is a key press; the test never
// clicks.
test("T15 J1 to J6 with the keyboard alone", async ({ page, daemon }) => {
  test.setTimeout(180_000);
  // J1 first run.
  await page.goto(`/#k=${daemon.launchKey}`);
  await tabTo(page, page.getByRole("button", { name: "Get started" }));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Agent programs on this Mac" })).toBeVisible();
  await tabTo(page, page.getByRole("button", { name: "Continue" }));
  await page.keyboard.press("Enter");
  await tabTo(page, page.getByLabel("Your name"));
  await page.keyboard.type("Sam");
  await tabTo(page, page.getByRole("button", { name: "Continue" }));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Meet Kivo, your first bot" })).toBeVisible();
  await tabTo(page, page.getByRole("button", { name: "Start chatting with Kivo" }));
  await page.keyboard.press("Enter");
  await expect(composer(page, "Kivo")).toBeVisible();

  // J2 create a bot: mod+N, a name, Enter.
  await page.keyboard.press("ControlOrMeta+n");
  const dialog = page.getByRole("dialog", { name: "New bot" });
  await expect(dialog).toBeVisible();
  await tabTo(page, dialog.getByRole("textbox", { name: "Name" }));
  await page.keyboard.type("Scout");
  await tabTo(page, dialog.getByRole("button", { name: "Create bot" }));
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  const box = composer(page, "Scout");
  await expect(box).toBeVisible();

  // J3 chat.
  await tabTo(page, box);
  await page.keyboard.type("/mock hello");
  await page.keyboard.press("Enter");
  const log = chatLog(page, "Scout");
  await expect(log.getByText(/Hello\. This is Mock A/)).toBeVisible();

  // J4 stop with mod+period.
  await expect(box).toBeFocused();
  await page.keyboard.type("/mock long");
  await page.keyboard.press("Enter");
  await expect(log.getByText("This is a long reply for testing the stream.")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+.");
  await expect(log.getByText(/Stopped\./)).toBeVisible();

  // J5 approval: mod+Shift+J jumps to the card; Enter on Allow once.
  await tabTo(page, box);
  await page.keyboard.type("/mock approval");
  await page.keyboard.press("Enter");
  const allow = page.getByRole("button", { name: "Allow once" }).first();
  await expect(allow).toBeVisible();
  await page.waitForTimeout(450); // the card guard
  await page.keyboard.press("ControlOrMeta+Shift+j");
  await tabTo(page, allow, 10);
  await page.keyboard.press("Enter");
  await expect(log.getByText("Done. The build folder is gone.")).toBeVisible();

  // J6 question: letters pick options, then Send answer.
  await tabTo(page, box);
  await page.keyboard.type("/mock question");
  await page.keyboard.press("Enter");
  const colour = page.getByRole("group", { name: "Which colour should the button be?" }).last();
  await expect(colour).toBeVisible();
  await page.waitForTimeout(450);
  await page.keyboard.press("ControlOrMeta+Shift+j");
  const teal = colour.getByRole("button", { name: "Teal" });
  await tabTo(page, teal, 20);
  await page.keyboard.press("Enter");
  const sizes = page.getByRole("group", { name: /Which sizes do you need\?/ }).last();
  for (const name of ["Small", "Large"]) {
    await tabTo(page, sizes.getByRole("button", { name }), 20);
    await page.keyboard.press("Enter");
  }
  await tabTo(page, page.getByRole("button", { name: "Send answer" }), 20);
  await page.keyboard.press("Enter");
  await expect(log.getByText("Got it: a teal button in small, large.")).toBeVisible();
});
