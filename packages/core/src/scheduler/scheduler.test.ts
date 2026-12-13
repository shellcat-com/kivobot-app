import { describe, expect, test } from "bun:test";
import type { MissedPolicy, RoutineRun, RoutineSchedule } from "@kivobot/contracts";
import { type Harness, harness } from "../runs/test-harness";
import { HISTORY_KEEP, type Routines, routinesOf } from ".";
import { RETRY_MS } from "./scheduler";
import { SleepClock } from "./testing";

// Master plan 4.10 and ADR 0011 on the scripted engine and a fake clock.

const cron = (expr: string, tz = "UTC"): RoutineSchedule => ({ kind: "cron", expr, tz });

function setup(start: string) {
  const clock = new SleepClock(start);
  const h = harness({ clock });
  const r = routinesOf(h.runtime);
  return { clock, h, r };
}

function create(
  h: Harness,
  r: Routines,
  schedule: RoutineSchedule,
  extra: { missedPolicy?: MissedPolicy; name?: string } = {},
) {
  return r.service.create(h.bot.id, {
    name: extra.name ?? "Morning brief",
    instruction: "Sum up what the team did yesterday.",
    schedule,
    ...(extra.missedPolicy ? { missedPolicy: extra.missedPolicy } : {}),
  });
}

const routineRuns = (h: Harness) =>
  h.store.runs
    .listRecent({ limit: 500 })
    .filter((run) => run.trigger === "routine")
    .reverse();

const history = (h: Harness, routineId: string): RoutineRun[] =>
  h.store.routineRuns.list(routineId, 100);

/** Ends the turn that is in progress, and waits until no routine run is left. */
async function finish(h: Harness): Promise<void> {
  await h.until(() => h.engine.sessions.some((s) => s.inTurn), "a turn in progress");
  h.engine.sessions.find((s) => s.inTurn)?.end();
  await h.until(
    () => h.store.runs.listByStatus(["queued", "starting", "running"]).length === 0,
    "the run to end",
  );
  await h.flush();
}

const noteTexts = (h: Harness, kind: string): string[] =>
  h.chat().flatMap((i) => (i.kind === "note" && i.note === kind ? [i.text] : []));

describe("when a routine fires", () => {
  test("every weekday at 09:00 in Chicago, once a day, on both sides of a daylight saving change", async () => {
    const cases = [
      {
        label: "autumn: the clocks go back on 1 November 2026",
        start: "2026-10-30T12:00:00.000Z",
        fires: ["2026-10-30T14:00:00.000Z", "2026-11-02T15:00:00.000Z"],
        end: "2026-11-03T00:00:00.000Z",
      },
      {
        label: "spring: the clocks go forward on 8 March 2026",
        start: "2026-03-06T12:00:00.000Z",
        fires: ["2026-03-06T15:00:00.000Z", "2026-03-09T14:00:00.000Z"],
        end: "2026-03-10T00:00:00.000Z",
      },
    ];
    for (const c of cases) {
      const { clock, h, r } = setup(c.start);
      const routine = create(h, r, cron("0 9 * * 1-5", "America/Chicago"));
      r.start();
      for (const [i, at] of c.fires.entries()) {
        clock.advance(Date.parse(at) - clock.now() - 1);
        expect(routineRuns(h).length, `${c.label}: nothing before ${at}`).toBe(i);
        clock.advance(1);
        await h.until(() => routineRuns(h).length === i + 1, `${c.label}: the run at ${at}`);
        expect(history(h, routine.id)[0]?.firedAt, c.label).toBe(at);
        await finish(h);
      }
      // The weekend and the rest of the day add nothing.
      clock.advance(Date.parse(c.end) - clock.now());
      expect(routineRuns(h).length, c.label).toBe(c.fires.length);
      r.stop();
    }
  });

  test("the run carries the instruction, the routine trigger, and a note in the chat", async () => {
    const { clock, h, r } = setup("2026-11-23T08:00:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"));
    r.start();
    clock.advance(3_600_000);
    await h.until(() => routineRuns(h).length === 1);
    const [run] = routineRuns(h);
    expect(run).toMatchObject({
      trigger: "routine",
      triggerRef: routine.id,
      request: "Sum up what the team did yesterday.",
    });
    expect(noteTexts(h, "routine_run")).toEqual(['Routine "Morning brief" started.']);
    await h.until(() => h.engine.sessions.some((s) => s.inTurn));
    expect(h.engine.last().turns[0]?.text).toBe("Sum up what the team did yesterday.");
    expect(h.engine.last().turns[0]?.context).toContain(
      'Your routine "Morning brief" (At 09:00 AM) started this run.',
    );
    await finish(h);
    expect(h.store.routines.get(routine.id)).toMatchObject({
      lastRunStatus: "completed",
      nextRunAt: "2026-11-24T09:00:00.000Z",
    });
    expect(history(h, routine.id)[0]).toMatchObject({ status: "completed", runId: run?.id });
    r.stop();
  });

  test("a one-time routine fires once and switches itself off", async () => {
    const { clock, h, r } = setup("2026-11-23T08:00:00.000Z");
    const routine = create(h, r, { kind: "once", at: "2026-11-23T09:30:00.000Z", tz: "UTC" });
    r.start();
    clock.advance(3 * 3_600_000);
    await h.until(() => routineRuns(h).length === 1);
    expect(h.store.routines.get(routine.id)).toMatchObject({ enabled: false, nextRunAt: null });
    await finish(h);
    clock.advance(86_400_000);
    expect(routineRuns(h).length).toBe(1);
    r.stop();
  });

  test("a check twice at the same moment, or after a restart, never fires twice", async () => {
    const { clock, h, r } = setup("2026-11-23T08:59:00.000Z");
    create(h, r, cron("0 9 * * *"));
    r.start();
    clock.advance(60_000);
    r.scheduler.handleWake();
    r.scheduler.handleWake();
    await h.until(() => routineRuns(h).length === 1);
    await h.flush();
    expect(routineRuns(h).length).toBe(1);
    await finish(h);

    r.stop();
    const h2 = await h.restart();
    const r2 = routinesOf(h2.runtime);
    r2.start();
    r2.scheduler.handleWake();
    await h2.flush();
    expect(routineRuns(h2).length).toBe(1);
    r2.stop();
  });

  test("a routine run still active makes the next firing skipped, and it is recorded", async () => {
    const { clock, h, r } = setup("2026-11-23T09:01:00.000Z");
    const routine = create(h, r, cron("*/5 * * * *"));
    r.start();
    clock.advance(4 * 60_000);
    await h.until(() => h.engine.sessions.some((s) => s.inTurn));
    expect(routineRuns(h).length).toBe(1);

    clock.advance(5 * 60_000);
    expect(routineRuns(h).length).toBe(1);
    const [skipped] = history(h, routine.id);
    expect(skipped).toMatchObject({ status: "skipped", runId: null });
    expect(skipped?.note).toBe("Its earlier run has not finished.");
    expect(h.store.routines.get(routine.id)?.lastRunStatus).toBe("skipped");
    expect(noteTexts(h, "routine_run").at(-1)).toBe(
      `Routine "Morning brief" did not run. Its earlier run has not finished.`,
    );

    await finish(h);
    clock.advance(5 * 60_000);
    await h.until(() => routineRuns(h).length === 2);
    r.stop();
  });

  test("two routines of one bot due together both run, one after the other", async () => {
    const { clock, h, r } = setup("2026-11-23T08:00:00.000Z");
    const brief = create(h, r, cron("0 9 * * *"));
    const digest = create(h, r, cron("0 9 * * *"), { name: "Digest" });
    r.start();
    clock.advance(3_600_000);
    await h.until(() => h.engine.sessions.some((s) => s.inTurn), "the first run to start");

    // Both were queued at 09:00. The bot does one at a time: the second waits its turn.
    expect(routineRuns(h).map((run) => run.triggerRef)).toEqual([brief.id, digest.id]);
    expect(routineRuns(h).map((run) => run.status)).toEqual(["running", "queued"]);
    expect(history(h, digest.id)[0]).toMatchObject({ status: "queued", note: null });

    h.engine.sessions.find((s) => s.inTurn)?.end();
    await h.until(() => h.status(routineRuns(h)[0]?.id ?? "") === "completed", "the first to end");
    await h.until(() => h.status(routineRuns(h)[1]?.id ?? "") === "running", "the second to start");
    await finish(h);
    expect(history(h, brief.id).map((x) => x.status)).toEqual(["completed"]);
    expect(history(h, digest.id).map((x) => x.status)).toEqual(["completed"]);
    r.stop();
  });

  test("the day the clocks go back: a time under 5 minutes after the last one is skipped", async () => {
    // "0,57 1 * * *" in Chicago is 57 minutes apart on any other day, and passed the check when
    // it was saved in March. On 1 November 2026 the hour from 01:00 repeats, so 01:57 CDT
    // (06:57 UTC) is followed by 01:00 CST (07:00 UTC) three minutes later.
    const { clock, h, r } = setup("2026-03-10T12:00:00.000Z");
    const routine = create(h, r, cron("0,57 1 * * *", "America/Chicago"));
    clock.jump(Date.parse("2026-11-01T05:30:00.000Z") - clock.now());
    r.start();
    expect(h.store.routines.get(routine.id)?.nextRunAt).toBe("2026-11-01T06:00:00.000Z");

    const fires = ["2026-11-01T06:00:00.000Z", "2026-11-01T06:57:00.000Z"];
    for (const [i, at] of fires.entries()) {
      clock.advance(Date.parse(at) - clock.now());
      await h.until(() => routineRuns(h).length === i + 1, `the run at ${at}`);
      await finish(h);
    }
    clock.advance(3 * 60_000); // 07:00 UTC
    await h.flush();
    expect(routineRuns(h).length).toBe(2);
    expect(history(h, routine.id)[0]).toMatchObject({
      status: "skipped",
      firedAt: "2026-11-01T07:00:00.000Z",
      note: "It last fired less than 5 minutes ago.",
    });
    expect(h.store.routines.get(routine.id)?.nextRunAt).toBe("2026-11-01T07:57:00.000Z");

    clock.advance(57 * 60_000);
    await h.until(() => routineRuns(h).length === 3, "the run at 07:57");
    r.stop();
  });

  test("a timer that runs late does not make a 5-minute schedule skip", async () => {
    const { clock, h, r } = setup("2026-11-23T09:01:00.000Z");
    const routine = create(h, r, cron("*/5 * * * *"));
    r.start();
    clock.advance(3 * 60_000 + 30_000);
    clock.sleep(50_000); // the 09:05 firing happens at 09:05:20
    await h.until(() => routineRuns(h).length === 1, "the late run");
    expect(history(h, routine.id)[0]?.firedAt).toBe("2026-11-23T09:05:20.000Z");
    await finish(h);
    clock.advance(4 * 60_000 + 40_000); // 09:10:00, under 5 minutes later
    await h.until(() => routineRuns(h).length === 2, "the run at 09:10");
    r.stop();
  });

  test("a due routine that throws is recorded as failed and moves on", async () => {
    const { clock, h, r } = setup("2026-11-23T08:00:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"));
    r.start();
    const bots = h.store.bots;
    const get = bots.get.bind(bots);
    let broken = true;
    bots.get = (id) => {
      if (broken) {
        broken = false;
        throw new Error("the disk is full");
      }
      return get(id);
    };
    clock.advance(3_600_000);
    await h.flush();
    bots.get = get;

    expect(routineRuns(h).length).toBe(0);
    expect(history(h, routine.id)).toHaveLength(1);
    expect(history(h, routine.id)[0]).toMatchObject({
      status: "failed",
      runId: null,
      firedAt: "2026-11-23T09:00:00.000Z",
      note: "The routine could not be started: the disk is full",
    });
    expect(h.store.routines.get(routine.id)).toMatchObject({
      lastRunAt: "2026-11-23T09:00:00.000Z",
      lastRunStatus: "failed",
      nextRunAt: "2026-11-24T09:00:00.000Z",
    });
    expect(noteTexts(h, "routine_run")).toEqual([
      'Routine "Morning brief" did not run. The routine could not be started: the disk is full',
    ]);
    clock.advance(86_400_000);
    await h.until(() => routineRuns(h).length === 1, "the next day's run");
    r.stop();
  });

  test("a routine that stays due is looked at once a second, not in a tight loop", async () => {
    const { clock, h, r } = setup("2026-11-23T08:59:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"));
    r.start();
    // Nothing can be read, so the failure cannot be recorded and the routine stays due.
    const bots = h.store.bots;
    const get = bots.get.bind(bots);
    let calls = 0;
    bots.get = () => {
      calls++;
      throw new Error("the disk is full");
    };
    clock.advance(60_000); // 09:00
    expect(h.store.routines.get(routine.id)?.nextRunAt).toBe("2026-11-23T09:00:00.000Z");
    expect(clock.pending()).toBe(2);
    const before = calls;
    clock.advance(10 * RETRY_MS);
    // Ten checks in ten seconds: each one tries the routine, then tries to record the failure.
    expect(calls - before).toBe(20);
    expect(history(h, routine.id)).toHaveLength(0);

    bots.get = get;
    clock.advance(RETRY_MS);
    await h.until(() => routineRuns(h).length === 1, "the run once the store works again");
    expect(history(h, routine.id)).toHaveLength(1);
    r.stop();
  });

  test("Pause all and a paused bot skip a due routine", async () => {
    const { clock, h, r } = setup("2026-11-23T08:00:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"));
    r.start();
    h.settings({ paused: true });
    clock.advance(3_600_000);
    expect(routineRuns(h).length).toBe(0);
    expect(history(h, routine.id)[0]).toMatchObject({
      status: "skipped",
      note: "Pause all is on.",
    });

    h.settings({ paused: false });
    const bot = h.store.bots.get(h.bot.id);
    if (!bot) throw new Error("no bot");
    h.store.bots.update({ ...bot, paused: true });
    clock.advance(86_400_000);
    expect(routineRuns(h).length).toBe(0);
    expect(history(h, routine.id)[0]?.note).toBe("Kivo is paused.");

    h.store.bots.update({ ...bot, paused: false });
    clock.advance(86_400_000);
    await h.until(() => routineRuns(h).length === 1);
    r.stop();
  });
});

describe("missed runs (master plan 4.10)", () => {
  async function downFrom0800To1000(policy: MissedPolicy) {
    const { clock, h, r } = setup("2026-11-23T07:00:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"), { missedPolicy: policy });
    r.start();
    clock.advance(3_540_000); // 07:59
    r.stop(); // the daemon stops at 08:00
    clock.advance(60_000);
    const h2 = await h.restart({}, () => clock.advance(2 * 3_600_000)); // starts at 10:00
    const r2 = routinesOf(h2.runtime);
    r2.start();
    return { clock, h: h2, r: r2, routine };
  }

  test("down from 08:00 to 10:00 with skip: nothing runs and the miss is recorded", async () => {
    const { h, r, routine } = await downFrom0800To1000("skip");
    await h.flush();
    expect(routineRuns(h).length).toBe(0);
    const [row] = history(h, routine.id);
    expect(row).toMatchObject({ status: "skipped", runId: null });
    expect(row?.note).toContain("1 run was missed while KivoBot was off or asleep");
    expect(row?.note).toContain("Skipped.");
    expect(h.store.routines.get(routine.id)).toMatchObject({
      lastRunStatus: "skipped",
      nextRunAt: "2026-11-24T09:00:00.000Z",
    });
    r.stop();
  });

  test("down from 08:00 to 10:00 with run_once: exactly one run starts", async () => {
    const { h, r, routine } = await downFrom0800To1000("run_once");
    await h.until(() => routineRuns(h).length === 1);
    await h.flush();
    expect(routineRuns(h).length).toBe(1);
    expect(history(h, routine.id)[0]?.note).toContain("Ran once to catch up.");
    expect(h.store.routines.get(routine.id)?.nextRunAt).toBe("2026-11-24T09:00:00.000Z");
    r.stop();
  });

  test("three firings missed: run_once still starts exactly one run", async () => {
    const { clock, h, r } = setup("2026-11-23T07:00:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"), { missedPolicy: "run_once" });
    r.start();
    r.stop();
    const h2 = await h.restart({}, () => clock.advance(51 * 3_600_000)); // 10:00 on the 25th
    const r2 = routinesOf(h2.runtime);
    r2.start();
    await h2.until(() => routineRuns(h2).length === 1);
    await h2.flush();
    expect(routineRuns(h2).length).toBe(1);
    expect(history(h2, routine.id)).toHaveLength(1);
    expect(history(h2, routine.id)[0]?.note).toContain("3 runs were missed");
    r2.stop();
  });

  test("a sleep of more than 90 seconds over the time counts as a wake", async () => {
    const { clock, h, r } = setup("2026-11-23T08:59:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"));
    r.start();
    clock.sleep(10 * 60_000);
    await h.flush();
    expect(routineRuns(h).length).toBe(0);
    expect(history(h, routine.id)[0]?.status).toBe("skipped");
    r.stop();
  });

  test("a short sleep over the time is not a wake: the routine fires", async () => {
    const { clock, h, r } = setup("2026-11-23T08:59:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"));
    r.start();
    clock.sleep(75_000);
    await h.until(() => routineRuns(h).length === 1);
    expect(history(h, routine.id)[0]?.note).toBeNull();
    r.stop();
  });

  test("a Mac that sleeps with run_once runs the routine once when it wakes", async () => {
    const { clock, h, r } = setup("2026-11-23T08:00:00.000Z");
    create(h, r, cron("0 9 * * *"), { missedPolicy: "run_once" });
    r.start();
    clock.sleep(5 * 3_600_000);
    await h.until(() => routineRuns(h).length === 1);
    await h.flush();
    expect(routineRuns(h).length).toBe(1);
    r.stop();
  });

  test("a clock set back does not leave a routine idle until the old time", async () => {
    const { clock, h, r } = setup("2026-11-23T08:00:00.000Z");
    r.start();
    clock.jump(400 * 86_400_000); // a clock that ran far ahead
    const routine = create(h, r, cron("0 9 * * *"));
    expect(routine.nextRunAt).toMatch(/^2027-/);
    clock.jump(-400 * 86_400_000); // and is put right
    r.scheduler.handleWake();
    expect(h.store.routines.get(routine.id)?.nextRunAt).toBe("2026-11-23T09:00:00.000Z");
    r.stop();
  });

  test("a clock set back after a firing does not fire the same time again", async () => {
    const { clock, h, r } = setup("2026-11-23T08:59:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"));
    r.start();
    clock.advance(60_000);
    await h.until(() => routineRuns(h).length === 1, "the run at 09:00");
    await finish(h);
    expect(h.store.routines.get(routine.id)?.nextRunAt).toBe("2026-11-24T09:00:00.000Z");

    clock.jump(-10 * 60_000); // back to 08:50
    r.scheduler.handleWake();
    expect(h.store.routines.get(routine.id)?.nextRunAt).toBe("2026-11-24T09:00:00.000Z");
    clock.advance(20 * 60_000); // through 09:00 a second time
    await h.flush();
    expect(routineRuns(h).length).toBe(1);
    expect(history(h, routine.id)).toHaveLength(1);

    clock.advance(86_400_000);
    await h.until(() => routineRuns(h).length === 2, "the next day's run");
    r.stop();
  });
});

describe("editing and switching off", () => {
  test("disabling a routine cancels its timer and nothing fires", async () => {
    const { clock, h, r } = setup("2026-11-23T08:00:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"));
    r.start();
    expect(clock.pending()).toBe(2); // the 30-second check and the timer for 09:00

    r.service.update(routine.id, { enabled: false });
    expect(h.store.routines.get(routine.id)?.nextRunAt).toBeNull();
    expect(clock.pending()).toBe(1);
    clock.advance(3 * 86_400_000);
    expect(routineRuns(h).length).toBe(0);
    expect(history(h, routine.id)).toHaveLength(0);

    // Switching it on again waits for the next time. It does not catch up.
    r.service.update(routine.id, { enabled: true });
    expect(h.store.routines.get(routine.id)?.nextRunAt).toBe("2026-11-26T09:00:00.000Z");
    expect(clock.pending()).toBe(2);
    r.stop();
  });

  test("editing the schedule moves nextRunAt and the timer", async () => {
    const { clock, h, r } = setup("2026-11-23T07:00:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"));
    r.start();
    expect(routine.nextRunAt).toBe("2026-11-23T09:00:00.000Z");

    const edited = r.service.update(routine.id, { schedule: cron("0 18 * * *") });
    expect(edited.nextRunAt).toBe("2026-11-23T18:00:00.000Z");
    expect(edited.scheduleText).toBe("At 06:00 PM");

    clock.advance(3 * 3_600_000); // 10:00: the old time has passed
    expect(routineRuns(h).length).toBe(0);
    clock.advance(8 * 3_600_000); // 18:00
    await h.until(() => routineRuns(h).length === 1);
    expect(history(h, routine.id)[0]?.firedAt).toBe("2026-11-23T18:00:00.000Z");
    r.stop();
  });

  test("deleting a routine stops it", async () => {
    const { clock, h, r } = setup("2026-11-23T08:00:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"));
    r.start();
    r.service.delete(routine.id);
    expect(clock.pending()).toBe(1);
    clock.advance(86_400_000);
    expect(routineRuns(h).length).toBe(0);
    r.stop();
  });
});

describe("the runs it starts", () => {
  test("a routine run's approval card expires after 30 minutes and the run ends expired", async () => {
    const { clock, h, r } = setup("2026-11-23T08:59:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"));
    r.start();
    clock.advance(60_000);
    await h.until(() => h.engine.sessions.some((s) => s.inTurn));
    const [run] = routineRuns(h);
    if (!run) throw new Error("no run");
    h.engine.last().emit({
      type: "approval_request",
      requestId: "a1",
      callId: null,
      toolKind: "shell",
      title: "Run a command",
      detail: "rm -rf build",
      canAlwaysAllow: true,
    });
    await h.until(() => h.status(run.id) === "waiting_approval", "waiting_approval");
    const card = h.store.approvals.listByStatus(["pending"])[0];
    expect(card?.expiresAt).toBe("2026-11-23T09:30:00.000Z");

    clock.advance(29 * 60_000);
    expect(h.status(run.id)).toBe("waiting_approval");
    clock.advance(60_000);
    await h.runtime.orchestrator.whenEnded(run.id);
    await h.flush();
    expect(h.status(run.id)).toBe("expired");
    expect(history(h, routine.id)[0]).toMatchObject({ status: "expired", runId: run.id });
    expect(h.store.routines.get(routine.id)?.lastRunStatus).toBe("expired");
    r.stop();
  });

  test("a routine run ends as failed after the routine timeout, 15 minutes, not 30", async () => {
    const { clock, h, r } = setup("2026-11-23T08:59:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"));
    r.start();
    clock.advance(60_000);
    await h.until(() => h.engine.sessions.some((s) => s.inTurn));
    const [run] = routineRuns(h);
    if (!run) throw new Error("no run");
    clock.advance(14 * 60_000);
    expect(h.status(run.id)).toBe("running");
    clock.advance(60_000);
    await h.runtime.orchestrator.whenEnded(run.id);
    await h.flush();
    expect(h.status(run.id)).toBe("failed");
    expect(history(h, routine.id)[0]?.status).toBe("failed");
    expect(history(h, routine.id)[0]?.note).toBeTruthy();
    r.stop();
  });

  test("a restart ends the active routine run as interrupted, and it is not run again", async () => {
    const { clock, h, r } = setup("2026-11-23T08:59:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"));
    r.start();
    clock.advance(60_000);
    await h.until(() => h.engine.sessions.some((s) => s.inTurn));
    r.stop();

    const h2 = await h.restart();
    const r2 = routinesOf(h2.runtime);
    r2.start();
    await h2.flush();
    expect(routineRuns(h2)).toHaveLength(1);
    expect(routineRuns(h2)[0]?.status).toBe("interrupted");
    expect(history(h2, routine.id)[0]?.status).toBe("interrupted");
    expect(h2.store.routines.get(routine.id)?.lastRunStatus).toBe("interrupted");
    r2.stop();
  });

  test("a firing the daemon claimed but never queued is marked failed at the next start", async () => {
    const { clock, h, r } = setup("2026-11-23T08:00:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"));
    h.store.routineRuns.insert({
      id: "01KR0VTRVN0000000000000009",
      routineId: routine.id,
      runId: null,
      status: "queued",
      firedAt: new Date(clock.now()).toISOString(),
      endedAt: null,
      note: null,
    });
    r.start();
    expect(history(h, routine.id)[0]).toMatchObject({
      status: "failed",
      note: "KivoBot stopped before this run was queued.",
    });
    r.stop();
  });

  test("Run now starts one run, leaves the schedule alone, and refuses while it is running", async () => {
    const { clock, h, r } = setup("2026-11-23T08:00:00.000Z");
    const routine = create(h, r, cron("0 9 * * *"));
    r.start();
    const row = r.service.runNow(routine.id);
    expect(row.status).toBe("queued");
    await h.until(() => routineRuns(h).length === 1);
    expect(h.store.routines.get(routine.id)?.nextRunAt).toBe("2026-11-23T09:00:00.000Z");
    expect(() => r.service.runNow(routine.id)).toThrow("is still running");
    await finish(h);
    expect(history(h, routine.id)[0]).toMatchObject({
      status: "completed",
      note: "Started with Run now.",
    });
    clock.advance(3_600_000);
    await h.until(() => routineRuns(h).length === 2);
    r.stop();
  });

  test("ten skips while a run is still waiting keep that run's row and its result", async () => {
    const { clock, h, r } = setup("2026-11-23T09:01:00.000Z");
    h.settings({ routineTimeoutMinutes: 120 });
    const routine = create(h, r, cron("*/5 * * * *"));
    r.start();
    clock.advance(4 * 60_000);
    await h.until(() => h.engine.sessions.some((s) => s.inTurn), "the run at 09:05");
    const [run] = routineRuns(h);
    if (!run) throw new Error("no run");

    clock.advance(HISTORY_KEEP * 5 * 60_000); // ten more times, each one skipped
    const rows = history(h, routine.id);
    expect(rows).toHaveLength(HISTORY_KEEP);
    expect(rows.filter((x) => x.status === "skipped")).toHaveLength(HISTORY_KEEP - 1);
    expect(rows[0]?.firedAt).toBe("2026-11-23T09:55:00.000Z");
    expect(rows.at(-1)).toMatchObject({ runId: run.id, status: "running" });

    await finish(h);
    expect(history(h, routine.id).at(-1)).toMatchObject({ runId: run.id, status: "completed" });
    r.stop();
  });

  test("ten firings are kept for each routine", async () => {
    const { clock, h, r } = setup("2026-11-23T09:01:00.000Z");
    const routine = create(h, r, cron("*/5 * * * *"));
    r.start();
    for (let i = 1; i <= HISTORY_KEEP + 3; i++) {
      clock.advance(i === 1 ? 4 * 60_000 : 5 * 60_000);
      await h.until(() => routineRuns(h).length === i, `run ${i}`);
      await finish(h);
    }
    const rows = history(h, routine.id);
    expect(rows).toHaveLength(HISTORY_KEEP);
    expect(rows.map((x) => x.firedAt)).toEqual([...rows.map((x) => x.firedAt)].sort().reverse());
    expect(rows[0]?.firedAt).toBe("2026-11-23T10:05:00.000Z");
    r.stop();
  });
});
