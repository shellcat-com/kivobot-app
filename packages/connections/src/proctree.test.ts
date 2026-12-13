import { describe, expect, test } from "bun:test";
import type { WindowsKillIo, WindowsProcess } from "@kivobot/engine-kit/platform";
import { descendantsOf, killWindowsTree } from "./proctree";

// The Windows branch (T55) with a faked process list and a faked taskkill. Nothing here
// starts a Windows program.

const TASKKILL = "C:\\Windows\\System32\\taskkill.exe";

function row(pid: number, ppid: number, start: string | null): WindowsProcess {
  return { pid, ppid, rssKb: 1, start, args: null };
}

function fakeIo(rows: WindowsProcess[]) {
  const runs: string[][] = [];
  const io: WindowsKillIo = {
    processes: () => rows,
    run: (argv) => {
      runs.push(argv);
      return 0;
    },
  };
  return { io, runs };
}

const ROWS = [
  row(100, 4, "2026-11-24T10:00:00.0000000Z"),
  row(101, 100, "2026-11-24T10:00:01.0000000Z"),
  row(102, 101, "2026-11-24T10:00:02.0000000Z"),
  // Started at the same instant as its parent: kept.
  row(103, 100, "2026-11-24T10:00:00.0000000Z"),
  // Older than 100: its real parent exited and 100 was given the pid. Not ours.
  row(50, 100, "2026-11-20T09:00:00.0000000Z"),
  row(51, 50, "2026-11-24T10:00:03.0000000Z"),
  // Windows did not say when it started: the link cannot be checked.
  row(104, 100, null),
  row(200, 4, "2026-11-24T10:00:04.0000000Z"),
];

describe("the Windows process tree", () => {
  test("ends each checked process by itself, with no /T", () => {
    const { io, runs } = fakeIo(ROWS);
    expect(killWindowsTree(100, true, io)).toEqual([100, 101, 103, 102]);
    expect(runs).toEqual([
      [TASKKILL, "/PID", "100", "/F"],
      [TASKKILL, "/PID", "101", "/F"],
      [TASKKILL, "/PID", "103", "/F"],
      [TASKKILL, "/PID", "102", "/F"],
    ]);
    expect(runs.flat()).not.toContain("/T");
  });

  test("a process that started before its parent is left alone, with all below it", () => {
    const { io, runs } = fakeIo(ROWS);
    const pids = killWindowsTree(100, true, io);
    for (const stranger of [50, 51, 104, 200]) {
      expect(pids).not.toContain(stranger);
      expect(runs.map((argv) => argv[2])).not.toContain(String(stranger));
    }
  });

  test("without includeRoot the head keeps running", () => {
    const { io, runs } = fakeIo(ROWS);
    expect(killWindowsTree(100, false, io)).toEqual([101, 103, 102]);
    expect(runs.map((argv) => argv[2])).toEqual(["101", "103", "102"]);
  });

  test("a head that is not in the list ends nothing", () => {
    const { io, runs } = fakeIo(ROWS.filter((p) => p.pid !== 100));
    expect(killWindowsTree(100, true, io)).toEqual([]);
    expect(runs).toEqual([]);
  });
});

describe("the POSIX process tree", () => {
  test("descendants are found by parent links, not counting the root", () => {
    const procs = [
      { pid: 10, ppid: 1, pgid: 10 },
      { pid: 11, ppid: 10, pgid: 11 },
      { pid: 12, ppid: 11, pgid: 11 },
      { pid: 20, ppid: 1, pgid: 20 },
    ];
    expect(descendantsOf(10, procs).map((p) => p.pid)).toEqual([11, 12]);
  });
});
