import { describe, expect, test } from "bun:test";
import type { LiveEvent, ProviderLimits } from "@kivobot/contracts";
import { FakeClock } from "../clock";
import { createMemoryStore, testRuntime } from "../testing";
import { expireLimits, type Limits, mergeLimits } from "./limits";
import type { LimitsFile } from "./service";

const avatar = { shape: "crane", color: "teal" } as const;

function memoryFile(start: Record<string, ProviderLimits> = {}) {
  const saved: Array<Record<string, ProviderLimits>> = [];
  const file: LimitsFile = {
    load: () => start,
    save: (limits) => {
      saved.push(structuredClone(limits));
    },
  };
  return { file, saved };
}

function setup(file?: LimitsFile, clock = new FakeClock(Date.parse("2026-11-23T10:00:00.000Z"))) {
  const store = createMemoryStore();
  const t = testRuntime({ store, clock, overrides: file ? { limitsFile: file } : {} });
  const live: LiveEvent[] = [];
  t.runtime.hub.subscribe({ live: (event) => live.push(event) });
  const bot = t.runtime.bots.create({ name: "Kivo", avatar, connectionId: "mock-a" });
  let n = 0;
  const send = (text: string, botId = bot.id) =>
    t.runtime.orchestrator.send({ botId, text, clientId: `c${++n}` });
  return { ...t, bot, live, send, clock };
}

describe("usage summary", () => {
  test("a run's limits are kept for its connection, on disk, and sent to the page", async () => {
    const { file, saved } = memoryFile();
    const t = setup(file);
    const { run } = t.send("/mock limits 62 31");
    await t.runtime.orchestrator.whenEnded(run.id);

    const limits = t.runtime.usage.limitsOf("mock-a");
    expect(limits).toMatchObject({
      state: "ok",
      windows: [
        { windowMinutes: 300, usedPercent: 62 },
        { windowMinutes: 10080, usedPercent: 31 },
      ],
      updatedAt: "2026-11-23T10:00:00.000Z",
    });
    expect(saved.at(-1)?.["mock-a"]).toEqual(limits ?? undefined);
    const updates = t.live.filter((e) => e.type === "usage.updated");
    // Once for the limits, once when the run ended.
    expect(updates.length).toBeGreaterThanOrEqual(2);
    const last = updates.at(-1);
    expect(last?.type === "usage.updated" && last.summary.today.runs).toBe(1);
  });

  test("today's totals add up each started run, per connection and in all", async () => {
    const t = setup();
    const second = t.runtime.bots.create({ name: "Scout", avatar, connectionId: "mock-b" });
    for (const [text, botId] of [
      ["/mock hello", t.bot.id],
      ["/mock hello", t.bot.id],
      ["/mock limits state close", second.id],
    ] as const) {
      const { run } = t.send(text, botId);
      await t.runtime.orchestrator.whenEnded(run.id);
    }
    const summary = t.runtime.usage.summary();
    expect(summary.day).toBe("2026-11-23");
    expect(summary.today).toEqual({
      runs: 3,
      inputTokens: 120 + 120 + 1200,
      outputTokens: 40 + 40 + 300,
      costUsd: null,
      costRuns: 0,
    });
    const a = summary.connections.find((c) => c.connectionId === "mock-a");
    const b = summary.connections.find((c) => c.connectionId === "mock-b");
    expect(a).toMatchObject({ limits: null, today: { runs: 2, inputTokens: 240 } });
    expect(b).toMatchObject({ limits: { state: "close", windows: [] }, today: { runs: 1 } });
    // Mock C is not installed and has nothing to show.
    expect(summary.connections.some((c) => c.connectionId === "mock-c")).toBe(false);
  });

  test("runs from another day are left out", async () => {
    const clock = new FakeClock(Date.parse("2026-11-22T23:00:00.000Z"));
    const t = setup(undefined, clock);
    const { run } = t.send("/mock hello");
    await t.runtime.orchestrator.whenEnded(run.id);
    expect(t.runtime.usage.summary().today.runs).toBe(1);
    clock.advance(2 * 60 * 60 * 1000);
    const summary = t.runtime.usage.summary();
    expect(summary.day).toBe("2026-11-23");
    expect(summary.today.runs).toBe(0);
  });

  test("limits saved before a restart come back", () => {
    const kept: ProviderLimits = {
      state: "reached",
      resetsAt: "2026-11-23T12:00:00.000Z",
      windows: [],
      updatedAt: "2026-11-23T09:00:00.000Z",
    };
    const t = setup(memoryFile({ "mock-b": kept }).file);
    expect(t.runtime.usage.summary().connections.find((c) => c.connectionId === "mock-b")).toEqual({
      connectionId: "mock-b",
      limits: kept,
      today: { runs: 0, inputTokens: 0, outputTokens: 0, costUsd: null, costRuns: 0 },
    });
  });
});

describe("limits over time", () => {
  const now = Date.parse("2026-11-23T10:00:00.000Z");
  const hours = (n: number) => new Date(now + n * 3_600_000).toISOString();
  const codex = (
    five: number,
    week: number,
    fiveReset = hours(2),
    weekReset = hours(50),
  ): Limits => ({
    state: "ok",
    resetsAt: null,
    windows: [
      { windowMinutes: 300, usedPercent: five, resetsAt: fiveReset },
      { windowMinutes: 10080, usedPercent: week, resetsAt: weekReset },
    ],
  });

  test("a window that has reset is empty again, and the state follows the windows", () => {
    const close: Limits = { ...codex(90, 30, hours(-1)), state: "close", resetsAt: hours(-1) };
    expect(expireLimits(close, now)).toEqual({
      state: "ok",
      resetsAt: null,
      windows: [
        { windowMinutes: 300, usedPercent: 0, resetsAt: null },
        { windowMinutes: 10080, usedPercent: 30, resetsAt: hours(50) },
      ],
    });
    // A state with no figures is OK once its reset time has passed.
    const reached: Limits = { state: "reached", resetsAt: hours(-1), windows: [] };
    expect(expireLimits(reached, now)).toEqual({
      state: "ok",
      resetsAt: null,
      windows: [],
    });
    // Nothing has reset: the same object comes back.
    const fresh = codex(40, 20);
    expect(expireLimits(fresh, now)).toBe(fresh);
  });

  test("a sparse update merges window by window, and the fullest window sets the state", () => {
    const merged = mergeLimits(
      codex(40, 85),
      {
        state: "ok",
        resetsAt: null,
        windows: [{ windowMinutes: 300, usedPercent: 50, resetsAt: hours(2) }],
      },
      now,
    );
    expect(merged).toEqual({
      state: "close",
      resetsAt: hours(50),
      windows: [
        { windowMinutes: 300, usedPercent: 50, resetsAt: hours(2) },
        { windowMinutes: 10080, usedPercent: 85, resetsAt: hours(50) },
      ],
    });
    // A window kept from before that has since reset comes back empty.
    expect(
      mergeLimits(
        codex(40, 85, hours(2), hours(-1)),
        { state: "ok", resetsAt: null, windows: [] },
        now,
      ).windows[1],
    ).toEqual({ windowMinutes: 10080, usedPercent: 0, resetsAt: null });
    // A state reported with no figures is kept when it is the worse one.
    expect(
      mergeLimits(codex(10, 10), { state: "reached", resetsAt: hours(1), windows: [] }, now),
    ).toMatchObject({ state: "reached", resetsAt: hours(1) });
  });

  test("the service merges per connection across sessions, and keeps reset limits empty", async () => {
    const clock = new FakeClock(now);
    const t = setup(memoryFile().file, clock);
    t.runtime.usage.report("mock-a", codex(40, 85));
    t.runtime.usage.report("mock-a", {
      state: "ok",
      resetsAt: null,
      windows: [{ windowMinutes: 300, usedPercent: 60, resetsAt: hours(2) }],
    });
    expect(t.runtime.usage.limitsOf("mock-a")?.windows.map((w) => w.usedPercent)).toEqual([60, 85]);
    clock.advance(3 * 3_600_000);
    const shown = t.runtime.usage.summary().connections.find((c) => c.connectionId === "mock-a");
    expect(shown?.limits?.windows[0]).toEqual({
      windowMinutes: 300,
      usedPercent: 0,
      resetsAt: null,
    });
    expect(shown?.limits?.state).toBe("close");
  });

  test("an update that changes nothing is not written or sent", () => {
    const { file, saved } = memoryFile();
    const t = setup(file, new FakeClock(now));
    t.runtime.usage.report("mock-a", codex(40, 20));
    const sent = t.live.filter((e) => e.type === "usage.updated").length;
    t.clock.advance(60_000);
    t.runtime.usage.report("mock-a", codex(40, 20));
    expect(saved).toHaveLength(1);
    expect(t.live.filter((e) => e.type === "usage.updated")).toHaveLength(sent);
    expect(t.runtime.usage.limitsOf("mock-a")?.updatedAt).toBe(new Date(now).toISOString());
  });

  test("a run queued days ago that started today counts today", () => {
    const t = setup(undefined, new FakeClock(now));
    const run = t.store.runs.listRecent({ limit: 1 })[0];
    expect(run).toBeUndefined();
    t.store.runs.insert({
      id: "01KRVN0000000000000000OLD1",
      botId: t.bot.id,
      sessionId: null,
      trigger: "user",
      triggerRef: null,
      status: "completed",
      model: null,
      effort: null,
      permissionMode: "ask",
      error: null,
      usage: { inputTokens: 10, outputTokens: 5 },
      queuedAt: new Date(now - 3 * 24 * 3_600_000).toISOString(),
      startedAt: new Date(now - 3_600_000).toISOString(),
      endedAt: new Date(now - 3_000_000).toISOString(),
      parentRunId: null,
      helper: null,
      request: "hello",
      connectionId: "mock-a",
      priority: 0,
      attempt: 0,
      clientId: null,
    });
    expect(t.runtime.usage.summary().today).toMatchObject({ runs: 1, inputTokens: 10 });
  });
});
