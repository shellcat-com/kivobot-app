import { afterEach, describe, expect, test } from "bun:test";
import type { Connection, LimitReachedItem, NoteItem } from "@kivobot/contracts";
import { defaultSettings } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { useAppStore } from "../../state/store";
import { renderItem } from "../chat/renderItem";
import "../undo/register";
import "./register";
import { changedAt, RecentChanges } from "../undo/RecentChanges";
import { LimitCard } from "./LimitCard";
import { dollars, limitText, parseLimit } from "./money";
import { meteredProviders, SpendingLimits, withProvider } from "./SpendingLimits";

// Undo and spending limits in the web app (T39): the money boxes, the limit card, the file
// note, and Recent changes. Clicks and saved values are checked in the browser test.

const html = (node: React.ReactNode) => renderToStaticMarkup(node);
const card = examples.items.limit_reached as LimitReachedItem;
const context = { botId: card.botId, bot: null };

afterEach(() => useAppStore.setState({ settings: null, connections: {}, usage: null }));

describe("limit boxes", () => {
  test("take dollars, an empty box is no limit, and anything else is refused", () => {
    expect(parseLimit("5")).toBe(5);
    expect(parseLimit(" $12.50 ")).toBe(12.5);
    expect(parseLimit("1,200")).toBe(1200);
    expect(parseLimit(".25")).toBe(0.25);
    expect(parseLimit("")).toBeNull();
    expect(parseLimit("0")).toBe("invalid");
    expect(parseLimit("-3")).toBe("invalid");
    expect(parseLimit("ten")).toBe("invalid");
    expect(parseLimit("1.999")).toBe("invalid");
    expect(parseLimit("200000")).toBe("invalid");
    expect(limitText(null)).toBe("");
    expect(limitText(5)).toBe("5");
    expect(limitText(2.5)).toBe("2.50");
    expect(dollars(4.1)).toBe("$4.10");
  });

  test("a provider with both limits empty leaves the map", () => {
    const limits = {
      dailyUsd: null,
      providers: { a: { dailyUsd: 1, monthlyUsd: null }, b: { dailyUsd: 2, monthlyUsd: 9 } },
    };
    expect(withProvider(limits, "a", { dailyUsd: null, monthlyUsd: null })).toEqual({
      b: { dailyUsd: 2, monthlyUsd: 9 },
    });
    expect(withProvider(limits, "c", { dailyUsd: 3, monthlyUsd: null })).toMatchObject({
      c: { dailyUsd: 3, monthlyUsd: null },
    });
  });
});

describe("the spending limits card", () => {
  const metered: Connection = {
    ...examples.connection,
    id: "opencode",
    label: "OpenCode",
    billing: "api_key",
  };

  test("lists only providers billed per token", () => {
    expect(meteredProviders([examples.connection, metered]).map((c) => c.id)).toEqual(["opencode"]);
  });

  test("without such a provider, says that plans and free models are not limited", () => {
    useAppStore.setState({
      connection: "open",
      settings: defaultSettings({ timeZone: "UTC", memoryGb: 16 }),
      connections: { claude: examples.connection },
    });
    expect(html(<SpendingLimits />)).toContain("No provider here bills per token.");
    expect(html(<SpendingLimits />)).toContain("A program that reports no cost is not limited.");
    expect(html(<SpendingLimits />)).toContain("a run that is already working finishes");
  });
  // The boxes with saved values are checked in tests/e2e/t39-undo-limits.e2e.ts: server
  // rendering reads the store's first state.
});

describe("the limit_reached card", () => {
  test("pending: says what was spent and offers three buttons", () => {
    const out = html(<LimitCard item={card} context={context} />);
    expect(out).toContain("Spending limit reached");
    expect(out).toContain("OpenCode has spent $5.12 of its $5.00 daily limit. This run waits.");
    expect(out).toContain("Raise limit");
    expect(out).toContain("Run once anyway");
    expect(out).toContain("Cancel");
    expect(out).toContain('data-status="pending"');
    expect(out).toContain("Limits stop new runs only. A run already working finishes.");
  });

  test("decided: says what was decided, without buttons", () => {
    const out = html(<LimitCard item={{ ...card, status: "ran_once" }} context={context} />);
    expect(out).toContain("You let this run go over the limit.");
    expect(out).not.toContain("Run once anyway");
    const all = html(
      <LimitCard item={{ ...card, scope: "all_day", status: "cancelled" }} context={context} />,
    );
    expect(all).toContain("Providers billed per token have spent");
    expect(all).toContain("The run was cancelled.");
    const reset = html(<LimitCard item={{ ...card, status: "reset" }} context={context} />);
    expect(reset).toContain("A new day or month began, so the run went on.");
  });

  test("is the chat's renderer for its kind, and one line inside a helper's work", () => {
    expect(html(renderItem(card, context))).toContain('data-testid="limit-card"');
    expect(html(renderItem(card, { ...context, nested: true }))).toContain(
      "Spending limit reached on OpenCode",
    );
  });
});

describe("undo in the web app", () => {
  test("the files_changed note draws its own row", () => {
    const note: NoteItem = {
      ...examples.items.note,
      note: "files_changed",
      text: "Changed 3 files in the workspace.",
      ref: examples.checkpoint.id,
    };
    const out = html(renderItem(note, context));
    expect(out).toContain('data-note="files_changed"');
    expect(out).toContain("Changed 3 files in the workspace.");
  });

  test("Recent changes names the time as people say it", () => {
    const now = new Date("2026-11-23T15:00:00");
    expect(changedAt("2026-11-23T09:41:00", now)).toMatch(/^Today, 9:41/);
    expect(changedAt("2026-11-22T09:41:00", now)).toMatch(/^Yesterday, 9:41/);
    expect(html(<RecentChanges />)).toContain("Recent changes");
  });
});
