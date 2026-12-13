import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import {
  hostSystem,
  keepAwakeArgv,
  memoryPressureLevel,
  signalTree,
  type WindowsProcess,
  windowsProcesses,
  windowsTreeOf,
} from "@kivobot/engine-kit/platform";
import type {
  KeepAwake,
  MemoryPressureReader,
  ProcessInspector,
  ProcessMember,
  SupervisorPorts,
} from "./ports";

// The real supervisor ports. On macOS they use `ps`, `sysctl`, `caffeinate`, and signals.
// Linux uses the same `ps` and signals; Windows reads PowerShell's process list and ends
// each process of a tree with taskkill (T55, both untested; see @kivobot/engine-kit/platform).
// The daemon passes them to the runtime. Core's own tests use the fakes.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Parses what `ps -o lstart=` prints, such as "Mon Nov 23 03:55:01 2026". `ps` runs with
 * TZ=UTC and the C locale (see `run`), so the text is UTC with English month names.
 */
export function parseStartKey(text: string): number | null {
  // Windows start keys are ISO times (T55).
  if (/^\d{4}-\d{2}-\d{2}T/.test(text.trim())) {
    const at = Date.parse(text.trim());
    return Number.isNaN(at) ? null : at;
  }
  const parts = text.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const [, mon = "", day = "", time = "", year = ""] = parts;
  const month = MONTHS.indexOf(mon);
  const [h, m, s] = time.split(":").map(Number);
  const at = Date.UTC(Number(year), month, Number(day), h ?? NaN, m ?? NaN, s ?? NaN);
  return month < 0 || Number.isNaN(at) ? null : at;
}

function run(cmd: string, args: string[]): string | null {
  try {
    return execFileSync(cmd, args, {
      encoding: "utf8",
      timeout: 2_000,
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, TZ: "UTC", LC_ALL: "C" },
    });
  } catch {
    return null;
  }
}

function signalGroup(pgid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    signalTree(pgid, signal);
    return true;
  } catch {
    return false;
  }
}

/** What `killGroupChecked` needs from the system. Tests pass fakes. */
export interface GroupSignals {
  startKey(pid: number): string | null;
  signal(pgid: number, signal: NodeJS.Signals | 0): boolean;
  later(fn: () => void, ms: number): void;
}

const SYSTEM_SIGNALS: GroupSignals = {
  startKey: (pid) => systemProcessInspector.startKey(pid),
  signal: signalGroup,
  later: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    timer.unref?.();
  },
};

/**
 * Ends a process group: SIGTERM, then SIGKILL after the grace period. Before each signal it
 * checks the group's leader again. A leader whose start time differs from the recorded one is
 * another process that was given the same pid, so the group is left alone. A leader that has
 * exited is fine: its pid cannot be given out while its group still has members.
 * Returns false when nothing was signalled.
 */
export function killGroupChecked(
  pgid: number,
  leaderStartKey: string,
  io: GroupSignals = SYSTEM_SIGNALS,
  graceMs = 3_000,
): boolean {
  // A pgid of 0 or 1 would signal this process's own group or every process.
  if (!Number.isInteger(pgid) || pgid <= 1) return false;
  const stillOurs = () => {
    const current = io.startKey(pgid);
    return current === null || current === leaderStartKey;
  };
  if (!stillOurs()) return false;
  if (!io.signal(pgid, "SIGTERM")) return false;
  io.later(() => {
    if (stillOurs() && io.signal(pgid, 0)) io.signal(pgid, "SIGKILL");
  }, graceMs);
  return true;
}

/**
 * Windows has no process groups: the "group" is the tree below its head, by parent links
 * that the start times agree with. A process that started before its parent only has a
 * reused pid for a parent and is not a member (T55, untested).
 */
export function windowsGroupMembers(
  pgid: number,
  rows: readonly WindowsProcess[],
): ProcessMember[] {
  return windowsTreeOf(pgid, rows).map((p) => ({
    pid: p.pid,
    startedAt: p.start === null ? null : parseStartKey(p.start),
  }));
}

export const systemProcessInspector: ProcessInspector = {
  startKey(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return null;
    if (hostSystem() === "windows") {
      return windowsProcesses().find((p) => p.pid === pid)?.start ?? null;
    }
    const text = run("ps", ["-o", "lstart=", "-p", String(pid)])?.trim() ?? "";
    return text.length > 0 ? text : null;
  },
  startTime: parseStartKey,
  groupMembers(pgid) {
    if (!Number.isInteger(pgid) || pgid <= 1) return [];
    if (hostSystem() === "windows") return windowsGroupMembers(pgid, windowsProcesses());
    const out = run("ps", ["-A", "-o", "pid=,pgid=,lstart="]) ?? "";
    const members: ProcessMember[] = [];
    for (const line of out.split("\n")) {
      const match = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
      if (!match || Number(match[2]) !== pgid) continue;
      members.push({ pid: Number(match[1]), startedAt: parseStartKey(match[3] ?? "") });
    }
    return members;
  },
  killGroup(pgid, leaderStartKey) {
    killGroupChecked(pgid, leaderStartKey);
  },
};

export const systemMemoryPressure: MemoryPressureReader = {
  level() {
    return memoryPressureLevel();
  },
};

/**
 * Holds `caffeinate -i` while held. `-w` makes it end by itself if the daemon dies. Linux
 * holds systemd-inhibit instead, and Windows nothing (T55, untested).
 */
export function caffeinateKeepAwake(): KeepAwake {
  let child: ChildProcess | null = null;
  return {
    hold() {
      const argv = keepAwakeArgv(process.pid);
      if (child || argv === null) return;
      const [cmd = "", ...args] = argv;
      try {
        const started = spawn(cmd, args, { stdio: "ignore" });
        started.on("error", () => {
          if (child === started) child = null;
        });
        started.on("exit", () => {
          if (child === started) child = null;
        });
        child = started;
      } catch {
        child = null;
      }
    },
    release() {
      const current = child;
      child = null;
      current?.kill("SIGTERM");
    },
  };
}

/** The real ports, for the daemon. */
export function systemSupervisorPorts(): SupervisorPorts {
  return {
    inspector: systemProcessInspector,
    pressure: systemMemoryPressure,
    keepAwake: caffeinateKeepAwake(),
  };
}
