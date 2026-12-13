import { describe, expect, test } from "bun:test";
import type { RoutineSchedule } from "@kivobot/contracts";
import {
  countBetween,
  nextOccurrence,
  ScheduleError,
  scheduleText,
  validateSchedule,
} from "./schedule";

const NOW = Date.parse("2026-11-23T09:00:00Z");
const cron = (expr: string, tz = "UTC"): RoutineSchedule => ({ kind: "cron", expr, tz });

describe("schedule validation (packet T12 rule 9)", () => {
  test("a cron that fires every 5 minutes or less often is accepted", () => {
    for (const expr of ["*/5 * * * *", "0 9 * * 1-5", "0,30 * * * *", "0 0 1 1 *", "15 4 * * 0"]) {
      expect(() => validateSchedule(cron(expr), NOW)).not.toThrow();
    }
  });

  test("a cron that fires more often than every 5 minutes is refused, with a fix in the message", () => {
    for (const expr of ["* * * * *", "*/4 * * * *", "0,3 9 * * *", "*/2 8-9 * * *"]) {
      let message = "";
      try {
        validateSchedule(cron(expr), NOW);
      } catch (error) {
        expect(error).toBeInstanceOf(ScheduleError);
        message = (error as Error).message;
      }
      expect(message).toContain("at most once every 5 minutes");
      expect(message).toContain("*/5 * * * *");
    }
  });

  test("a bad expression, a six-field one, a bad zone, and a date that never comes are refused", () => {
    expect(() => validateSchedule(cron("not a cron"), NOW)).toThrow("five fields");
    expect(() => validateSchedule(cron("*/10 * * * * *"), NOW)).toThrow("five fields");
    expect(() => validateSchedule(cron("0 9 * * *", "Mars/Olympus"), NOW)).toThrow(
      "not a time zone",
    );
    expect(() => validateSchedule(cron("0 9 31 2 *"), NOW)).toThrow("never fires");
    expect(() => validateSchedule(cron("99 9 * * *"), NOW)).toThrow("cron expression");
  });

  test("a one-time schedule must lie ahead", () => {
    const once = (at: string): RoutineSchedule => ({ kind: "once", at, tz: "UTC" });
    expect(() => validateSchedule(once("2026-11-23T10:00:00Z"), NOW)).not.toThrow();
    expect(() => validateSchedule(once("2026-11-23T08:00:00Z"), NOW)).toThrow("already passed");
  });
});

describe("next time and words", () => {
  test("a time zone moves the hour across a daylight saving change", () => {
    const weekdays = cron("0 9 * * 1-5", "America/Chicago");
    // Chicago ends daylight saving on Sunday 1 November 2026.
    const fri = nextOccurrence(weekdays, Date.parse("2026-10-30T00:00:00Z"));
    expect(new Date(fri ?? 0).toISOString()).toBe("2026-10-30T14:00:00.000Z");
    const mon = nextOccurrence(weekdays, Date.parse("2026-10-30T14:00:00Z"));
    expect(new Date(mon ?? 0).toISOString()).toBe("2026-11-02T15:00:00.000Z");
  });

  test("next is strictly after, and a past one-time schedule has none", () => {
    const daily = cron("0 9 * * *");
    expect(nextOccurrence(daily, NOW)).toBe(NOW + 86_400_000);
    expect(nextOccurrence({ kind: "once", at: "2026-11-23T08:00:00Z", tz: "UTC" }, NOW)).toBeNull();
  });

  test("the schedule in words", () => {
    expect(scheduleText(cron("0 9 * * 1-5"))).toBe("At 09:00 AM, Monday through Friday");
    expect(scheduleText({ kind: "once", at: "2026-12-01T15:30:00Z", tz: "UTC" })).toBe(
      "Once, on Tue, 1 Dec 2026 at 15:30",
    );
  });

  test("countBetween counts firings in a window", () => {
    expect(countBetween(cron("0 9 * * *"), Date.parse("2026-11-20T10:00:00Z"), NOW)).toBe(3);
    expect(countBetween(cron("0 9 * * *"), NOW, NOW)).toBe(0);
  });
});
