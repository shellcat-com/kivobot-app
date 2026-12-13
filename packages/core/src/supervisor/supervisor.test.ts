import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { defaultSettings, type Settings } from "@kivobot/contracts";
import type { EngineSession } from "@kivobot/engine-kit";
import { FakeClock } from "../clock";
import { silentLogger } from "../ports";
import { createMemoryStore } from "../testing";
import {
  caffeinateKeepAwake,
  fakeSupervisorPorts,
  forbidsRetry,
  type GroupSignals,
  killGroupChecked,
  NO_RETRY_TOOL_KINDS,
  parseStartKey,
  RunWatch,
  Supervisor,
  systemMemoryPressure,
  systemProcessInspector,
  windowsGroupMembers,
} from "./index";

function setup(settings: Partial<Settings> = {}) {
  const store = createMemoryStore();
  const clock = new FakeClock();
  const ports = fakeSupervisorPorts();
  let current: Settings = { ...defaultSettings({ timeZone: "UTC", memoryGb: 16 }), ...settings };
  const supervisor = new Supervisor({
    store,
    clock,
    log: silentLogger,
    settings: () => current,
    ports,
  });
  return {
    store,
    clock,
    ports,
    supervisor,
    set(next: Partial<Settings>) {
      current = { ...current, ...next };
    },
  };
}

const engineWithGroup = (pgid: number | null) => ({ pgid: () => pgid }) as unknown as EngineSession;

describe("engine process records", () => {
  test("a session that names its group is recorded with its start time, and removed when it ends", () => {
    const t = setup();
    t.ports.inspector.add(4242, Date.parse("2026-11-23T08:59:00Z"));
    t.supervisor.track("s1", engineWithGroup(4242), { botId: "b1", connectionId: "c1" });
    expect(t.store.engineProcesses.list()).toMatchObject([
      { pid: 4242, startKey: `start-${Date.parse("2026-11-23T08:59:00Z")}`, sessionId: "s1" },
    ]);
    t.supervisor.untrack("s1");
    expect(t.store.engineProcesses.list()).toEqual([]);
  });

  test("a session without a group (the mock engine) is not recorded", () => {
    const t = setup();
    t.supervisor.track("s1", {} as EngineSession, { botId: "b1", connectionId: "c1" });
    t.supervisor.track("s2", engineWithGroup(null), { botId: "b1", connectionId: "c1" });
    expect(t.store.engineProcesses.list()).toEqual([]);
  });

  test("at startup, leftovers are killed only after the start-time check", () => {
    const t = setup();
    const before = t.clock.now() - 60_000;
    // Still running with the recorded start time: killed.
    t.ports.inspector.add(100, before);
    // The pid now names another process: left alone.
    t.ports.inspector.add(200, before + 5_000);
    // The leader has exited and its child lives on in the group: killed by group id.
    t.ports.inspector.add(301, before + 1_000, 300);
    // Gone: nothing to kill.
    const rows = [
      { id: "p1", pid: 100, startKey: `start-${before}` },
      { id: "p2", pid: 200, startKey: `start-${before}` },
      { id: "p3", pid: 300, startKey: `start-${before}` },
      { id: "p4", pid: 400, startKey: `start-${before}` },
      { id: "p5", pid: 500, startKey: null },
    ];
    for (const row of rows) {
      t.store.engineProcesses.insert({
        ...row,
        botId: "b1",
        connectionId: "c1",
        sessionId: null,
        startedAt: new Date(before).toISOString(),
      });
    }
    expect(t.supervisor.killLeftovers()).toBe(2);
    expect(t.ports.inspector.killed.sort()).toEqual([100, 300]);
    expect(t.ports.inspector.processes.has(200)).toBe(true);
    expect(t.store.engineProcesses.list()).toEqual([]);
  });

  test("a group whose members started after this daemon is not ours", () => {
    const t = setup();
    const before = t.clock.now() - 60_000;
    t.ports.inspector.add(601, t.clock.now() + 10_000, 600);
    t.store.engineProcesses.insert({
      id: "p6",
      pid: 600,
      startKey: `start-${before}`,
      botId: "b1",
      connectionId: "c1",
      sessionId: null,
      startedAt: new Date(before).toISOString(),
    });
    expect(t.supervisor.killLeftovers()).toBe(0);
    expect(t.ports.inspector.killed).toEqual([]);
  });
});

describe("a group is signalled only while its leader is the recorded process", () => {
  function io(leader: { key: string | null }) {
    const sent: string[] = [];
    let later: (() => void) | null = null;
    const signals: GroupSignals = {
      startKey: () => leader.key,
      signal: (pgid, signal) => {
        sent.push(`${pgid}:${signal}`);
        return true;
      },
      later: (fn) => {
        later = fn;
      },
    };
    return { sent, signals, fire: () => (later as (() => void) | null)?.() };
  }

  test("TERM, then KILL after the grace, when the leader is unchanged", () => {
    const t = io({ key: "k1" });
    expect(killGroupChecked(900, "k1", t.signals)).toBe(true);
    t.fire();
    expect(t.sent).toEqual(["900:SIGTERM", "900:0", "900:SIGKILL"]);
  });

  test("no signal at all when the leader's start time differs", () => {
    const t = io({ key: "someone else" });
    expect(killGroupChecked(900, "k1", t.signals)).toBe(false);
    expect(t.sent).toEqual([]);
  });

  test("no KILL when the pid names another process by the time the grace ends", () => {
    const leader = { key: "k1" as string | null };
    const t = io(leader);
    killGroupChecked(900, "k1", t.signals);
    leader.key = "a new process";
    t.fire();
    expect(t.sent).toEqual(["900:SIGTERM"]);
  });

  test("a group whose leader has exited is still ended", () => {
    const t = io({ key: null });
    expect(killGroupChecked(900, "k1", t.signals)).toBe(true);
    t.fire();
    expect(t.sent).toEqual(["900:SIGTERM", "900:0", "900:SIGKILL"]);
  });

  test("pgid 0 and 1 are never signalled", () => {
    const t = io({ key: null });
    expect(killGroupChecked(0, "k", t.signals)).toBe(false);
    expect(killGroupChecked(1, "k", t.signals)).toBe(false);
    expect(t.sent).toEqual([]);
  });

  test("killTracked checks the recorded start time too", () => {
    const t = setup();
    t.ports.inspector.add(4300, 1_000);
    t.supervisor.track("s1", engineWithGroup(4300), { botId: "b1", connectionId: "c1" });
    // The engine died and its pid was given to another process.
    t.ports.inspector.exit(4300);
    t.ports.inspector.add(4300, 2_000);
    t.supervisor.killTracked("s1");
    expect(t.ports.inspector.killed).toEqual([]);
    expect(t.ports.inspector.refused).toEqual([4300]);
    expect(t.ports.inspector.processes.has(4300)).toBe(true);
  });

  test("killTracked leaves alone a group whose start time could not be read", () => {
    const t = setup();
    t.supervisor.track("s1", engineWithGroup(4400), { botId: "b1", connectionId: "c1" });
    t.supervisor.killTracked("s1");
    expect(t.ports.inspector.killed).toEqual([]);
  });
});

describe("keep-awake, pressure, and idle timers", () => {
  test("caffeinate is held while a run is active and the setting is on", () => {
    const t = setup();
    t.supervisor.syncKeepAwake(1);
    expect(t.ports.keepAwake.holding).toBe(true);
    t.supervisor.syncKeepAwake(2);
    expect(t.ports.keepAwake.holds).toBe(1);
    t.supervisor.syncKeepAwake(0);
    expect(t.ports.keepAwake.holding).toBe(false);
    t.set({ keepAwake: false });
    t.supervisor.syncKeepAwake(1);
    expect(t.ports.keepAwake.holding).toBe(false);
  });

  test("the pressure reading is reused for two seconds, level 2 does not hold, and 4 does", () => {
    const t = setup();
    expect(t.supervisor.pressureHigh()).toBe(false);
    t.ports.pressure.value = 2;
    t.clock.advance(2_000);
    expect(t.supervisor.pressureLevel()).toBe(2);
    expect(t.supervisor.pressureHigh()).toBe(false);
    t.ports.pressure.value = 4;
    expect(t.supervisor.pressureHigh()).toBe(false);
    t.clock.advance(2_000);
    expect(t.supervisor.pressureHigh()).toBe(true);
    expect(t.supervisor.pressureLevel()).toBe(4);
    t.ports.pressure.value = null;
    t.supervisor.refreshPressure();
    expect(t.supervisor.pressureHigh()).toBe(false);
  });

  test("an idle timer fires after the idle setting unless cancelled", () => {
    const t = setup({ idleEngineSeconds: 120 });
    let fired = 0;
    t.supervisor.scheduleIdle("b1", () => fired++);
    t.clock.advance(119_999);
    expect(fired).toBe(0);
    t.clock.advance(1);
    expect(fired).toBe(1);
    t.supervisor.scheduleIdle("b1", () => fired++);
    t.supervisor.cancelIdle("b1");
    t.clock.advance(200_000);
    expect(fired).toBe(1);
  });
});

describe("the watchdog", () => {
  function watch(clock: FakeClock, timeoutMs = 30 * 60_000) {
    const log: string[] = [];
    const w = new RunWatch({
      clock,
      silenceMs: 5 * 60_000,
      timeoutMs,
      onBlocked: (blocked) => log.push(blocked ? "blocked" : "unblocked"),
      onTimeout: () => log.push("timeout"),
    });
    return { w, log };
  }

  test("five minutes of silence marks the run blocked, and the next event clears it", () => {
    const clock = new FakeClock();
    const { w, log } = watch(clock);
    w.resume();
    clock.advance(4 * 60_000);
    w.event();
    clock.advance(4 * 60_000 + 59_999);
    expect(log).toEqual([]);
    clock.advance(1);
    expect(log).toEqual(["blocked"]);
    expect(w.isBlocked()).toBe(true);
    w.event();
    expect(log).toEqual(["blocked", "unblocked"]);
  });

  test("the timeout counts working time only", () => {
    const clock = new FakeClock();
    const { w, log } = watch(clock, 10 * 60_000);
    const timeouts = () => log.filter((l) => l === "timeout").length;
    w.resume();
    clock.advance(6 * 60_000);
    w.event();
    w.pause();
    clock.advance(60 * 60_000);
    expect(timeouts()).toBe(0);
    w.resume();
    clock.advance(4 * 60_000 - 1);
    expect(timeouts()).toBe(0);
    clock.advance(1);
    expect(timeouts()).toBe(1);
  });

  test("a stopped watch never fires", () => {
    const clock = new FakeClock();
    const { w, log } = watch(clock);
    w.resume();
    w.stop();
    clock.advance(24 * 60 * 60_000);
    expect(log).toEqual([]);
  });
});

describe("the crash-retry rule", () => {
  test("shell, file_edit, file_write, browser, and mcp forbid a retry", () => {
    expect([...NO_RETRY_TOOL_KINDS].sort() as string[]).toEqual(
      ["browser", "file_edit", "file_write", "mcp", "shell"].sort(),
    );
    expect(forbidsRetry("file_read")).toBe(false);
    expect(forbidsRetry("search")).toBe(false);
    expect(forbidsRetry("shell")).toBe(true);
  });
});

describe("the real ports on this Mac", () => {
  test("ps start times parse as UTC", () => {
    const at = parseStartKey("Mon Nov 23 03:55:01 2026");
    expect(at).toBe(Date.parse("2026-11-23T03:55:01Z"));
    expect(parseStartKey("not a date")).toBeNull();
  });

  test("Windows start keys are ISO times (T55)", () => {
    expect(parseStartKey("2026-11-24T01:02:03.0000000Z")).toBe(Date.parse("2026-11-24T01:02:03Z"));
    expect(parseStartKey("2026-13-45Tnope")).toBeNull();
  });

  test("a Windows group leaves out a process that started before its parent (T55)", () => {
    const row = (pid: number, ppid: number, start: string | null) => ({
      pid,
      ppid,
      rssKb: 1,
      start,
      args: null,
    });
    const rows = [
      row(900, 4, "2026-11-24T10:00:00.0000000Z"),
      row(901, 900, "2026-11-24T10:00:05.0000000Z"),
      row(902, 901, "2026-11-24T10:00:06.0000000Z"),
      // Its parent 900 exited long ago and the pid went to our leader: not ours.
      row(700, 900, "2026-11-23T08:00:00.0000000Z"),
      row(701, 700, "2026-11-24T10:00:09.0000000Z"),
      // No start time: the link cannot be checked.
      row(903, 900, null),
    ];
    expect(windowsGroupMembers(900, rows)).toEqual([
      { pid: 900, startedAt: Date.parse("2026-11-24T10:00:00Z") },
      { pid: 901, startedAt: Date.parse("2026-11-24T10:00:05Z") },
      { pid: 902, startedAt: Date.parse("2026-11-24T10:00:06Z") },
    ]);
    // A leader that has exited: its children cannot be checked.
    expect(windowsGroupMembers(900, rows.slice(1))).toEqual([]);
  });

  test.if(process.platform === "darwin")(
    "a detached process group is found by its start time and killed as a group",
    async () => {
      const child = spawn("sleep", ["30"], { detached: true, stdio: "ignore" });
      const pid = child.pid ?? 0;
      const exited = new Promise<void>((resolve) => child.on("exit", () => resolve()));
      try {
        const key = systemProcessInspector.startKey(pid);
        expect(key).not.toBeNull();
        const at = systemProcessInspector.startTime(key ?? "");
        expect(Math.abs((at ?? 0) - Date.now())).toBeLessThan(10_000);
        expect(systemProcessInspector.groupMembers(pid).map((m) => m.pid)).toContain(pid);
        systemProcessInspector.killGroup(pid, key ?? "");
        await exited;
        expect(systemProcessInspector.startKey(pid)).toBeNull();
      } finally {
        child.kill("SIGKILL");
      }
    },
  );

  test.if(process.platform === "darwin")(
    "a real group is not signalled when the start key does not match",
    async () => {
      const child = spawn("sleep", ["30"], { detached: true, stdio: "ignore" });
      const pid = child.pid ?? 0;
      try {
        systemProcessInspector.killGroup(pid, "Mon Jan  1 00:00:00 2001");
        await Bun.sleep(200);
        expect(systemProcessInspector.startKey(pid)).not.toBeNull();
      } finally {
        child.kill("SIGKILL");
      }
    },
  );

  test.if(process.platform === "darwin")("the pressure level reads as a number", () => {
    const level = systemMemoryPressure.level();
    expect(typeof level).toBe("number");
  });

  test.if(process.platform === "darwin")(
    "caffeinate runs while held and stops when released",
    async () => {
      const keep = caffeinateKeepAwake();
      const mine = () =>
        (
          Bun.spawnSync(["pgrep", "-f", `caffeinate -i -w ${process.pid}`]).stdout.toString() ?? ""
        ).trim();
      keep.hold();
      await Bun.sleep(200);
      expect(mine().length).toBeGreaterThan(0);
      keep.release();
      for (let i = 0; i < 20 && mine().length > 0; i++) await Bun.sleep(50);
      expect(mine()).toBe("");
    },
  );
});
