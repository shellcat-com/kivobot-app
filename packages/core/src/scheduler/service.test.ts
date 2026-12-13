import { describe, expect, test } from "bun:test";
import type { RoutineSchedule } from "@kivobot/contracts";
import { harness } from "../runs/test-harness";
import { routinesOf } from ".";
import { SleepClock } from "./testing";

// Routines as the RPC handlers and the tools use them: the checks, the events, the notes.

const cron = (expr: string, tz = "UTC"): RoutineSchedule => ({ kind: "cron", expr, tz });

function setup() {
  const clock = new SleepClock("2026-11-23T08:00:00.000Z");
  const h = harness({ clock });
  const r = routinesOf(h.runtime);
  const input = (extra: Partial<Parameters<typeof r.service.create>[1]> = {}) => ({
    name: "Morning brief",
    instruction: "Sum up what the team did yesterday.",
    schedule: cron("0 9 * * 1-5", "America/Chicago"),
    ...extra,
  });
  return { clock, h, r, input };
}

describe("RoutineService", () => {
  test("create stores the routine, says it in words, emits it, and adds a routine_saved note", () => {
    const { h, r, input } = setup();
    const routine = r.service.create(h.bot.id, input());
    expect(routine).toMatchObject({
      botId: h.bot.id,
      name: "Morning brief",
      scheduleText: "At 09:00 AM, Monday through Friday",
      enabled: true,
      missedPolicy: "skip",
      nextRunAt: "2026-11-23T15:00:00.000Z",
      lastRunAt: null,
      lastRunStatus: null,
    });
    expect(h.events.filter((e) => e.type === "routine.updated")).toHaveLength(1);
    const note = h.chat().find((i) => i.kind === "note" && i.note === "routine_saved");
    expect(note).toMatchObject({
      kind: "note",
      ref: routine.id,
      text: 'Saved routine "Morning brief": At 09:00 AM, Monday through Friday (America/Chicago).',
    });
    expect(r.service.list(h.bot.id)).toEqual([routine]);
  });

  test("a routine created switched off has no next time and no timer", () => {
    const { clock, h, r, input } = setup();
    r.start();
    const routine = r.service.create(h.bot.id, input({ enabled: false }));
    expect(routine.nextRunAt).toBeNull();
    expect(clock.pending()).toBe(1);
    r.stop();
  });

  test("a schedule that fires too often, or does not parse, is refused with words to act on", () => {
    const { h, r, input } = setup();
    expect(() => r.service.create(h.bot.id, input({ schedule: cron("* * * * *") }))).toThrow(
      "at most once every 5 minutes",
    );
    expect(() => r.service.create(h.bot.id, input({ schedule: cron("nope") }))).toThrow(
      "five fields",
    );
    expect(() =>
      r.service.create(h.bot.id, input({ schedule: cron("0 9 * * *", "Mars/Base") })),
    ).toThrow("not a time zone");
    expect(r.service.list(h.bot.id)).toEqual([]);
  });

  test("two routines of one bot cannot share a name, in any case", () => {
    const { h, r, input } = setup();
    r.service.create(h.bot.id, input());
    expect(() => r.service.create(h.bot.id, input({ name: "MORNING BRIEF" }))).toThrow(
      'already a routine called "Morning brief"',
    );
    const other = h.newBot("Scout");
    expect(r.service.create(other.id, input()).botId).toBe(other.id);
  });

  test("update changes only what it is given, and says Updated in the chat", () => {
    const { h, r, input } = setup();
    const routine = r.service.create(h.bot.id, input());
    const next = r.service.update(routine.id, { instruction: "Do it briefly." });
    expect(next).toMatchObject({
      instruction: "Do it briefly.",
      name: "Morning brief",
      nextRunAt: routine.nextRunAt,
    });
    expect(
      h
        .chat()
        .filter((i) => i.kind === "note" && i.note === "routine_saved")
        .map((i) => (i.kind === "note" ? i.text.split(":")[0] : "")),
    ).toEqual(['Saved routine "Morning brief"', 'Updated routine "Morning brief"']);
    expect(() => r.service.update(routine.id, { schedule: cron("*/3 * * * *") })).toThrow(
      "at most once every 5 minutes",
    );
    expect(r.service.get(routine.id).schedule).toEqual(routine.schedule);
  });

  test("delete emits routine.deleted and removes the history", () => {
    const { h, r, input } = setup();
    const routine = r.service.create(h.bot.id, input());
    r.service.delete(routine.id);
    expect(h.events.at(-1)).toEqual({ type: "routine.deleted", routineId: routine.id });
    expect(() => r.service.get(routine.id)).toThrow("was not found");
    expect(() => r.service.history(routine.id)).toThrow("was not found");
  });

  test("find takes an id or a name, and only from this bot", () => {
    const { h, r, input } = setup();
    const routine = r.service.create(h.bot.id, input());
    const other = h.newBot("Scout");
    expect(r.service.find(h.bot.id, "morning BRIEF")?.id).toBe(routine.id);
    expect(r.service.find(h.bot.id, routine.id)?.id).toBe(routine.id);
    expect(r.service.find(other.id, routine.id)).toBeNull();
    expect(r.service.find(h.bot.id, "  ")).toBeNull();
  });

  test("a routine run is told which routine started it", async () => {
    const { clock, h, r, input } = setup();
    r.service.create(h.bot.id, input({ schedule: cron("0 9 * * *") }));
    r.start();
    clock.advance(3_600_000);
    await h.until(() => h.engine.sessions.some((s) => s.inTurn));
    expect(h.engine.last().turns[0]?.context).toContain("Trigger: routine");
    r.stop();
  });
});
