import { describe, expect, test } from "bun:test";
import {
  cronProblem,
  fromSchedule,
  instantOf,
  nextRuns,
  scheduleText,
  toSchedule,
  wallClock,
  whenInZone,
} from "./schedule";

const FROM = new Date("2026-11-23T15:00:00.000Z"); // a Monday

describe("cron", () => {
  test("takes what croner takes", () => {
    for (const ok of ["*/15 9-17 * JAN-MAR MON,WED", "0 9 * * 7", "@daily", "0 0 9 * * *"]) {
      expect(cronProblem(ok, "UTC"), ok).toBeNull();
    }
  });

  test("refuses what croner refuses, with croner's reason", () => {
    for (const bad of ["", "every day", "0 9 * *", "60 9 * * *", "0 24 * * *", "0 9 32 * *"]) {
      expect(cronProblem(bad, "UTC"), bad).not.toBeNull();
    }
    expect(cronProblem("60 9 * * *", "UTC")).toBe("Invalid value for minute: 60");
    expect(cronProblem("0 9 * * *", "Mars/Olympus")).toContain("Mars/Olympus");
  });
});

describe("next runs", () => {
  test("weekdays at 9 in UTC", () => {
    expect(nextRuns({ kind: "cron", expr: "0 9 * * 1-5", tz: "UTC" }, FROM)).toEqual([
      "2026-11-24T09:00:00.000Z",
      "2026-11-25T09:00:00.000Z",
      "2026-11-26T09:00:00.000Z",
    ]);
  });

  test("uses the routine's time zone", () => {
    // 9:00 in New York is 14:00 UTC in November.
    expect(nextRuns({ kind: "cron", expr: "0 9 * * *", tz: "America/New_York" }, FROM, 1)).toEqual([
      "2026-11-24T14:00:00.000Z",
    ]);
  });

  test("a day of month and a day of week both set: either matches, as in cron", () => {
    const runs = nextRuns({ kind: "cron", expr: "0 0 1 * 0", tz: "UTC" }, FROM, 3);
    expect(runs).toEqual([
      "2026-11-29T00:00:00.000Z",
      "2026-12-01T00:00:00.000Z",
      "2026-12-06T00:00:00.000Z",
    ]);
  });

  test("hourly, and a time later today", () => {
    expect(nextRuns({ kind: "cron", expr: "30 * * * *", tz: "UTC" }, FROM, 2)).toEqual([
      "2026-11-23T15:30:00.000Z",
      "2026-11-23T16:30:00.000Z",
    ]);
  });

  test("once: in the future it runs once, in the past never", () => {
    expect(nextRuns({ kind: "once", at: "2026-12-01T10:00:00.000Z", tz: "UTC" }, FROM)).toEqual([
      "2026-12-01T10:00:00.000Z",
    ]);
    expect(nextRuns({ kind: "once", at: "2026-11-01T10:00:00.000Z", tz: "UTC" }, FROM)).toEqual([]);
  });

  test("an unknown time zone or a bad expression gives nothing", () => {
    expect(nextRuns({ kind: "cron", expr: "0 9 * * *", tz: "Mars/Olympus" }, FROM)).toEqual([]);
    expect(nextRuns({ kind: "cron", expr: "nope", tz: "UTC" }, FROM)).toEqual([]);
  });

  test("around a clock change it gives croner's times", () => {
    // New York skips 2:00 to 3:00 on 2027-03-14 and repeats 1:00 to 2:00 on 2026-11-01.
    const tz = "America/New_York";
    expect(
      nextRuns({ kind: "cron", expr: "30 2 * * *", tz }, new Date("2027-03-13T00:00:00.000Z")),
    ).toEqual(["2027-03-13T07:30:00.000Z", "2027-03-14T07:00:00.000Z", "2027-03-15T06:30:00.000Z"]);
    expect(
      nextRuns({ kind: "cron", expr: "30 1 * * *", tz }, new Date("2026-10-31T12:00:00.000Z")),
    ).toEqual(["2026-11-01T05:30:00.000Z", "2026-11-02T06:30:00.000Z", "2026-11-03T06:30:00.000Z"]);
  });

  test("a wall-clock time across a daylight saving change", () => {
    const at = instantOf({ y: 2026, m: 7, d: 1, h: 9, mi: 0 }, "Europe/London");
    expect(new Date(at).toISOString()).toBe("2026-07-01T08:00:00.000Z");
    expect(wallClock(at, "Europe/London")).toEqual({ y: 2026, m: 7, d: 1, h: 9, mi: 0 });
  });
});

describe("choices", () => {
  test("each simple choice makes its cron and comes back from it", () => {
    const cases = [
      { kind: "daily", time: "07:30" },
      { kind: "weekdays", time: "09:00" },
      { kind: "weekly", day: 5, time: "17:30" },
      { kind: "hourly", minute: 15 },
    ] as const;
    for (const choice of cases) {
      const schedule = toSchedule(choice, "UTC");
      expect(schedule, choice.kind).not.toBeNull();
      if (schedule) expect(fromSchedule(schedule)).toEqual(choice);
    }
    expect(toSchedule({ kind: "weekdays", time: "09:00" }, "UTC")).toEqual({
      kind: "cron",
      expr: "0 9 * * 1-5",
      tz: "UTC",
    });
  });

  test("once: the date and time are read in the routine's time zone", () => {
    expect(
      toSchedule({ kind: "once", date: "2026-12-01", time: "09:00" }, "America/New_York"),
    ).toEqual({
      kind: "once",
      at: "2026-12-01T14:00:00.000Z",
      tz: "America/New_York",
    });
    expect(
      fromSchedule({ kind: "once", at: "2026-12-01T14:00:00.000Z", tz: "America/New_York" }),
    ).toEqual({
      kind: "once",
      date: "2026-12-01",
      time: "09:00",
    });
  });

  test("anything else is a custom schedule", () => {
    expect(fromSchedule({ kind: "cron", expr: "0 9 1 * *", tz: "UTC" })).toEqual({
      kind: "custom",
      expr: "0 9 1 * *",
    });
    expect(toSchedule({ kind: "custom", expr: "bad" }, "UTC")).toBeNull();
    expect(toSchedule({ kind: "daily", time: "25:00" }, "UTC")).toBeNull();
  });

  test("words come from cronstrue, as in the daemon", () => {
    const cron = (expr: string) => scheduleText({ kind: "cron", expr, tz: "UTC" });
    expect(cron("0 9 * * 1-5")).toBe("At 09:00 AM, Monday through Friday");
    expect(cron("30 17 * * 5")).toBe("At 05:30 PM, only on Friday");
    expect(cron("0 * * * *")).toBe("Every hour");
    expect(
      scheduleText(
        { kind: "once", at: "2026-12-01T14:00:00.000Z", tz: "America/New_York" },
        "en-US",
      ),
    ).toBe("Once, Tue, Dec 1 at 9:00 AM");
  });

  test("a run time reads on the routine's clock, not the browser's", () => {
    const words = (word: string, vars: Record<string, string | number>) =>
      `${word} ${vars.date ?? ""} ${vars.time ?? ""}`.replace(/\s+/g, " ").trim();
    const now = new Date("2026-11-23T15:00:00.000Z");
    // In Tokyo it is already the 24th, so 9:00 on the 24th there is today.
    expect(whenInZone("2026-11-24T00:00:00.000Z", now, "Asia/Tokyo", words, "en-US")).toBe(
      "today 9:00 AM",
    );
    expect(whenInZone("2026-11-24T14:00:00.000Z", now, "America/New_York", words, "en-US")).toBe(
      "tomorrow 9:00 AM",
    );
    expect(whenInZone("2026-11-26T14:00:00.000Z", now, "America/New_York", words, "en-US")).toBe(
      "later Thu, Nov 26 9:00 AM",
    );
  });
});
