import { describe, expect, test } from "bun:test";
import type { Bot } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { whenText } from "../menus/format";
import { PrimaryBotHero } from "./PrimaryBotHero";
import { heroLabel, heroStatus } from "./roster";
import { SidebarResizer } from "./SidebarResizer";

// T48: the Kivo card says what Kivo is doing, never its last message.

const NOW = Date.parse("2026-11-24T10:00:00Z");

function kivo(status: Partial<Bot["status"]> = {}, over: Partial<Bot> = {}): Bot {
  return {
    ...examples.bot,
    name: "Kivo",
    isPrimary: true,
    paused: false,
    snoozedUntil: null,
    ...over,
    status: {
      ...examples.bot.status,
      state: "idle",
      activity: null,
      preview: "Here is the long reply you asked for.",
      unread: 0,
      needsYou: false,
      ...status,
    },
  };
}

describe("heroStatus", () => {
  test("Needs you comes first, for a card or a waiting state", () => {
    for (const b of [
      kivo({ needsYou: true }),
      kivo({ state: "waiting_approval", activity: "Run rm -rf build" }),
      kivo({ state: "waiting_user" }),
      // Even a paused or snoozed bot with a card says it needs you.
      kivo({ needsYou: true }, { paused: true }),
    ]) {
      expect(heroStatus(b, NOW)).toEqual({
        kind: "needsYou",
        text: "Needs you",
        tone: "needsYou",
      });
    }
  });

  test("Paused, before Snoozed and before work", () => {
    const later = new Date(NOW + 3_600_000).toISOString();
    expect(
      heroStatus(kivo({ state: "working" }, { paused: true, snoozedUntil: later }), NOW),
    ).toMatchObject({ kind: "paused", text: "Paused" });
  });

  test("Snoozed until a time, while the snooze lasts", () => {
    const later = new Date(NOW + 3_600_000).toISOString();
    const status = heroStatus(kivo({}, { snoozedUntil: later }), NOW);
    expect(status.kind).toBe("snoozed");
    expect(status.text).toBe(`Snoozed until ${whenText(new Date(later), new Date(NOW))}`);
    // A snooze that has ended no longer counts.
    const earlier = new Date(NOW - 60_000).toISOString();
    expect(heroStatus(kivo({}, { snoozedUntil: earlier }), NOW).kind).toBe("ready");
  });

  test("Working on an activity, cut to its first line", () => {
    expect(heroStatus(kivo({ state: "working", activity: "Running tests" }), NOW)).toEqual({
      kind: "workingOn",
      text: "Working on Running tests",
      tone: "busy",
    });
    expect(
      heroStatus(kivo({ state: "working", activity: "\n  Reading files  \nmore" }), NOW).text,
    ).toBe("Working on Reading files");
  });

  test("a blocked run shows what it waits for alone, in the Needs you tone", () => {
    expect(heroStatus(kivo({ state: "blocked", activity: "Waiting for memory" }), NOW)).toEqual({
      kind: "blocked",
      text: "Waiting for memory",
      tone: "needsYou",
    });
    expect(heroStatus(kivo({ state: "blocked" }), NOW)).toEqual({
      kind: "blocked",
      text: "Blocked",
      tone: "needsYou",
    });
    // Paused still comes first.
    expect(heroStatus(kivo({ state: "blocked" }, { paused: true }), NOW).kind).toBe("paused");
  });

  test("Working, when there is no activity", () => {
    expect(heroStatus(kivo({ state: "working" }), NOW)).toMatchObject({
      kind: "working",
      text: "Working",
    });
    expect(heroStatus(kivo({ state: "working", activity: "  " }), NOW).text).toBe("Working");
  });

  test("Thinking", () => {
    expect(heroStatus(kivo({ state: "thinking" }), NOW)).toEqual({
      kind: "thinking",
      text: "Thinking",
      tone: "busy",
    });
  });

  test("Last run failed, when the bot is in error", () => {
    expect(heroStatus(kivo({ state: "error" }), NOW)).toMatchObject({
      kind: "failed",
      text: "Last run failed",
    });
  });

  test("Offline, when the bot's program cannot be reached", () => {
    expect(heroStatus(kivo({ state: "offline" }), NOW)).toEqual({
      kind: "offline",
      text: "Offline",
      tone: "quiet",
    });
  });

  test("Ready otherwise, whatever the last message or the counts say", () => {
    for (const state of ["idle", "done"] as const) {
      expect(heroStatus(kivo({ state, unread: 0 }), NOW)).toEqual({
        kind: "ready",
        text: "Ready",
        tone: "quiet",
      });
    }
    // A queued run's wait while idle is not work yet.
    expect(heroStatus(kivo({ activity: "Waiting for memory" }), NOW).text).toBe("Ready");
  });
});

describe("the Kivo card", () => {
  test("shows the status, never the last message or a bare count", () => {
    for (const b of [
      kivo(),
      kivo({ unread: 3 }),
      kivo({ state: "working", activity: "Running tests" }),
      kivo({ preview: "0" }),
    ]) {
      const html = renderToStaticMarkup(
        <PrimaryBotHero bot={b} selected={false} now={NOW} onOpen={() => {}} />,
      );
      expect(html).toContain('data-testid="hero-status"');
      // The text a person sees: what sits between the tags.
      const shown = [...html.matchAll(/>([^<]+)</g)].map((m) => m[1]);
      expect(shown).not.toContain(b.status.preview);
      expect(shown).not.toContain("0");
      expect(shown).toContain(heroStatus(b, NOW).text);
    }
  });

  test("Needs you carries the diamond mark, so it is more than colour", () => {
    const html = renderToStaticMarkup(
      <PrimaryBotHero
        bot={kivo({ needsYou: true })}
        selected={false}
        now={NOW}
        onOpen={() => {}}
      />,
    );
    expect(html).toContain('data-status="needsYou"');
    expect(html).toContain("rotate-45");
    expect(html).toContain(">Needs you<");
  });

  test("a blocked run carries the same mark and tone", () => {
    const html = renderToStaticMarkup(
      <PrimaryBotHero
        bot={kivo({ state: "blocked", activity: "Waiting for memory" })}
        selected={false}
        now={NOW}
        onOpen={() => {}}
      />,
    );
    expect(html).toContain('data-status="blocked"');
    expect(html).toContain('data-tone="needsYou"');
    expect(html).toContain("rotate-45");
    expect(html).toContain(">Waiting for memory<");
  });

  test("its accessible name says the status the card shows", () => {
    expect(heroLabel(kivo(), NOW)).toBe("Kivo, idle, your main bot, Ready");
    expect(heroLabel(kivo({ state: "working", activity: "Running tests" }), NOW)).toBe(
      "Kivo, working: Running tests, your main bot, Working on Running tests",
    );
    expect(heroLabel(kivo({}, { paused: true }), NOW)).toBe("Kivo, idle, paused, your main bot");
    // The name already says it: no repeat.
    expect(heroLabel(kivo({ needsYou: true, state: "waiting_user" }), NOW)).toBe(
      "Kivo, needs you, your main bot",
    );
    const html = renderToStaticMarkup(
      <PrimaryBotHero bot={kivo()} selected={false} now={NOW} onOpen={() => {}} />,
    );
    expect(html).toContain('aria-label="Kivo, idle, your main bot, Ready"');
  });
});

describe("the resize edge", () => {
  test("is a labelled vertical separator with its range and value", () => {
    const html = renderToStaticMarkup(<SidebarResizer width={304} max={420} />);
    expect(html).toContain('role="separator"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-orientation="vertical"');
    expect(html).toContain('aria-label="Resize sidebar"');
    expect(html).toContain('aria-valuemin="240"');
    expect(html).toContain('aria-valuemax="420"');
    expect(html).toContain('aria-valuenow="304"');
    expect(html).toContain('aria-valuetext="304 pixels"');
    expect(html).toContain("cursor-col-resize");
  });

  test("its top value is the widest the roster may be now", () => {
    const html = renderToStaticMarkup(<SidebarResizer width={400} max={400} />);
    expect(html).toContain('aria-valuemax="400"');
    expect(html).toContain('aria-valuetext="400 pixels"');
  });
});
