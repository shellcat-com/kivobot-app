import { describe, expect, test } from "bun:test";
import type { Bot } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { paletteScore } from "./commands";
import { shellKeyAction, shortcutAllowed } from "./keys";
import { MEDIUM_MIN, WIDE_MIN, widthClassFor } from "./layout";
import {
  documentTitle,
  holdSections,
  rosterSections,
  rowLabel,
  rowLine,
  shortcutOrder,
} from "./roster";
import { releaseRoster, rosterFocus, rosterHeld, rosterPointer } from "./rosterHold";
import { anyDialogOpen, initialShell, useShell } from "./store";
import { ago, minuteTick, minuteTimers, rosterTime, subscribeMinute } from "./time";

function bot(id: string, over: Partial<Bot> = {}, status: Partial<Bot["status"]> = {}): Bot {
  return {
    ...examples.bot,
    id,
    name: id,
    isPrimary: false,
    pinned: false,
    hidden: false,
    snoozedUntil: null,
    ...over,
    status: {
      ...examples.bot.status,
      state: "idle",
      activity: null,
      unread: 0,
      needsYou: false,
      ...status,
    },
  };
}

const at = (minutesAgo: number) =>
  new Date(Date.UTC(2026, 10, 23, 12) - minutesAgo * 60_000).toISOString();

describe("roster order (master plan 8.1)", () => {
  const bots = [
    bot("old", { lastActivityAt: at(300) }),
    bot("kivo", { isPrimary: true, lastActivityAt: at(500) }),
    bot("pinned", { pinned: true, lastActivityAt: at(400) }),
    bot("waiting", { lastActivityAt: at(600) }, { needsYou: true, state: "waiting_approval" }),
    bot("recent", { lastActivityAt: at(1) }),
    bot("hidden", { hidden: true, lastActivityAt: at(0) }),
    bot("asleep", { snoozedUntil: "2099-01-01T00:00:00.000Z", lastActivityAt: at(2) }),
  ];

  test("primary first, then Needs you, then pinned, then by last activity; hidden apart", () => {
    const s = rosterSections(bots);
    expect(s.primary?.id).toBe("kivo");
    expect(s.needsYou.map((b) => b.id)).toEqual(["waiting"]);
    expect(s.pinned.map((b) => b.id)).toEqual(["pinned"]);
    expect(s.rest.map((b) => b.id)).toEqual(["recent", "asleep", "old"]);
    expect(s.hidden.map((b) => b.id)).toEqual(["hidden"]);
    expect(shortcutOrder(s).map((b) => b.id)).toEqual([
      "kivo",
      "waiting",
      "pinned",
      "recent",
      "asleep",
      "old",
    ]);
  });

  test("snoozed bots move to their own group only when the Snoozed group is registered", () => {
    const s = rosterSections(bots, { snoozedGroup: true });
    expect(s.snoozed.map((b) => b.id)).toEqual(["asleep"]);
    expect(s.rest.map((b) => b.id)).toEqual(["recent", "old"]);
  });

  test("search filters by name and job", () => {
    const s = rosterSections([...bots, bot("Scout", { job: "Finds sources" })], {
      query: "sources",
    });
    expect(shortcutOrder(s).map((b) => b.id)).toEqual(["Scout"]);
  });

  test("a row's accessible name has the name, the state in words, and unread (section 10)", () => {
    expect(
      rowLabel(bot("Scout", {}, { state: "working", activity: "Running tests", unread: 2 })),
    ).toBe("Scout, working: Running tests, 2 unread");
    expect(rowLabel(bot("Kivo", { isPrimary: true }, { state: "waiting_user" }))).toBe(
      "Kivo, needs you, your main bot",
    );
  });

  test("a paused or snoozed bot says so in its row's accessible name", () => {
    const now = Date.UTC(2026, 10, 23, 12);
    const later = new Date(now + 3_600_000).toISOString();
    expect(rowLabel(bot("Scout", { paused: true }), now)).toBe("Scout, idle, paused");
    expect(rowLabel(bot("Scout", { snoozedUntil: later }), now)).toBe("Scout, idle, snoozed");
    expect(rowLabel(bot("Scout", { snoozedUntil: at(5) }), now)).toBe("Scout, idle");
  });

  test("a held roster keeps each bot in place; user changes and new bots still show", () => {
    const a = bot("a", { lastActivityAt: at(10) });
    const b = bot("b", { lastActivityAt: at(20) });
    const c = bot("c", { lastActivityAt: at(30) });
    const held = rosterSections([a, b, c]);
    expect(held.rest.map((x) => x.id)).toEqual(["a", "b", "c"]);
    // c becomes the most recent and b needs you: both would move.
    const c2 = { ...c, lastActivityAt: at(1) };
    const b2 = { ...b, status: { ...b.status, needsYou: true, state: "waiting_user" as const } };
    const live = rosterSections([a, b2, c2, bot("d", { lastActivityAt: at(0) })]);
    expect(live.rest.map((x) => x.id)).toEqual(["d", "c", "a"]);
    const shown = holdSections(held, live);
    expect(shown.rest.map((x) => x.id)).toEqual(["a", "b", "c", "d"]);
    expect(shown.needsYou).toEqual([]);
    // The held rows carry live data.
    expect(shown.rest[1]?.status.needsYou).toBe(true);
    // A pin by the user moves the bot at once.
    const pinned = rosterSections([a, { ...b, pinned: true }, c]);
    const afterPin = holdSections(held, pinned);
    expect(afterPin.pinned.map((x) => x.id)).toEqual(["b"]);
    expect(afterPin.rest.map((x) => x.id)).toEqual(["a", "c"]);
    // A deleted bot leaves.
    expect(holdSections(held, rosterSections([a, c])).rest.map((x) => x.id)).toEqual(["a", "c"]);
  });

  test("the window title counts the bots that need you", () => {
    expect(documentTitle(0)).toBe("KivoBot");
    expect(documentTitle(2)).toBe("(2) KivoBot");
  });

  test("roster times share one minute clock", () => {
    expect(minuteTimers()).toBe(0);
    const stops = [subscribeMinute(() => {}), subscribeMinute(() => {})];
    expect(minuteTimers()).toBe(1);
    for (const stop of stops) stop();
    expect(minuteTimers()).toBe(0);
  });

  test("the minute clock stops when its last listener leaves during a tick", () => {
    let ticks = 0;
    const stop = subscribeMinute(() => {
      ticks += 1;
      stop();
    });
    minuteTick();
    expect(ticks).toBe(1);
    expect(minuteTimers()).toBe(0);
    // With a listener left, it goes on.
    const stopOther = subscribeMinute(() => {});
    minuteTick();
    expect(minuteTimers()).toBe(1);
    stopOther();
    expect(minuteTimers()).toBe(0);
  });

  test("the roster's order is held by the pointer or keyboard focus, and a pointer at rest lets go", async () => {
    expect(rosterHeld()).toBe(false);
    rosterPointer(true);
    expect(rosterHeld()).toBe(true);
    // The bot menu closing, or the pointer leaving, lets go.
    rosterPointer(false);
    expect(rosterHeld()).toBe(false);
    rosterFocus(true);
    rosterPointer(true, 5);
    await new Promise((done) => setTimeout(done, 40));
    // The pointer let go by itself; keyboard focus still holds.
    expect(rosterHeld()).toBe(true);
    rosterFocus(false);
    expect(rosterHeld()).toBe(false);
    rosterPointer(true);
    rosterFocus(true);
    releaseRoster();
    expect(rosterHeld()).toBe(false);
  });

  test("a row's line is the action while working, else the last message", () => {
    expect(rowLine(bot("a", {}, { activity: "Reading files", preview: "Old" }))).toBe(
      "Reading files",
    );
    expect(rowLine(bot("a", {}, { preview: "Done with the report" }))).toBe("Done with the report");
  });
});

describe("shortcuts use mod (master plan 8.6)", () => {
  const key = (k: string, mods: { meta?: boolean; ctrl?: boolean; shift?: boolean } = {}) => ({
    key: k,
    metaKey: mods.meta ?? false,
    ctrlKey: mods.ctrl ?? false,
    altKey: false,
    shiftKey: mods.shift ?? false,
  });
  test("Cmd on a Mac, Ctrl elsewhere", () => {
    expect(shellKeyAction(key("k", { meta: true }), "mac")).toEqual({ kind: "palette" });
    expect(shellKeyAction(key("k", { ctrl: true }), "mac")).toBeNull();
    expect(shellKeyAction(key("k", { ctrl: true }), "other")).toEqual({ kind: "palette" });
    expect(shellKeyAction(key("k", { meta: true }), "other")).toBeNull();
  });
  test("each shell shortcut", () => {
    const mac = (k: string) => shellKeyAction(key(k, { meta: true }), "mac");
    expect(mac("n")).toEqual({ kind: "newBot" });
    expect(mac("3")).toEqual({ kind: "switchBot", index: 2 });
    expect(mac(".")).toEqual({ kind: "stop" });
    expect(mac("i")).toEqual({ kind: "panel" });
    expect(mac("b")).toEqual({ kind: "board" });
    expect(mac(",")).toEqual({ kind: "settings" });
    expect(mac("/")).toEqual({ kind: "shortcuts" });
    expect(mac("0")).toBeNull();
    expect(shellKeyAction(key("j", { meta: true, shift: true }), "mac")).toBeNull();
  });
  test("no shortcut before first run is done; only the palette while a dialog is open", () => {
    const app = { ready: true, onboardingDone: true, dialogOpen: false };
    expect(shortcutAllowed({ kind: "settings" }, app)).toBe(true);
    expect(shortcutAllowed({ kind: "palette" }, { ...app, ready: false })).toBe(false);
    expect(shortcutAllowed({ kind: "palette" }, { ...app, onboardingDone: false })).toBe(false);
    expect(shortcutAllowed({ kind: "newBot" }, { ...app, dialogOpen: true })).toBe(false);
    expect(shortcutAllowed({ kind: "switchBot", index: 0 }, { ...app, dialogOpen: true })).toBe(
      false,
    );
    expect(shortcutAllowed({ kind: "palette" }, { ...app, dialogOpen: true })).toBe(true);
  });
  test("each shell dialog counts as open", () => {
    expect(anyDialogOpen(initialShell)).toBe(false);
    for (const open of [
      { paletteOpen: true },
      { shortcutsOpen: true },
      { settingsOpen: true },
      { createBotOpen: true },
      { deleteBotId: "a" },
      { signInConnectionId: "claude" },
    ]) {
      expect(anyDialogOpen({ ...initialShell, ...open })).toBe(true);
    }
  });
  test("the palette matches the label and extra words, not the id", () => {
    const value = "bots:bot:zq81xk";
    expect(paletteScore(value, "sco", ["Scout"])).toBeGreaterThan(0);
    expect(paletteScore(value, "research", ["Scout", "research"])).toBeGreaterThan(0);
    expect(paletteScore(value, "zq81", ["Scout"])).toBe(0);
    expect(paletteScore(value, "bots", ["Scout"])).toBe(0);
  });
});

describe("layout and view state", () => {
  test("the three width classes of 8.11", () => {
    expect(widthClassFor(1440)).toBe("wide");
    expect(widthClassFor(1200)).toBe("wide");
    expect(widthClassFor(1000)).toBe("medium");
    expect(widthClassFor(840)).toBe("medium");
    expect(widthClassFor(390)).toBe("narrow");
  });

  test("the CSS width variants match the layout constants", async () => {
    const css = await Bun.file(
      new URL("../../../../../packages/ui/src/styles.css", import.meta.url),
    ).text();
    expect(css).toContain(`--breakpoint-medium: ${MEDIUM_MIN}px;`);
    expect(css).toContain(`--breakpoint-wide: ${WIDE_MIN}px;`);
  });

  test("opening a bot pushes its chat; Back returns to the roster", () => {
    useShell.setState(initialShell);
    useShell.getState().openBot("a");
    expect(useShell.getState()).toMatchObject({ selectedBotId: "a", narrowView: "chat" });
    useShell.getState().back();
    expect(useShell.getState().narrowView).toBe("roster");
  });

  test("a deleted bot gives way to the first in the roster", () => {
    useShell.setState({ ...initialShell, selectedBotId: "gone" });
    useShell.getState().selectIfMissing(["x", "kivo"], ["kivo", "x"]);
    expect(useShell.getState().selectedBotId).toBe("kivo");
    useShell.getState().selectIfMissing([], []);
    expect(useShell.getState().selectedBotId).toBeNull();
  });

  test("deleting the open bot on a phone returns to the roster, not another bot's chat", () => {
    useShell.setState(initialShell);
    useShell.getState().openBot("gone");
    useShell.getState().setPanel(true);
    useShell.getState().selectIfMissing(["x", "kivo"], ["kivo", "x"]);
    expect(useShell.getState()).toMatchObject({
      selectedBotId: "kivo",
      narrowView: "roster",
      panelOpen: false,
    });
    // A bot that is still there keeps its chat open.
    useShell.getState().openBot("x");
    useShell.getState().selectIfMissing(["x", "kivo"], ["kivo", "x"]);
    expect(useShell.getState()).toMatchObject({ selectedBotId: "x", narrowView: "chat" });
  });
});

describe("times", () => {
  const now = Date.UTC(2026, 10, 23, 12);
  test("roster times are short", () => {
    expect(rosterTime(null, now)).toBe("");
    expect(rosterTime(new Date(now - 10_000).toISOString(), now)).toBe("now");
    expect(rosterTime(new Date(now - 5 * 60_000).toISOString(), now)).toBe("5m");
  });
  test("checked times", () => {
    expect(ago(new Date(now - 2 * 60_000).toISOString(), now)).toBe("2m ago");
    expect(ago(new Date(now - 3 * 3_600_000).toISOString(), now)).toBe("3h ago");
    expect(ago(null, now)).toBeNull();
  });
});
