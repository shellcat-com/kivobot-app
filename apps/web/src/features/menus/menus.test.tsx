import { beforeEach, describe, expect, test } from "bun:test";
import type { Bot } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { useAppStore } from "../../hooks";
import { menuCommands } from "./commands";
import { whenText } from "./format";
import { itemCount, menuGroups } from "./items";
import { SheetBody } from "./MenuSheet";
import { marksFor, markWords, RowMarkView } from "./RowMark";
import { CustomSnooze } from "./SnoozePicker";
import {
  daysBetween,
  fromWall,
  monthGrid,
  nextMonday,
  notBeforeToday,
  parseClock,
  parseWhen,
  sameDay,
  snoozePresets,
  snoozePresetsIn,
  toWall,
  whenParts,
} from "./snooze";
import { latestUndo, runLatestUndo, useUndo } from "./undo";
import { asUserWake, noteWakes, useWoken, wokenBetween } from "./woken";

function bot(over: Partial<Bot> = {}, status: Partial<Bot["status"]> = {}): Bot {
  return {
    ...examples.bot,
    id: "scout",
    name: "Scout",
    isPrimary: false,
    pinned: false,
    hidden: false,
    paused: false,
    snoozedUntil: null,
    ...over,
    status: { ...examples.bot.status, state: "idle", unread: 0, needsYou: false, ...status },
  };
}

// Wednesday 25 November 2026, local time.
const day = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m);
const WED_2PM = day(25, 14);

const ids = (groups: ReturnType<typeof menuGroups>) => groups.map((g) => g.map((e) => e.id));

describe("bot menu items (master plan 8.10)", () => {
  test("four groups, twelve items, Delete last and alone", () => {
    const groups = menuGroups(bot(), { hasPanel: true });
    expect(ids(groups)).toEqual([
      ["newConversation", "pin", "markUnread", "snooze", "pause"],
      ["handOff", "copy", "rename", "changeAvatar"],
      ["details", "hide"],
      ["delete"],
    ]);
    expect(itemCount(groups)).toBe(12);
  });

  test("each toggle shows the item that applies now", () => {
    const groups = menuGroups(bot({ pinned: true, paused: true, hidden: true }, { unread: 2 }), {
      hasPanel: true,
    });
    const flat = groups.flat().map((e) => e.id);
    expect(flat).toContain("unpin");
    expect(flat).toContain("markRead");
    expect(flat).toContain("resume");
    expect(flat).toContain("unhide");
    expect(flat).not.toContain("pin");
    expect(flat).not.toContain("pause");
  });

  test("items that do not apply are hidden: Pin and Snooze for the primary bot, Details without a panel", () => {
    const groups = menuGroups(bot({ isPrimary: true }), { hasPanel: false });
    const flat = groups.flat().map((e) => e.id);
    expect(flat).not.toContain("pin");
    expect(flat).not.toContain("snooze");
    expect(flat).not.toContain("details");
    expect(itemCount(groups)).toBeLessThanOrEqual(12);
  });

  test("the phone sheet lists the same items, 44 px rows, Delete in the danger colour", () => {
    useAppStore.setState({ bots: {} });
    const html = renderToStaticMarkup(
      <SheetBody bot={bot()} page="main" setPage={() => {}} close={() => {}} />,
    );
    const rows = [...html.matchAll(/data-testid="bot-menu-([a-zA-Z]+)"/g)].map((m) => m[1]);
    expect(rows).toEqual([
      "newConversation",
      "pin",
      "markUnread",
      "snooze",
      "pause",
      "handOff",
      "copy",
      "rename",
      "changeAvatar",
      "hide",
      "delete",
    ]);
    expect(html).toContain("min-h-(--menu-row-height)");
    expect(html).toMatch(/data-testid="bot-menu-delete"[^>]*class="[^"]*text-danger/);
    expect(html).toContain("Hand off…");
    expect(html).toContain("Rename…");
  });

  test("the sheet's Snooze page lists the presets with their times and Custom", () => {
    const html = renderToStaticMarkup(
      <SheetBody bot={bot()} page="snooze" setPage={() => {}} close={() => {}} />,
    );
    for (const id of ["oneHour", "threeHours", "tomorrow", "nextWeek", "custom"]) {
      expect(html).toContain(`data-testid="snooze-${id}"`);
    }
    expect(html).not.toContain('data-testid="snooze-wake"');
    expect(html).toContain("Back");
  });

  test("the sheet's Copy page has the five copy items", () => {
    const html = renderToStaticMarkup(
      <SheetBody bot={bot()} page="copy" setPage={() => {}} close={() => {}} />,
    );
    for (const label of [
      "Chat as Markdown",
      "Last answer",
      "Link to this bot",
      "Folder path",
      "Bot ID",
    ]) {
      expect(html).toContain(label);
    }
  });

  test("every menu item is in the palette, without the ones the shell already lists", () => {
    const commands = menuCommands(bot(), WED_2PM, true);
    const labels = commands.map((c) => c.label);
    expect(labels).toContain("Pin: Scout");
    expect(labels).toContain("Mark unread: Scout");
    expect(labels).toContain("Pause bot: Scout");
    expect(labels).toContain("Rename: Scout");
    expect(labels).toContain("Change avatar: Scout");
    expect(labels).toContain("Hide bot: Scout");
    expect(labels).toContain("Copy Bot ID: Scout");
    expect(labels.filter((l) => l.startsWith("Snooze Scout:"))).toHaveLength(6);
    for (const gone of ["New conversation", "Details", "Delete", "Hand off"]) {
      expect(labels.some((l) => l.startsWith(gone))).toBe(false);
    }
    expect(new Set(commands.map((c) => c.id)).size).toBe(commands.length);
  });
});

describe("snooze times (master plan 4.19)", () => {
  test("each preset resolves to a real time", () => {
    const presets = snoozePresets(WED_2PM);
    expect(presets.map((p) => p.id)).toEqual([
      "oneHour",
      "threeHours",
      "evening",
      "tomorrow",
      "nextWeek",
    ]);
    const at = Object.fromEntries(presets.map((p) => [p.id, p.at.getTime()]));
    expect(at.oneHour).toBe(day(25, 15).getTime());
    expect(at.threeHours).toBe(day(25, 17).getTime());
    expect(at.evening).toBe(day(25, 18).getTime());
    expect(at.tomorrow).toBe(day(26, 9).getTime());
    expect(at.nextWeek).toBe(day(30, 9).getTime());
  });

  test("In 1 hour rounds up to the next whole minute", () => {
    const at = snoozePresets(new Date(2026, 10, 25, 14, 7, 30))[0]?.at;
    expect(at?.getTime()).toBe(day(25, 15, 8).getTime());
  });

  test("This evening is left out once it is less than an hour away", () => {
    expect(snoozePresets(day(25, 17, 30)).map((p) => p.id)).not.toContain("evening");
  });

  test("Tomorrow after midnight means the coming morning", () => {
    const tomorrow = (now: Date) => snoozePresets(now).find((p) => p.id === "tomorrow")?.at;
    expect(tomorrow(day(26, 0, 30))?.getTime()).toBe(day(26, 9).getTime());
    expect(tomorrow(day(26, 5, 59))?.getTime()).toBe(day(26, 9).getTime());
    expect(tomorrow(day(26, 6, 0))?.getTime()).toBe(day(27, 9).getTime());
    expect(tomorrow(day(25, 23, 50))?.getTime()).toBe(day(26, 9).getTime());
  });

  test("a typed tomorrow follows the Tomorrow preset, after midnight too", () => {
    for (const now of [day(26, 0, 30), day(26, 5, 59), day(26, 6, 0), day(25, 23, 50), WED_2PM]) {
      const preset = snoozePresets(now)
        .find((p) => p.id === "tomorrow")
        ?.at.getTime();
      for (const word of ["tom", "tmr", "tmrw", "tomorrow"]) {
        expect(parseWhen(word, now)?.getTime()).toBe(preset);
      }
    }
    // At 12:30 AM "tomorrow 8pm" is this evening, the same day the preset means.
    expect(parseWhen("tomorrow 8pm", day(26, 0, 30))?.getTime()).toBe(day(26, 20).getTime());
  });

  test("Next week is next Monday at 9:00 AM", () => {
    expect(nextMonday(day(28, 20)).getTime()).toBe(day(30, 9).getTime()); // Saturday
    expect(nextMonday(day(30, 8)).getTime()).toBe(new Date(2026, 11, 7, 9).getTime()); // Monday
  });

  test("on a Sunday, Next week is the Monday after next, not the same time as Tomorrow", () => {
    const sunday = day(29, 20);
    const at = Object.fromEntries(snoozePresets(sunday).map((p) => [p.id, p.at.getTime()]));
    expect(at.tomorrow).toBe(day(30, 9).getTime());
    expect(at.nextWeek).toBe(new Date(2026, 11, 7, 9).getTime());
    // Every day of the week: Next week is a Monday, at least two days away, and after Tomorrow.
    for (let d = 23; d <= 29; d++) {
      for (const hour of [1, 14]) {
        const now = day(d, hour);
        const presets = snoozePresets(now);
        const next = presets.find((p) => p.id === "nextWeek")?.at as Date;
        const tomorrow = presets.find((p) => p.id === "tomorrow")?.at as Date;
        expect(next.getDay()).toBe(1);
        expect(daysBetween(now, next)).toBeGreaterThanOrEqual(2);
        expect(next.getTime()).toBeGreaterThan(tomorrow.getTime());
      }
    }
  });

  test("calendar keys stop at today: focus never lands on a past day", () => {
    const today = WED_2PM;
    expect(sameDay(notBeforeToday(day(24, 9), today), today)).toBe(true); // Left from today
    expect(sameDay(notBeforeToday(day(18, 9), today), today)).toBe(true); // Up a week
    expect(sameDay(notBeforeToday(new Date(2026, 9, 26), today), today)).toBe(true); // Page Up
    expect(notBeforeToday(day(25, 0), today).getTime()).toBe(day(25, 0).getTime());
    expect(notBeforeToday(day(26, 9), today).getTime()).toBe(day(26, 9).getTime());
  });

  test("times are written as people say them", () => {
    expect(whenParts(day(25, 18), WED_2PM, "en-US")).toEqual({ kind: "today", time: "6:00 PM" });
    expect(whenParts(day(26, 9), WED_2PM, "en-US")).toEqual({
      kind: "tomorrow",
      time: "9:00 AM",
    });
    expect(whenParts(day(30, 9), WED_2PM, "en-US")).toEqual({
      kind: "week",
      day: "Mon",
      time: "9:00 AM",
    });
    expect(whenParts(new Date(2026, 11, 9, 9), WED_2PM, "en-US").kind).toBe("later");
  });

  test("typed times: days, clock times, spans, and dates", () => {
    const at = (text: string) => parseWhen(text, WED_2PM)?.getTime() ?? null;
    expect(at("sat 9am")).toBe(day(28, 9).getTime());
    expect(at("Saturday")).toBe(day(28, 9).getTime());
    expect(at("tom")).toBe(day(26, 9).getTime());
    expect(at("tomorrow 8pm")).toBe(day(26, 20).getTime());
    expect(at("wed 8pm")).toBe(new Date(2026, 11, 2, 20).getTime());
    expect(at("in 2 hours")).toBe(day(25, 16).getTime());
    expect(at("for 2 weeks")).toBe(new Date(2026, 11, 9, 14).getTime());
    expect(at("30m")).toBe(day(25, 14, 30).getTime());
    expect(at("tonight")).toBe(day(25, 20).getTime());
    expect(at("this evening")).toBe(day(25, 18).getTime());
    expect(at("9:30")).toBe(day(26, 9, 30).getTime());
    expect(at("5 pm")).toBe(day(25, 17).getTime());
    expect(at("dec 3")).toBe(new Date(2026, 11, 3, 9).getTime());
    expect(at("3 dec 5pm")).toBe(new Date(2026, 11, 3, 17).getTime());
    expect(at("jan 2")).toBe(new Date(2027, 0, 2, 9).getTime());
    expect(at("2026-12-03 14:00")).toBe(new Date(2026, 11, 3, 14).getTime());
    expect(at("next week")).toBe(day(30, 9).getTime());
    expect(at("")).toBeNull();
    expect(at("whenever")).toBeNull();
    expect(at("feb 30")).toBeNull();
    expect(at("25pm")).toBeNull();
  });

  test("clock words", () => {
    expect(parseClock("noon")).toEqual({ hour: 12, minute: 0 });
    expect(parseClock("12am")).toEqual({ hour: 0, minute: 0 });
    expect(parseClock("12pm")).toEqual({ hour: 12, minute: 0 });
    expect(parseClock("7.45p")).toEqual({ hour: 19, minute: 45 });
    expect(parseClock("13am")).toBeNull();
  });

  test("the month grid has six Monday-first weeks", () => {
    const grid = monthGrid(new Date(2026, 10, 1));
    expect(grid).toHaveLength(42);
    expect(grid[0]?.getDay()).toBe(1);
    expect(grid[6]?.getDate()).toBe(1); // 1 November 2026 is a Sunday
  });

  test("snooze times follow Settings.timeZone, not this computer's zone", () => {
    const now = new Date(Date.UTC(2026, 10, 25, 14, 0)); // 23:00 in Tokyo, 9:00 in New York
    const tokyo = "Asia/Tokyo";
    const wall = toWall(now, tokyo);
    expect([wall.getDate(), wall.getHours()]).toEqual([25, 23]);
    expect(fromWall(wall, tokyo).getTime()).toBe(now.getTime());
    const tomorrow = snoozePresetsIn(now, tokyo).find((p) => p.id === "tomorrow")?.at;
    expect(tomorrow?.toISOString()).toBe("2026-11-26T00:00:00.000Z"); // 9:00 in Tokyo
    expect(whenText(tomorrow as Date, now, "en-US", tokyo)).toBe("Tomorrow, 9:00 AM");
    const york = snoozePresetsIn(now, "America/New_York").find((p) => p.id === "evening")?.at;
    expect(york?.toISOString()).toBe("2026-11-25T23:00:00.000Z"); // 18:00 in New York
    // An unknown zone falls back to this computer's clock.
    expect(toWall(now, "Not/AZone").getTime()).toBe(now.getTime());
  });

  test("the custom picker: a calendar with past days disabled, a field, and the resolved time", () => {
    const html = renderToStaticMarkup(<CustomSnooze bot={bot()} onDone={() => {}} now={WED_2PM} />);
    expect(html).toContain('data-testid="snooze-calendar"');
    expect([...html.matchAll(/data-day="/g)]).toHaveLength(42);
    // 23 and 24 November are past; 25 November is today.
    expect(html).toMatch(
      /aria-label="Tuesday, November 24"[^>]*disabled=""|disabled=""[^>]*aria-label="Tuesday, November 24"/,
    );
    expect(html).toContain('data-testid="snooze-field"');
    expect(html).toContain("Until Tomorrow, 9:00 AM");
    expect(html).toContain('aria-pressed="true"');
  });
});

describe("marks and Back from snooze", () => {
  test("Paused and Snoozed are words and icons, and the row describes them", () => {
    const until = day(26, 9).toISOString();
    const marks = marksFor(bot({ paused: true, snoozedUntil: until }), false, WED_2PM);
    const html = renderToStaticMarkup(<RowMarkView marks={marks} now={WED_2PM} />);
    expect(html).toContain('data-testid="mark-paused"');
    expect(html).toContain("Paused");
    expect(html).toContain('data-testid="mark-snoozed"');
    expect(html).toContain("Tomorrow, ");
    expect(markWords(marks, WED_2PM)).toMatch(/^Snoozed until Tomorrow, .*\. Paused/);
    expect(markWords(marksFor(bot(), false, WED_2PM), WED_2PM)).toBeNull();
  });

  test("a bot the daemon woke gets the mark; a wake the user asked for does not", () => {
    useWoken.setState({ ids: {}, userWakes: {} });
    const asleep = {
      a: bot({ id: "a", snoozedUntil: "2099-01-01T00:00:00.000Z" }),
      b: bot({ id: "b", snoozedUntil: "2099-01-01T00:00:00.000Z" }),
    };
    const awake = { a: bot({ id: "a" }), b: bot({ id: "b" }) };
    expect(wokenBetween(asleep, awake)).toEqual(["a", "b"]);
    useWoken.getState().expectUserWake("b");
    noteWakes(asleep, awake);
    expect(useWoken.getState().ids).toEqual({ a: true });
    expect(useWoken.getState().userWakes).toEqual({});
    // Snoozed again: the mark goes.
    noteWakes(awake, { ...awake, a: bot({ id: "a", snoozedUntil: "2099-01-01T00:00:00.000Z" }) });
    expect(useWoken.getState().ids).toEqual({});
  });

  test("a wake that fails or changes nothing does not hide the next real mark", async () => {
    useWoken.setState({ ids: {}, userWakes: {} });
    const asleep = { a: bot({ id: "a", snoozedUntil: "2099-01-01T00:00:00.000Z" }) };
    const awake = { a: bot({ id: "a" }) };

    // The call fails: the bot is still snoozed, and the daemon wakes it later.
    const failed = asUserWake("a", async () => {
      expect(useWoken.getState().userWakes).toEqual({ a: true });
      throw new Error("offline");
    });
    await expect(failed).rejects.toThrow("offline");
    expect(useWoken.getState().userWakes).toEqual({});
    noteWakes(asleep, awake);
    expect(useWoken.getState().ids).toEqual({ a: true });

    // The bot was already awake, so the call changed nothing.
    useWoken.setState({ ids: {}, userWakes: {} });
    await asUserWake("a", async () => awake.a);
    expect(useWoken.getState().userWakes).toEqual({});
    noteWakes(asleep, awake);
    expect(useWoken.getState().ids).toEqual({ a: true });

    // A wake that works still gets no mark: the new state arrives before the call returns.
    useWoken.setState({ ids: {}, userWakes: {} });
    await asUserWake("a", async () => {
      noteWakes(asleep, awake);
      return awake.a;
    });
    expect(useWoken.getState().ids).toEqual({});
    expect(useWoken.getState().userWakes).toEqual({});
  });
});

describe("undo", () => {
  beforeEach(() => useUndo.setState({ entries: [] }));

  test("a newer action replaces the older notice, and mod+Z runs it once", async () => {
    const done: string[] = [];
    useUndo.getState().push("Unpinned Scout", async () => done.push("pin"));
    useUndo.getState().push("Hid Scout", async () => done.push("show"));
    expect(useUndo.getState().entries.map((e) => e.text)).toEqual(["Hid Scout"]);
    expect(runLatestUndo()).toBe(true);
    expect(runLatestUndo()).toBe(false);
    await Promise.resolve();
    expect(done).toEqual(["show"]);
    expect(latestUndo(useUndo.getState().entries)).toBeNull();
  });
});
