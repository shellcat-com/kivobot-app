// Processes by system (M3, T55): how a process tree is started and stopped, how the process
// list is read, the memory pressure reading, and keeping the computer awake.
//
// macOS and Linux share the POSIX branch: process groups (setsid), signals to the group, and
// `ps`. Windows has no process groups and no signals: the tree is read from PowerShell's
// Win32_Process by parent links, each link is checked against the start times, and every
// process left is ended with `taskkill /F`, always forced. Only macOS is tested
// (docs/platforms.md).

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { type Env, type HostSystem, hostSystem, windowsProgram } from "./system";

/** Spawn options that make a child the head of a tree KivoBot can stop as one. */
export interface TreeSpawnOptions {
  /** POSIX: setsid(), so the child leads a new process group whose id is its pid. */
  detached: boolean;
  /** Windows: no console window for the child. */
  windowsHide?: boolean;
}

/**
 * On macOS and Linux a child starts its own process group. On Windows it stays attached:
 * a detached child gets a console window of its own, and the tree is found by parent links,
 * not by group.
 */
export function treeSpawnOptions(system: HostSystem = hostSystem()): TreeSpawnOptions {
  return system === "windows" ? { detached: false, windowsHide: true } : { detached: true };
}

/** What ending a Windows tree needs from the system. Tests pass fakes. */
export interface WindowsKillIo {
  /** Runs a program and gives its exit code (null when it did not run). */
  run(argv: string[]): number | null;
  /** Every process on this Windows computer. */
  processes(): WindowsProcess[];
}

export interface SignalIo extends WindowsKillIo {
  /** process.kill */
  kill(pid: number, signal: NodeJS.Signals | 0): void;
}

const SYSTEM_SIGNAL_IO: SignalIo = {
  kill: (pid, signal) => {
    process.kill(pid, signal);
  },
  run: (argv) => {
    const [cmd = "", ...args] = argv;
    const out = spawnSync(cmd, args, { stdio: "ignore", timeout: 10_000, windowsHide: true });
    return out.error ? null : out.status;
  },
  processes: () => windowsProcesses(),
};

/** taskkill's exit code when no process has the pid. */
export const TASKKILL_NOT_FOUND = 128;

function errno(code: "ESRCH" | "EPERM", message: string): NodeJS.ErrnoException {
  return Object.assign(new Error(message), { code });
}

/**
 * Signals the tree that `pgid` leads, the way `process.kill(-pgid, signal)` does on POSIX, and
 * throws the same way: an error with code ESRCH when it is gone, EPERM when it may not be
 * signalled. Signal 0 only checks.
 *
 * On Windows, signal 0 checks the head process alone, and every other signal ends the checked
 * tree (windowsKillTree): Windows has no polite stop for a console program, so a SIGTERM is
 * forced there too. A child whose head has already exited is not found (untested).
 */
export function signalTree(
  pgid: number,
  signal: NodeJS.Signals | 0,
  system: HostSystem = hostSystem(),
  io: SignalIo = SYSTEM_SIGNAL_IO,
): void {
  if (system !== "windows") {
    io.kill(-pgid, signal);
    return;
  }
  if (signal === 0) {
    io.kill(pgid, 0);
    return;
  }
  const { codes } = windowsKillTree(pgid, true, io);
  if (codes.some((code) => code !== 0 && code !== TASKKILL_NOT_FOUND)) {
    throw errno("EPERM", `taskkill could not stop process ${pgid}`);
  }
  if (!codes.includes(0)) throw errno("ESRCH", `No process ${pgid}`);
}

/**
 * The command that ends one process on Windows. There is no `/T`: taskkill's own walk down
 * the tree trusts every parent link, and Windows gives a dead parent's pid to new processes.
 */
export function taskkillArgv(pid: number, env: Env = process.env): string[] {
  return [windowsProgram("taskkill.exe", env), "/PID", String(pid), "/F"];
}

/**
 * Ends the checked tree below `root` on Windows, one process at a time, the head first so
 * it starts nothing new. With `includeRoot` false the head is left running. Gives the pids
 * it asked taskkill to end and taskkill's exit code for each.
 */
export function windowsKillTree(
  root: number,
  includeRoot: boolean,
  io: WindowsKillIo = SYSTEM_SIGNAL_IO,
): { pids: number[]; codes: Array<number | null> } {
  const pids = windowsTreeOf(root, io.processes())
    .map((row) => row.pid)
    .filter((pid) => includeRoot || pid !== root);
  return { pids, codes: pids.map((pid) => io.run(taskkillArgv(pid))) };
}

/** `ps` arguments that list every process with these columns (`pid=,ppid=,...`). */
export function psAllArgs(columns: string, system: HostSystem = hostSystem()): string[] {
  // macOS keeps the arguments it had before T55. procps on Linux reads `-e` for every process.
  return system === "mac" ? ["-axo", columns] : ["-e", "-o", columns];
}

// ---------- Windows process list ----------

/** One process from Win32_Process. */
export interface WindowsProcess {
  pid: number;
  ppid: number;
  /** The working set in KB. */
  rssKb: number;
  /** When it started, as an ISO time in UTC, or null when Windows did not say. */
  start: string | null;
  /** Its command line, or null when Windows does not show it (another user's process). */
  args: string | null;
}

/**
 * PowerShell that prints every process as JSON. The start time is written as ISO in UTC, so
 * the text is the same whatever the user's language.
 */
export const WINDOWS_PROCESS_SCRIPT = [
  "Get-CimInstance Win32_Process | ForEach-Object {",
  "[pscustomobject]@{ pid = $_.ProcessId; ppid = $_.ParentProcessId;",
  "rss = [int64]($_.WorkingSetSize / 1024);",
  "start = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') } else { $null };",
  "args = $_.CommandLine } } | ConvertTo-Json -Compress",
].join(" ");

export function windowsProcessArgv(env: Env = process.env): string[] {
  return [
    windowsProgram("powershell.exe", env),
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    WINDOWS_PROCESS_SCRIPT,
  ];
}

/** Reads what WINDOWS_PROCESS_SCRIPT prints. One process prints an object, not a list. */
export function parseWindowsProcesses(json: string): WindowsProcess[] {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return [];
  }
  const rows = Array.isArray(data) ? data : data && typeof data === "object" ? [data] : [];
  const out: WindowsProcess[] = [];
  for (const row of rows as Array<Record<string, unknown>>) {
    const pid = Number(row.pid);
    const ppid = Number(row.ppid);
    if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(ppid)) continue;
    const rss = Number(row.rss);
    out.push({
      pid,
      ppid,
      rssKb: Number.isFinite(rss) && rss >= 0 ? rss : 0,
      start: typeof row.start === "string" && row.start.length > 0 ? row.start : null,
      args: typeof row.args === "string" ? row.args : null,
    });
  }
  return out;
}

/** Every process on this Windows computer, or [] when PowerShell does not answer. */
export function windowsProcesses(
  run: (argv: string[]) => string | null = runForText,
): WindowsProcess[] {
  const text = run(windowsProcessArgv());
  return text === null ? [] : parseWindowsProcesses(text);
}

function runForText(argv: string[]): string | null {
  const [cmd = "", ...args] = argv;
  const out = spawnSync(cmd, args, {
    encoding: "utf8",
    timeout: 10_000,
    stdio: ["ignore", "pipe", "ignore"],
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  return out.status === 0 ? out.stdout : null;
}

function startMs(row: { start: string | null }): number {
  return row.start === null ? Number.NaN : Date.parse(row.start);
}

/**
 * `root` and every process below it on Windows, by parent links that the start times agree
 * with. Windows keeps a parent's pid in its children after the parent exits and then gives
 * that pid to a new process, so a parent link alone can point at a stranger. A real child
 * never started before its parent: a row is kept only when both start times are known and
 * the child's is not the earlier one. Nothing below a dropped row is followed.
 *
 * The head must be in the list. When it has exited, its children cannot be checked and the
 * tree is empty.
 */
export function windowsTreeOf<T extends { pid: number; ppid: number; start: string | null }>(
  root: number,
  rows: readonly T[],
): T[] {
  const head = rows.find((row) => row.pid === root);
  if (!head) return [];
  const children = new Map<number, T[]>();
  for (const row of rows) {
    const list = children.get(row.ppid) ?? [];
    list.push(row);
    children.set(row.ppid, list);
  }
  const out: T[] = [head];
  const queue = [head];
  const seen = new Set<number>([root]);
  while (queue.length > 0) {
    const parent = queue.shift() as T;
    const parentStart = startMs(parent);
    for (const child of children.get(parent.pid) ?? []) {
      if (seen.has(child.pid)) continue;
      const childStart = startMs(child);
      // NaN (a start time Windows did not give) fails this comparison, so the row is dropped.
      if (!(childStart >= parentStart)) continue;
      seen.add(child.pid);
      out.push(child);
      queue.push(child);
    }
  }
  return out;
}

// ---------- memory pressure ----------

/** The levels macOS reports, which the supervisor reads (1 normal, 2 warning, 4 critical). */
export const PRESSURE = { normal: 1, warning: 2, critical: 4 } as const;

/**
 * Linux pressure stall information (/proc/pressure/memory) as a macOS level: critical when
 * every task stalled on memory for at least 10% of the last 10 s ("full"), warning when some
 * task did ("some"), else normal. The thresholds are a first guess (untested).
 */
export function parseLinuxPressure(text: string): number | null {
  const avg10 = (kind: string): number | null => {
    const match = new RegExp(`^${kind}\\s.*\\bavg10=([0-9.]+)`, "m").exec(text);
    return match ? Number(match[1]) : null;
  };
  const some = avg10("some");
  const full = avg10("full");
  if (some === null && full === null) return null;
  if ((full ?? 0) >= 10) return PRESSURE.critical;
  if ((some ?? 0) >= 10) return PRESSURE.warning;
  return PRESSURE.normal;
}

export interface PressureIo {
  /** Runs a program and gives its stdout, or null. */
  run(argv: string[]): string | null;
  readFile(path: string): string | null;
}

const SYSTEM_PRESSURE_IO: PressureIo = {
  run: (argv) => {
    const [cmd = "", ...args] = argv;
    const out = spawnSync(cmd, args, {
      encoding: "utf8",
      timeout: 2_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.status === 0 ? out.stdout : null;
  },
  readFile: (path) => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return null;
    }
  },
};

/**
 * The memory pressure level, or null when the system gives none.
 * - macOS: `sysctl kern.memorystatus_vm_pressure_level`.
 * - Linux: /proc/pressure/memory (kernel 4.20 and later), see parseLinuxPressure.
 * - Windows: null. Runs are never held for memory there.
 */
export function memoryPressureLevel(
  system: HostSystem = hostSystem(),
  io: PressureIo = SYSTEM_PRESSURE_IO,
): number | null {
  if (system === "mac") {
    // As before T55, to the letter: an empty or 0 reading is 0, not null. Only a sysctl that
    // did not run, or text that is not a whole number, gives null.
    const value = Number(io.run(["sysctl", "-n", "kern.memorystatus_vm_pressure_level"])?.trim());
    return Number.isInteger(value) ? value : null;
  }
  if (system === "linux") {
    const text = io.readFile("/proc/pressure/memory");
    return text === null ? null : parseLinuxPressure(text);
  }
  return null;
}

// ---------- keep awake ----------

/**
 * The command that keeps the computer from sleeping while `pid` lives, or null when KivoBot
 * has none for this system. The holder ends by itself when `pid` ends.
 * - macOS: `caffeinate -i -w <pid>`.
 * - Linux: systemd-inhibit around `tail --pid=<pid>` (GNU tail). Systems without systemd
 *   have no inhibitor and the command fails to start, which is harmless.
 * - Windows: null (SetThreadExecutionState needs a long-lived native thread).
 */
export function keepAwakeArgv(pid: number, system: HostSystem = hostSystem()): string[] | null {
  if (system === "mac") return ["caffeinate", "-i", "-w", String(pid)];
  if (system === "linux") {
    return [
      "systemd-inhibit",
      "--what=idle:sleep",
      "--who=KivoBot",
      "--why=A bot is working",
      "--mode=block",
      "tail",
      `--pid=${pid}`,
      "-f",
      "/dev/null",
    ];
  }
  return null;
}
