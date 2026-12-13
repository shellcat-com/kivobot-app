import { afterEach, describe, expect, test } from "bun:test";
import type { Connection } from "@kivobot/contracts";
import { defaultSettings } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { useAppStore } from "../../state/store";
import "./panes";
import { DataPane, sizeText } from "./DataPane";
import { NewBotDefaultsPane } from "./NewBotDefaultsPane";
import { NotificationsPane } from "./NotificationsPane";
import { startingConnection, startingModel } from "./newBotStart";
import { getSettingsPanes } from "./registry";
import { ShortcutsPane } from "./ShortcutsPane";
import { barShares, costText, dayLabel, partialCost, sumTotals, UsagePane } from "./UsagePane";

// The panes of T35: Usage, Notifications, Keyboard shortcuts, Data, and New bots.

const html = (node: React.ReactNode) => renderToStaticMarkup(node);

function withSettings(patch: Partial<ReturnType<typeof defaultSettings>> = {}): void {
  useAppStore.setState({
    connection: "open",
    settings: { ...defaultSettings({ timeZone: "UTC", memoryGb: 16 }), ...patch },
  });
}

afterEach(() => useAppStore.setState({ settings: null, bots: {}, connections: {} }));

describe("the T35 panes", () => {
  test("are registered in their groups, in order", () => {
    const panes = getSettingsPanes();
    const app = panes.filter((p) => p.group === "app").map((p) => p.id);
    const agents = panes.filter((p) => p.group === "agents").map((p) => p.id);
    expect(app.slice(-3)).toEqual(["notifications", "shortcuts", "data"]);
    expect(agents).toEqual(expect.arrayContaining(["providers", "newBots", "usage"]));
    expect(agents.indexOf("newBots")).toBeLessThan(agents.indexOf("usage"));
  });

  test("Notifications shows three switches, a test, and the permission", () => {
    withSettings({ notifications: { finished: true, needsYou: false, failed: true } });
    const out = html(<NotificationsPane />);
    expect(out).toContain("A bot finishes");
    expect(out).toContain("A bot needs you");
    expect(out).toContain("A run fails");
    expect(out).toContain('data-testid="notify-finished"');
    expect(out).toContain("Send a test");
    // No Notification API under bun test: says so in words.
    expect(out).toContain("can&#x27;t show notifications");
  });

  // Server rendering reads the store's first state, so the saved values are checked in the
  // browser test (tests/e2e/t35-settings-extras.e2e.ts).
  test("Keyboard shortcuts lists every shortcut, and the fixed ones", () => {
    withSettings({ shortcuts: { palette: "mod+shift+p" } });
    const out = html(<ShortcutsPane />);
    expect(out).toContain("Command palette");
    expect(out).toContain("Can&#x27;t be changed");
    expect(out).toContain("Reset all");
    expect(out).toContain('data-testid="shortcut-handOff"');
    expect(out).not.toContain('data-testid="shortcut-sendNow"');
  });

  test("Usage, Data, and New bots render while their data loads", () => {
    withSettings();
    expect(html(<UsagePane />)).toContain("Limits");
    expect(html(<DataPane />)).toContain("Where things live");
    const bots = html(<NewBotDefaultsPane />);
    expect(bots).toContain("A new bot starts with");
    expect(bots).toContain("Pick a program first");
  });
});

describe("usage numbers", () => {
  test("bars are shares of the busiest day; cost is a dash, an amount, or a floor", () => {
    const days = examples.usageHistory.days;
    expect(barShares(days, "runs")).toEqual([0, 1]);
    expect(
      barShares(
        [days[0] ?? days[1]].filter((d) => d !== undefined),
        "tokens",
      ),
    ).toEqual([0]);
    const totals = (runs: number, costUsd: number | null, costRuns: number) => ({
      runs,
      inputTokens: 0,
      outputTokens: 0,
      costUsd,
      costRuns,
    });
    expect(costText(totals(2, null, 0))).toBe("—");
    expect(costText(totals(1, 0.123, 1), "en-US")).toBe("$0.123");
    expect(costText(totals(3, 12.5, 3), "en-US")).toBe("$12.50");
    // Some runs reported no cost: the sum is a floor.
    expect(costText(totals(3, 12.5, 1), "en-US")).toBe("at least $12.50");
    expect(partialCost(totals(3, 12.5, 1))).toBe(true);
    expect(sumTotals([totals(1, 0.5, 1), totals(2, null, 0)])).toEqual(totals(3, 0.5, 1));
    expect(dayLabel("2026-11-23", "en-US")).toBe("Nov 23");
  });
});

describe("data", () => {
  test("sizes read the way people say them", () => {
    expect(sizeText(null)).toBe("Size unknown");
    expect(sizeText(0, "en-US")).toBe("0 B");
    expect(sizeText(12_800, "en-US")).toBe("13 KB");
    expect(sizeText(3_565_158, "en-US")).toBe("3.4 MB");
  });
});

describe("where a new bot starts", () => {
  const ready = (id: string, kind: Connection["kind"], state: Connection["state"] = "connected") =>
    ({ ...examples.connection, id, kind, state, enabled: true }) as Connection;
  const claude = ready("claude", "claude");
  const codex = ready("codex", "codex");
  const defaults = (connectionId: string | null, model: string | null = null) => ({
    mode: "ask" as const,
    connectionId,
    model,
    helpers: true,
  });

  test("the program from Settings while it is ready, else the best ready one", () => {
    expect(startingConnection([claude, codex], defaults("codex"))?.id).toBe("codex");
    expect(startingConnection([claude, codex], defaults(null))?.id).toBe("claude");
    const signedOut = ready("codex", "codex", "needs_sign_in");
    expect(startingConnection([claude, signedOut], defaults("codex"))?.id).toBe("claude");
    expect(startingConnection([claude], undefined)?.id).toBe("claude");
  });

  test("the default model only on its own program", () => {
    expect(startingModel("codex", defaults("codex", "gpt-6.2-sol"))).toBe("gpt-6.2-sol");
    expect(startingModel("claude", defaults("codex", "gpt-6.2-sol"))).toBeUndefined();
    expect(startingModel(null, defaults("codex", "gpt-6.2-sol"))).toBeUndefined();
  });
});
