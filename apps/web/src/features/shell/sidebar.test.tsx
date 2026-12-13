import { beforeEach, describe, expect, test } from "bun:test";
import type { Bot, Connection, ConnectionUsage } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { setSocket } from "../../client/rpc";
import { refreshUsage, useAppStore } from "../../hooks";
import { applyLive } from "../../state/apply";
import { emptyState } from "../../state/types";
import { shellKeyAction } from "./keys";
import { RowLine } from "./RosterRow";
import { rowPreview, rowStatus } from "./roster";
import { shellCommands } from "./shellCommands";
import { readSidebarCollapsed, SIDEBAR_CACHE_KEY, writeSidebarCollapsed } from "./sidebarPrefs";
import { useShell } from "./store";
import { UsageSummaryView } from "./UsageSummary";
import {
  compactNumber,
  limitsNow,
  limitView,
  resetShort,
  resetText,
  totalsText,
  windowName,
  windowTone,
} from "./usageFormat";

function bot(status: Partial<Bot["status"]> = {}, over: Partial<Bot> = {}): Bot {
  return {
    ...examples.bot,
    isPrimary: false,
    ...over,
    status: {
      ...examples.bot.status,
      state: "idle",
      activity: null,
      preview: "",
      unread: 0,
      needsYou: false,
      ...status,
    },
  };
}

describe("roster rows show the last message, and a status only while the bot works or waits", () => {
  test("an idle bot shows the first line of its last message", () => {
    const b = bot({ preview: "\nThe report is ready.\nSecond line" });
    expect(rowStatus(b)).toBeNull();
    expect(rowPreview(b)).toBe("The report is ready.");
  });

  test("an idle bot with no messages shows its job, or a quiet placeholder", () => {
    expect(rowPreview(bot({}, { job: "Research" }))).toBe("Research");
    expect(rowPreview(bot({}, { job: null }))).toBe("");
    expect(renderToStaticMarkup(<RowLine bot={bot({}, { job: null })} />)).toContain(
      "No messages yet",
    );
  });

  test("a working bot shows what it is doing", () => {
    expect(rowStatus(bot({ state: "working", activity: "Running tests" }))).toEqual({
      text: "Running tests",
      tone: "busy",
    });
    expect(rowStatus(bot({ state: "thinking" }))).toEqual({ text: "Thinking", tone: "busy" });
  });

  test("a bot that waits on the user says Needs you, with a mark that is more than colour", () => {
    for (const b of [
      bot({ state: "waiting_approval" }),
      bot({ state: "waiting_user" }),
      bot({ needsYou: true }),
    ]) {
      expect(rowStatus(b)).toEqual({ text: "Needs you", tone: "needsYou" });
    }
    const html = renderToStaticMarkup(<RowLine bot={bot({ needsYou: true })} />);
    expect(html).toContain('data-tone="needsYou"');
    expect(html).toContain("rotate-45");
  });

  test("a queued run held for memory shows its wait even while idle", () => {
    expect(rowStatus(bot({ activity: "Waiting for memory" }))).toEqual({
      text: "Waiting for memory",
      tone: "busy",
    });
  });

  test("done and error show the last message, not a status", () => {
    expect(rowStatus(bot({ state: "done", preview: "All set" }))).toBeNull();
    expect(rowStatus(bot({ state: "error", preview: "Hit a snag" }))).toBeNull();
  });
});

describe("the sidebar folds to a rail", () => {
  beforeEach(() => {
    globalThis.localStorage?.removeItem(SIDEBAR_CACHE_KEY);
  });

  test("mod+backslash toggles it by the key's place, on any layout, and mod+shift+S too", () => {
    const press = (over: Record<string, unknown>) => ({
      key: "\\",
      code: "Backslash",
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      ...over,
    });
    const sidebar = { kind: "sidebar" } as const;
    expect(shellKeyAction(press({}), "mac")).toEqual(sidebar);
    expect(shellKeyAction(press({ metaKey: false, ctrlKey: true }), "other")).toEqual(sidebar);
    // German: the key in that place prints "#". It still folds the roster.
    expect(shellKeyAction(press({ key: "#" }), "mac")).toEqual(sidebar);
    // Layouts that need Alt for a backslash: a typed backslash counts with Alt held. Alt on
    // the backslash key itself (⌘⌥\ types «) is another shortcut, not this one (T35 review).
    expect(shellKeyAction(press({ altKey: true, key: "«" }), "mac")).toBeNull();
    expect(
      shellKeyAction(press({ code: "Digit7", key: "\\", altKey: true, shiftKey: true }), "mac"),
    ).toEqual(sidebar);
    // mod+shift+S, for when mod+\ is taken (1Password).
    expect(shellKeyAction(press({ code: "KeyS", key: "S", shiftKey: true }), "mac")).toEqual(
      sidebar,
    );
    expect(
      shellKeyAction(
        press({ code: "KeyS", key: "S", shiftKey: true, metaKey: false, ctrlKey: true }),
        "other",
      ),
    ).toEqual(sidebar);
    // Not without the main modifier, and not mod+shift+\ (the | key).
    expect(shellKeyAction(press({ metaKey: false }), "mac")).toBeNull();
    expect(shellKeyAction(press({ key: "|", shiftKey: true }), "mac")).toBeNull();
    expect(shellKeyAction(press({ code: "KeyS", key: "s" }), "mac")).toBeNull();
  });

  test("the choice is remembered on this device", () => {
    const store = new Map<string, string>();
    const fake = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { value: fake, configurable: true });
    try {
      expect(readSidebarCollapsed()).toBe(false);
      useShell.getState().setSidebarCollapsed(true);
      expect(store.get(SIDEBAR_CACHE_KEY)).toBe("rail");
      expect(readSidebarCollapsed()).toBe(true);
      useShell.getState().toggleSidebar();
      expect(useShell.getState().sidebarCollapsed).toBe(false);
      expect(readSidebarCollapsed()).toBe(false);
    } finally {
      if (before) Object.defineProperty(globalThis, "localStorage", before);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  test("storage that throws never breaks it", () => {
    const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      get() {
        throw new Error("blocked");
      },
      configurable: true,
    });
    try {
      expect(readSidebarCollapsed()).toBe(false);
      expect(() => writeSidebarCollapsed(true)).not.toThrow();
    } finally {
      if (before) Object.defineProperty(globalThis, "localStorage", before);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  test("the palette offers it, worded for the current state, and not on a phone", () => {
    const base = {
      order: [],
      selected: null,
      settings: null,
      hasBoard: false,
      hasPanel: false,
      sections: [],
      setScheme: () => {},
    };
    const toggle = () => {};
    const open = shellCommands({ ...base, sidebar: { collapsed: false, toggle } });
    expect(open.find((c) => c.id === "sidebar")).toMatchObject({
      label: "Collapse sidebar",
      shortcut: "mod+\\",
    });
    const shut = shellCommands({ ...base, sidebar: { collapsed: true, toggle } });
    expect(shut.find((c) => c.id === "sidebar")?.label).toBe("Expand sidebar");
    expect(shellCommands({ ...base, sidebar: null }).some((c) => c.id === "sidebar")).toBe(false);
  });
});

describe("usage words and numbers", () => {
  const now = Date.parse("2026-11-23T10:00:00");

  test("window names", () => {
    expect(windowName(300)).toBe("5-hour");
    expect(windowName(10080)).toBe("Weekly");
    expect(windowName(1440)).toBe("1-day");
    expect(windowName(120)).toBe("2-hour");
    expect(windowName(45)).toBe("Limit");
    expect(windowName(null)).toBe("Limit");
  });

  test("reset times, as people say them", () => {
    const at = (ms: number) => new Date(now + ms).toISOString();
    expect(resetText(at(45 * 60_000), now)).toBe("Resets in 45 min");
    expect(resetText(at(5 * 3_600_000), now)).toMatch(/^Resets 3:00\sPM$/);
    expect(resetText(at(23 * 3_600_000), now)).toMatch(/^Resets tomorrow, 9:00\sAM$/);
    expect(resetText(at(3 * 86_400_000), now)).toMatch(/^Resets Thu 10:00\sAM$/);
    expect(resetText(at(-60_000), now)).toBeNull();
    expect(resetText(null, now)).toBeNull();
    expect(resetShort(at(3 * 86_400_000), now)).toBe("Thu");
    expect(resetShort(at(10 * 60_000), now)).toBe("10 min");
  });

  test("reset times are in the user's time zone", () => {
    // 2026-11-23 22:30 UTC is 2026-11-24 07:30 in Tokyo and 14:30 in Los Angeles.
    const at = new Date(Date.parse("2026-11-23T22:30:00.000Z")).toISOString();
    const base = Date.parse("2026-11-23T20:00:00.000Z");
    expect(resetText(at, base, { timeZone: "America/Los_Angeles" })).toMatch(/^Resets 2:30\sPM$/);
    expect(resetText(at, base, { timeZone: "Asia/Tokyo" })).toMatch(/^Resets 7:30\sAM$/);
    // Just past midnight in Tokyo, and still the same day in Los Angeles.
    const later = new Date(Date.parse("2026-11-24T16:00:00.000Z")).toISOString();
    expect(resetText(later, base, { timeZone: "Asia/Tokyo" })).toMatch(
      /^Resets tomorrow, 1:00\sAM$/,
    );
    expect(resetShort(at, base, { timeZone: "UTC" })).toMatch(/^10:30\sPM$/);
  });

  test("a summary that ages while the menu is open shows reset windows as empty", () => {
    const limits = {
      state: "close" as const,
      resetsAt: "2026-11-23T11:00:00.000Z",
      windows: [
        { windowMinutes: 300, usedPercent: 90, resetsAt: "2026-11-23T11:00:00.000Z" },
        { windowMinutes: 10080, usedPercent: 30, resetsAt: "2026-11-27T09:00:00.000Z" },
      ],
      updatedAt: "2026-11-23T09:00:00.000Z",
    };
    expect(limitsNow(limits, Date.parse("2026-11-23T10:00:00.000Z"))).toEqual(limits);
    expect(limitsNow(limits, Date.parse("2026-11-23T12:00:00.000Z"))).toEqual({
      ...limits,
      state: "ok",
      resetsAt: null,
      windows: [
        { windowMinutes: 300, usedPercent: 0, resetsAt: null },
        { windowMinutes: 10080, usedPercent: 30, resetsAt: "2026-11-27T09:00:00.000Z" },
      ],
    });
    const stateOnly = { ...limits, windows: [], state: "reached" as const };
    expect(limitsNow(stateOnly, Date.parse("2026-11-23T12:00:00.000Z"))).toMatchObject({
      state: "ok",
      resetsAt: null,
    });
  });

  test("totals and tones", () => {
    expect(compactNumber(980)).toBe("980");
    expect(compactNumber(51_200)).toBe("51.2K");
    expect(
      totalsText({ runs: 1, inputTokens: 0, outputTokens: 0, costUsd: null, costRuns: 0 }),
    ).toBe("1 run");
    expect(
      totalsText({ runs: 3, inputTokens: 50_000, outputTokens: 1_200, costUsd: null, costRuns: 0 }),
    ).toBe("3 runs · 51.2K tokens");
    expect(windowTone(42)).toBe("neutral");
    expect(windowTone(80)).toBe("warning");
    expect(windowTone(100)).toBe("danger");
  });

  test("what a provider's limit line shows", () => {
    const [codex, claude] = examples.usageSummary.connections as [ConnectionUsage, ConnectionUsage];
    const plan = { ...examples.connection, billing: "plan" } as Connection;
    const free = { ...examples.connection, billing: "free" } as Connection;
    expect(limitView(codex, plan)).toEqual({ kind: "windows" });
    expect(limitView(claude, plan)).toEqual({ kind: "state", state: "close" });
    const none = { ...codex, limits: null };
    expect(limitView(none, plan)).toEqual({ kind: "none", text: "Limits show after a run" });
    expect(limitView(none, free)).toEqual({ kind: "none", text: "No limit data" });
  });
});

describe("the usage summary in Your menu", () => {
  const connections: Record<string, Connection> = {
    codex: { ...examples.connection, id: "codex", label: "Codex", billing: "plan" },
    claude: { ...examples.connection, id: "claude", label: "Claude Code", billing: "plan" },
    opencode: { ...examples.connection, id: "opencode", label: "OpenCode", billing: "free" },
  };
  const now = Date.parse("2026-11-23T10:00:00.000Z");
  const view = (usage: Parameters<typeof UsageSummaryView>[0]["usage"], error = false) =>
    renderToStaticMarkup(
      <UsageSummaryView usage={usage} error={error} connections={connections} now={now} />,
    );

  test("shows a skeleton until the summary arrives, and a line when it cannot load", () => {
    expect(view(null)).toContain("Loading usage");
    expect(view(null, true)).toContain("Usage is not available right now.");
  });

  test("shows each provider: windows with percentages, a state, or no data", () => {
    const summary = {
      ...examples.usageSummary,
      connections: [
        ...examples.usageSummary.connections,
        {
          connectionId: "opencode",
          limits: null,
          today: { runs: 0, inputTokens: 0, outputTokens: 0, costUsd: null, costRuns: 0 },
        },
      ],
    };
    // The summary arrives as a live event, the way the daemon sends it.
    const state = applyLive({ ...emptyState() }, { type: "usage.updated", summary });
    expect(state.usage).toEqual(summary);
    const html = view(state.usage);
    expect(html).toContain("Codex");
    expect(html).toContain("5-hour");
    expect(html).toContain("42%");
    expect(html).toContain("Weekly");
    expect(html).toContain("18%");
    expect(html).toContain("Claude Code");
    expect(html).toContain("Close to limit");
    expect(html).toContain("OpenCode");
    expect(html).toContain("No limit data");
    expect(html).toContain("Today · 5 runs · 77.1K tokens");
  });

  test("a failed request is kept in the store, so every view of the summary says so", async () => {
    useAppStore.setState({ ...emptyState() });
    setSocket(null);
    await refreshUsage();
    expect(useAppStore.getState().usageError).toBe(true);
    // The next summary from the daemon clears it.
    useAppStore.setState((s) =>
      applyLive(s, { type: "usage.updated", summary: examples.usageSummary }),
    );
    expect(useAppStore.getState().usageError).toBe(false);
  });

  test("says so when no provider is connected", () => {
    expect(view({ ...examples.usageSummary, connections: [] })).toContain(
      "No provider is connected yet.",
    );
  });
});
