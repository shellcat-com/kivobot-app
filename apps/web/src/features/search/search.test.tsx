import { describe, expect, test } from "bun:test";
import type { SearchHit } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { shouldLoadForReveal } from "../chat/reveal";
import { SHORTCUTS } from "../shell";
import { shellKeyAction, shortcutAllowed } from "../shell/keys";
import { useShell } from "../shell/store";
import {
  excerptParts,
  fromFor,
  groupByBot,
  hasFilters,
  hasWordsToFind,
  historyDayLabel,
  hitTime,
  NO_FILTERS,
  queryParams,
} from "./logic";
import { SearchPalette } from "./SearchPalette";

function hit(over: Partial<SearchHit>): SearchHit {
  return { ...examples.searchHit, ...over };
}

describe("what the search reads", () => {
  test("words to find, and text with nothing to find", () => {
    expect(hasWordsToFind("deploy")).toBe(true);
    expect(hasWordsToFind('"tests pass" -flaky')).toBe(true);
    expect(hasWordsToFind("re-run")).toBe(true);
    expect(hasWordsToFind("-flaky")).toBe(false);
    expect(hasWordsToFind('-"old build"')).toBe(false);
    expect(hasWordsToFind("  *** ")).toBe(false);
    expect(hasWordsToFind("")).toBe(false);
  });

  test("filters become params; time filters start at local midnight", () => {
    const now = new Date(2026, 10, 23, 15, 30);
    expect(fromFor("any", now)).toBeNull();
    expect(new Date(fromFor("today", now) ?? "").getHours()).toBe(0);
    const week = new Date(fromFor("week", now) ?? "");
    expect(week.getDate()).toBe(17);
    expect(queryParams("x", NO_FILTERS, now)).toEqual({ text: "x" });
    expect(
      queryParams("x", { botId: "b", kind: "files", when: "month" }, now, "12:3"),
    ).toMatchObject({ text: "x", botId: "b", kind: "files", cursor: "12:3" });
    expect(hasFilters(NO_FILTERS)).toBe(false);
    expect(hasFilters({ ...NO_FILTERS, when: "today" })).toBe(true);
  });
});

describe("results", () => {
  test("are grouped by bot, the group with the newest hit first, order kept inside", () => {
    const groups = groupByBot([
      hit({ itemId: "1", botId: "a" }),
      hit({ itemId: "2", botId: "b" }),
      hit({ itemId: "3", botId: "a" }),
    ]);
    expect(groups.map((g) => [g.botId, g.hits.map((h) => h.itemId)])).toEqual([
      ["a", ["1", "3"]],
      ["b", ["2"]],
    ]);
  });

  test("an excerpt is cut into marked and plain parts; bad marks are skipped", () => {
    expect(excerptParts("the tests pass", [[4, 9]])).toEqual([
      { text: "the ", mark: false },
      { text: "tests", mark: true },
      { text: " pass", mark: false },
    ]);
    expect(
      excerptParts("abc", [
        [0, 2],
        [1, 3],
        [2, 9],
      ]),
    ).toEqual([
      { text: "ab", mark: true },
      { text: "c", mark: false },
    ]);
  });

  test("a hit's time reads as people say it", () => {
    const now = new Date(2026, 10, 23, 15, 30);
    const words = { yesterday: "Yesterday" };
    expect(hitTime(new Date(2026, 10, 23, 9, 41).toISOString(), now, words, "en-US")).toBe(
      "9:41 AM",
    );
    expect(hitTime(new Date(2026, 10, 22, 9, 0).toISOString(), now, words, "en-US")).toBe(
      "Yesterday",
    );
    expect(hitTime(new Date(2026, 10, 20, 9, 0).toISOString(), now, words, "en-US")).toBe("Fri");
    expect(hitTime(new Date(2026, 9, 3, 9, 0).toISOString(), now, words, "en-US")).toBe("Oct 3");
    expect(hitTime(new Date(2025, 9, 3, 9, 0).toISOString(), now, words, "en-US")).toBe(
      "Oct 3, 2025",
    );
  });

  test("a History day reads as people say it, in the user's time zone", () => {
    const now = Date.parse("2026-11-23T15:00:00.000Z");
    const words = { today: "Today", yesterday: "Yesterday" };
    const label = (day: string, tz = "UTC") => historyDayLabel(day, now, tz, words, "en-US");
    expect(label("2026-11-23")).toBe("Today");
    expect(label("2026-11-22")).toBe("Yesterday");
    expect(label("2026-11-20")).toBe("Friday");
    expect(label("2026-10-03")).toBe("Sat, Oct 3");
    expect(label("2025-10-03")).toBe("Fri, Oct 3, 2025");
    // 15:00 UTC is already the 24th in Tokyo.
    expect(label("2026-11-24", "Asia/Tokyo")).toBe("Today");
  });
});

describe("opening the chat at a hit", () => {
  test("a reveal with a time loads older pages until it passes that time", () => {
    const deep = { at: "2026-11-01T00:00:00.000Z" };
    expect(
      shouldLoadForReveal({
        request: deep,
        pagesLoaded: 12,
        hasMore: true,
        oldestLoadedAt: "2026-11-05T00:00:00.000Z",
      }),
    ).toBe(true);
    expect(
      shouldLoadForReveal({
        request: deep,
        pagesLoaded: 12,
        hasMore: true,
        oldestLoadedAt: "2026-10-30T00:00:00.000Z",
      }),
    ).toBe(false);
    expect(
      shouldLoadForReveal({ request: deep, pagesLoaded: 60, hasMore: true, oldestLoadedAt: null }),
    ).toBe(false);
    // Without a time, five pages as before.
    const plain = { at: null };
    expect(
      shouldLoadForReveal({ request: plain, pagesLoaded: 4, hasMore: true, oldestLoadedAt: null }),
    ).toBe(true);
    expect(
      shouldLoadForReveal({ request: plain, pagesLoaded: 5, hasMore: true, oldestLoadedAt: null }),
    ).toBe(false);
    expect(
      shouldLoadForReveal({ request: plain, pagesLoaded: 0, hasMore: false, oldestLoadedAt: null }),
    ).toBe(false);
  });
});

describe("the shortcut and the palette", () => {
  test("mod+shift+F opens the search, also while another dialog is open", () => {
    expect(SHORTCUTS.searchChats).toBe("mod+shift+f");
    const press = { key: "f", code: "KeyF", metaKey: true, ctrlKey: false, altKey: false };
    expect(shellKeyAction({ ...press, shiftKey: true }, "mac")).toEqual({ kind: "searchChats" });
    expect(shellKeyAction({ ...press, shiftKey: false }, "mac")).toBeNull();
    const app = { ready: true, onboardingDone: true, dialogOpen: true };
    expect(shortcutAllowed({ kind: "searchChats" }, app)).toBe(true);
    expect(shortcutAllowed({ kind: "board" }, app)).toBe(false);
  });

  test("the shell opens the palette in search mode with text, and back to commands", () => {
    useShell.getState().openSearch("deploy");
    expect(useShell.getState()).toMatchObject({
      paletteOpen: true,
      paletteMode: "search",
      paletteSearchText: "deploy",
    });
    useShell.getState().backToCommands("deploy");
    expect(useShell.getState().paletteMode).toBe("commands");
    useShell.getState().setPalette(false);
    expect(useShell.getState()).toMatchObject({ paletteMode: "commands", paletteSearchText: "" });
  });

  test("the search starts with a hint, the box, and three filter chips", () => {
    const html = renderToStaticMarkup(
      <SearchPalette initialText="" onBack={() => {}} onClose={() => {}} />,
    );
    expect(html).toContain("Search every chat");
    expect(html).toContain("Quotes find a phrase.");
    expect(html).toContain('aria-label="Bot"');
    expect(html).toContain('aria-label="Kind"');
    expect(html).toContain('aria-label="Time"');
    expect(html).toContain("Back to commands");
  });
});
