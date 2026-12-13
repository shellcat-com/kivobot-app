import { describe, expect, test } from "bun:test";
import {
  type Connection,
  defaultSettings,
  type Item,
  type SpendingLimits,
} from "@kivobot/contracts";
import type { RunRecord } from "../ports";
import { type Harness, harness } from "../runs/test-harness";
import { migrateSpendingLimits } from "../settings";
import {
  CARDS_KEY,
  measureSpend,
  nearLimits,
  noticeText,
  reachedLimit,
  type Spend,
  spendingOf,
} from ".";

// Spending limits (M2, T39): the money math in the user's time zone, the gate that holds runs
// on providers billed per token, the `limit_reached` card, and the notices.

const HOUR = 3_600_000;

function pastRun(
  id: string,
  startedAt: string,
  costUsd: number | undefined,
  connectionId = "mock-a",
): RunRecord {
  return {
    id,
    botId: "bot",
    sessionId: null,
    trigger: "user",
    triggerRef: null,
    status: "completed",
    model: null,
    effort: null,
    permissionMode: "ask",
    error: null,
    usage: costUsd === undefined ? null : { costUsd },
    queuedAt: startedAt,
    startedAt,
    endedAt: startedAt,
    parentRunId: null,
    helper: null,
    request: "hi",
    connectionId,
    priority: 0,
    attempt: 0,
    clientId: null,
  };
}

const all = () => true;
const noLimits: SpendingLimits = { dailyUsd: null, providers: {} };

describe("the money math", () => {
  test("a run counts on the day it started in the user's time zone", () => {
    // 05:30 UTC on 23 November is 23:30 on 22 November in Chicago.
    const runs = [pastRun("r1", "2026-11-23T05:30:00.000Z", 2)];
    const now = Date.parse("2026-11-23T18:00:00.000Z");
    const chicago = measureSpend(runs, all, now, "America/Chicago");
    expect(chicago.day).toBe("2026-11-23");
    expect(chicago.allDay).toBe(0);
    expect(chicago.byProvider.get("mock-a")).toEqual({ day: 0, month: 2 });
    const utc = measureSpend(runs, all, now, "UTC");
    expect(utc.allDay).toBe(2);
    expect(utc.byProvider.get("mock-a")).toEqual({ day: 2, month: 2 });
  });

  test("a new day starts at midnight in the user's time zone, not in UTC", () => {
    const runs = [pastRun("r1", "2026-11-23T15:00:00.000Z", 3)];
    // 23:59 in Tokyo is 14:59 UTC; one minute later the Tokyo day has turned.
    const before = measureSpend(runs, all, Date.parse("2026-11-23T14:59:00.000Z"), "Asia/Tokyo");
    expect(before.day).toBe("2026-11-23");
    expect(before.allDay).toBe(0);
    const after = measureSpend(runs, all, Date.parse("2026-11-23T15:01:00.000Z"), "Asia/Tokyo");
    expect(after.day).toBe("2026-11-24");
    expect(after.allDay).toBe(3);
  });

  test("the month turns in the user's time zone and drops last month's runs", () => {
    const runs = [
      pastRun("r1", "2026-11-01T03:00:00.000Z", 4), // 31 October, 22:00 in Chicago
      pastRun("r2", "2026-11-02T15:00:00.000Z", 1),
    ];
    const now = Date.parse("2026-11-20T12:00:00.000Z");
    expect(measureSpend(runs, all, now, "America/Chicago").byProvider.get("mock-a")).toEqual({
      day: 0,
      month: 1,
    });
    expect(measureSpend(runs, all, now, "UTC").byProvider.get("mock-a")).toEqual({
      day: 0,
      month: 5,
    });
  });

  test("runs without a cost, not started, or on a provider not billed per token count nothing", () => {
    const now = Date.parse("2026-11-23T12:00:00.000Z");
    const runs = [
      pastRun("r1", "2026-11-23T10:00:00.000Z", undefined),
      { ...pastRun("r2", "2026-11-23T10:00:00.000Z", 5), startedAt: null },
      pastRun("r3", "2026-11-23T10:00:00.000Z", 7, "claude"),
      pastRun("r4", "2026-11-23T10:00:00.000Z", 1.25),
    ];
    const spend = measureSpend(runs, (id) => id !== "claude", now, "UTC");
    expect(spend.allDay).toBe(1.25);
    expect(spend.byProvider.has("claude")).toBe(false);
  });

  test("the first limit reached holds the run; none set holds nothing", () => {
    const spend: Spend = {
      day: "2026-11-23",
      month: "2026-11",
      allDay: 9,
      byProvider: new Map([
        ["mock-a", { day: 4, month: 40 }],
        ["mock-b", { day: 5, month: 5 }],
      ]),
    };
    expect(reachedLimit(noLimits, spend, "mock-a")).toBeNull();
    const limits: SpendingLimits = {
      dailyUsd: 10,
      providers: { "mock-a": { dailyUsd: 5, monthlyUsd: 40 } },
    };
    expect(reachedLimit(limits, spend, "mock-a")).toEqual({
      scope: "provider_month",
      connectionId: "mock-a",
      limitUsd: 40,
      spentUsd: 40,
    });
    expect(reachedLimit(limits, spend, "mock-b")).toBeNull();
    const tight = { ...limits, dailyUsd: 9 };
    expect(reachedLimit(tight, spend, "mock-b")?.scope).toBe("all_day");
    // The 80 % list names the overall limit once, however many providers count toward it.
    const near = nearLimits(tight, spend, ["mock-a", "mock-b"]).map((s) => s.scope);
    expect(near).toEqual(["provider_day", "provider_month", "all_day"]);
  });

  test("notices name the limit and the amounts", () => {
    expect(noticeText("provider_day", "OpenCode", 4.1, 5, false)).toBe(
      "OpenCode used 82% of its daily limit: $4.10 of $5.00.",
    );
    expect(noticeText("all_day", "", 20, 20, true)).toBe(
      "All providers reached the daily limit: $20.00 of $20.00.",
    );
  });
});

describe("settings from before T39", () => {
  test("get no limits, and a bad provider entry is dropped alone", () => {
    expect(migrateSpendingLimits({})).toEqual({ dailyUsd: null, providers: {} });
    expect(
      migrateSpendingLimits({
        spendingLimits: {
          dailyUsd: 12,
          providers: {
            good: { dailyUsd: 2, monthlyUsd: null },
            bad: { dailyUsd: -3, monthlyUsd: null },
          },
        },
      }),
    ).toEqual({ dailyUsd: 12, providers: { good: { dailyUsd: 2, monthlyUsd: null } } });
    const defaults = defaultSettings({ timeZone: "UTC", memoryGb: 16 });
    expect(defaults.spendingLimits).toEqual({ dailyUsd: null, providers: {} });
  });
});

// ---- the gate and the card ----

function metered(h: Harness, connectionId = "mock-a"): void {
  const connection = h.store.connections.get(connectionId);
  if (!connection) throw new Error("no connection");
  h.store.connections.upsert({ ...connection, billing: "api_key" });
}

function spent(h: Harness, usd: number, connectionId = "mock-a"): void {
  const at = new Date(h.clock.now() - HOUR).toISOString();
  h.store.runs.insert({
    ...pastRun(`past-${usd}-${connectionId}`, at, usd, connectionId),
    botId: h.bot.id,
  });
}

function cards(h: Harness): Array<Extract<Item, { kind: "limit_reached" }>> {
  return h
    .chat()
    .filter((i): i is Extract<Item, { kind: "limit_reached" }> => i.kind === "limit_reached");
}

function setup(limits: Partial<SpendingLimits>) {
  const h = harness({ settings: { timeZone: "UTC" } });
  metered(h);
  const spending = spendingOf(h.runtime);
  spending.start();
  h.settings({ spendingLimits: limits });
  return { h, guard: spending.guard, stop: () => spending.stop() };
}

describe("the spending gate", () => {
  test("a provider over its daily limit holds the new run with one card", async () => {
    const { h, stop } = setup({ providers: { "mock-a": { dailyUsd: 5, monthlyUsd: null } } });
    spent(h, 6);
    const { run } = h.send("hello");
    await h.flush();
    expect(h.status(run.id)).toBe("queued");
    const [card, ...rest] = cards(h);
    expect(rest).toEqual([]);
    expect(card).toMatchObject({
      runId: run.id,
      connectionId: "mock-a",
      providerLabel: "Mock A",
      scope: "provider_day",
      limitUsd: 5,
      spentUsd: 6,
      status: "pending",
    });
    // A second pump does not make a second card.
    h.runtime.orchestrator.pump();
    await h.flush();
    expect(cards(h)).toHaveLength(1);
    stop();
  });

  test("Run once anyway starts that run only; the next one is held again", async () => {
    const { h, guard, stop } = setup({
      providers: { "mock-a": { dailyUsd: 5, monthlyUsd: null } },
    });
    spent(h, 5);
    const first = h.send("one").run;
    await h.flush();
    const card = cards(h)[0];
    if (!card) throw new Error("no card");
    expect(guard.respond(card.id, "run_once").status).toBe("ran_once");
    await h.until(() => h.status(first.id) === "running", "the run to start");
    expect(() => guard.respond(card.id, "cancel")).toThrow("answered already");
    h.engine.sessions.at(-1)?.emit({ type: "turn_end", status: "completed" });
    await h.until(() => h.status(first.id) === "completed", "the run to end");
    const second = h.send("two").run;
    await h.flush();
    expect(h.status(second.id)).toBe("queued");
    expect(cards(h).map((c) => c.status)).toEqual(["ran_once", "pending"]);
    stop();
  });

  test("Try again (runs.runAgain) is held by the limit like a new message", async () => {
    const { h, guard, stop } = setup({
      providers: { "mock-a": { dailyUsd: 5, monthlyUsd: null } },
    });
    spent(h, 5);
    const first = h.send("one").run;
    await h.flush();
    const card = cards(h)[0];
    if (!card) throw new Error("no card");
    guard.respond(card.id, "run_once");
    await h.until(() => h.status(first.id) === "running", "the run to start");
    h.engine.sessions.at(-1)?.emit({ type: "turn_end", status: "completed" });
    await h.until(() => h.status(first.id) === "completed", "the run to end");
    // "Run once anyway" let the first run go. Running it again is a new run: it is held, it
    // gets its own card, and the engine is not started.
    const turns = h.engine.sessions.length;
    const again = h.runtime.orchestrator.runAgain(first.id);
    await h.flush();
    expect(again.id).not.toBe(first.id);
    expect(again.trigger).toBe("user");
    expect(h.status(again.id)).toBe("queued");
    expect(h.engine.sessions.length).toBe(turns);
    expect(cards(h).map((c) => [c.runId, c.status])).toEqual([
      [first.id, "ran_once"],
      [again.id, "pending"],
    ]);
    stop();
  });

  test("Cancel cancels the held run and closes the card", async () => {
    const { h, guard, stop } = setup({ dailyUsd: 3 });
    spent(h, 3);
    const { run } = h.send("hello");
    await h.flush();
    const card = cards(h)[0];
    if (!card) throw new Error("no card");
    expect(card.scope).toBe("all_day");
    guard.respond(card.id, "cancel");
    expect(h.status(run.id)).toBe("cancelled");
    expect(cards(h)[0]?.status).toBe("cancelled");
    stop();
  });

  test("raising the limit starts the held run and marks the card", async () => {
    const { h, stop } = setup({ providers: { "mock-a": { dailyUsd: 5, monthlyUsd: null } } });
    spent(h, 6);
    const { run } = h.send("hello");
    await h.flush();
    expect(h.status(run.id)).toBe("queued");
    h.settings({ spendingLimits: { providers: { "mock-a": { dailyUsd: 10, monthlyUsd: null } } } });
    await h.until(() => h.status(run.id) !== "queued", "the run to start");
    await h.until(() => cards(h)[0]?.status === "raised", "the card to close");
    stop();
  });

  test("a new day lets the held run start", async () => {
    const { h, stop } = setup({ providers: { "mock-a": { dailyUsd: 5, monthlyUsd: null } } });
    spent(h, 6);
    const { run } = h.send("hello");
    await h.flush();
    expect(h.status(run.id)).toBe("queued");
    // From 09:00 UTC to the next midnight, then the minute check.
    h.clock.advance(15 * HOUR + 60_000);
    await h.until(() => h.status(run.id) !== "queued", "the run to start");
    // Not raised: the card says a new day began.
    await h.until(() => cards(h)[0]?.status === "reset", "the card to close");
    stop();
  });

  test("providers on a plan, free, or local are never held by cost", async () => {
    const { h, stop } = setup({ dailyUsd: 1 });
    const connection = h.store.connections.get("mock-a");
    if (!connection) throw new Error("no connection");
    h.store.connections.upsert({ ...connection, billing: "plan" });
    spent(h, 50);
    const { run } = h.send("hello");
    await h.until(() => h.status(run.id) !== "queued", "the run to start");
    expect(cards(h)).toEqual([]);
    stop();
  });

  test("a new guard on the same data keeps the card and makes no second one", async () => {
    const { h, stop } = setup({ providers: { "mock-a": { dailyUsd: 5, monthlyUsd: null } } });
    spent(h, 6);
    const { run } = h.send("hello");
    await h.flush();
    expect(JSON.parse(h.store.meta.get(CARDS_KEY) ?? "{}")).toEqual({
      cards: { [run.id]: cards(h)[0]?.id },
      allowed: [],
      metered: ["mock-a"],
    });
    // As after a restart: the daemon adds the gate before the runtime recovers its queue.
    stop();
    const again = spendingOf(h.runtime);
    again.start();
    h.runtime.orchestrator.pump();
    await h.flush();
    expect(h.status(run.id)).toBe("queued");
    expect(cards(h)).toHaveLength(1);
    again.stop();
  });

  test("a notice goes out at 80 % and again at 100 %, once each", async () => {
    const { h, stop } = setup({ providers: { "mock-a": { dailyUsd: 10, monthlyUsd: null } } });
    const notices = () =>
      h.events.filter((e) => e.type === "notice").map((e) => (e.type === "notice" ? e.text : ""));
    const finish = async (usd: number) => {
      const { run } = h.send(`spend ${usd}`);
      await h.until(() => h.status(run.id) === "running", "the run to start");
      const session = h.engine.sessions.at(-1);
      session?.emit({ type: "usage", costUsd: usd });
      session?.emit({ type: "turn_end", status: "completed" });
      await h.until(() => h.status(run.id) === "completed", "the run to end");
      await h.flush();
    };
    await finish(5);
    expect(notices()).toEqual([]);
    await finish(3.5);
    expect(notices()).toEqual(["Mock A used 85% of its daily limit: $8.50 of $10.00."]);
    await finish(0.5);
    expect(notices()).toHaveLength(1);
    await finish(2);
    expect(notices().at(-1)).toBe("Mock A reached its daily limit: $11.00 of $10.00.");
    stop();
  });

  test("a held run marks its bot as needing you until the card is answered", async () => {
    const { h, guard, stop } = setup({
      providers: { "mock-a": { dailyUsd: 5, monthlyUsd: null } },
    });
    spent(h, 6);
    h.send("hello");
    await h.flush();
    expect(h.store.bots.get(h.bot.id)?.status.needsYou).toBe(true);
    guard.respond(cards(h)[0]?.id ?? "", "cancel");
    await h.flush();
    expect(h.store.bots.get(h.bot.id)?.status.needsYou).toBe(false);
    stop();
  });

  test("Run once anyway survives a restart before the run starts", async () => {
    const { h, guard, stop } = setup({
      providers: { "mock-a": { dailyUsd: 5, monthlyUsd: null } },
    });
    spent(h, 6);
    const { run } = h.send("hello");
    await h.flush();
    const card = cards(h)[0];
    if (!card) throw new Error("no card");
    // Pause all keeps the run queued after the answer, as a restart before it starts would.
    h.settings({ paused: true });
    guard.respond(card.id, "run_once");
    expect(h.status(run.id)).toBe("queued");
    stop();
    const again = spendingOf(h.runtime);
    again.start();
    h.settings({ paused: false });
    await h.until(() => h.status(run.id) === "running", "the run to start");
    expect(cards(h).map((c) => c.status)).toEqual(["ran_once"]);
    again.stop();
  });

  test("a removed provider's spend still counts toward the day's overall limit", async () => {
    const { h, guard, stop } = setup({ dailyUsd: 10 });
    metered(h, "mock-b");
    spent(h, 6, "mock-b");
    spent(h, 1);
    expect(guard.spend().allDay).toBe(7);
    h.store.connections.remove("mock-b");
    h.store.connections.upsert({ ...(h.store.connections.get("mock-a") as Connection) });
    // A fresh read: the cache is dropped when a connection changes.
    (guard as unknown as { dirty: boolean }).dirty = true;
    expect(guard.spend().allDay).toBe(7);
    stop();
  });
});
