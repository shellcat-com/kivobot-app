// Ends every process below one process. Engine helpers start their children in new process
// groups (setsid), so killing one group is not enough: this walks the parent links that `ps`
// reports and signals each descendant and its group. The caller's own group is never signalled.
// Windows ends each process of the checked tree with taskkill instead (T55, untested).

import { hostSystem, type WindowsKillIo, windowsKillTree } from "@kivobot/engine-kit/platform";

interface Proc {
  pid: number;
  ppid: number;
  pgid: number;
}

/** Every process on this Mac with its parent and group, from `ps`. */
export async function listProcesses(): Promise<Proc[]> {
  const ps = Bun.spawn(["ps", "-A", "-o", "pid=,ppid=,pgid="], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const text = await new Response(ps.stdout).text();
  await ps.exited;
  const out: Proc[] = [];
  for (const line of text.split("\n")) {
    const [pid, ppid, pgid] = line.trim().split(/\s+/).map(Number);
    if (pid && ppid !== undefined && pgid !== undefined && !Number.isNaN(ppid)) {
      out.push({ pid, ppid, pgid });
    }
  }
  return out;
}

/** The pids below `root`, not counting `root`. */
export function descendantsOf(root: number, procs: readonly Proc[]): Proc[] {
  const children = new Map<number, Proc[]>();
  for (const p of procs) {
    const list = children.get(p.ppid) ?? [];
    list.push(p);
    children.set(p.ppid, list);
  }
  const out: Proc[] = [];
  const queue = [root];
  const seen = new Set<number>([root]);
  while (queue.length > 0) {
    const pid = queue.shift() as number;
    for (const child of children.get(pid) ?? []) {
      if (seen.has(child.pid)) continue;
      seen.add(child.pid);
      out.push(child);
      queue.push(child.pid);
    }
  }
  return out;
}

function send(target: number, signal: NodeJS.Signals): void {
  try {
    process.kill(target, signal);
  } catch {
    // Already gone, or not ours.
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sends SIGTERM to every descendant of `root` and to each of their process groups, waits up to
 * `graceMs`, then SIGKILL to whatever is left. With `includeRoot`, `root` and its group too.
 * Groups this process belongs to are left alone, so the caller never signals itself.
 * Resolves when every signalled process is gone, or after one more `graceMs`.
 */
export async function killDescendants(
  root: number,
  options: { includeRoot?: boolean; graceMs?: number } = {},
): Promise<number[]> {
  const graceMs = options.graceMs ?? 1_000;
  if (hostSystem() === "windows") return killWindowsTree(root, options.includeRoot === true);
  const procs = await listProcesses();
  const own = procs.find((p) => p.pid === process.pid)?.pgid ?? -1;
  const targets = descendantsOf(root, procs);
  const rootProc = procs.find((p) => p.pid === root);
  if (options.includeRoot && rootProc) targets.unshift(rootProc);
  const groups = new Set(targets.map((p) => p.pgid).filter((g) => g > 1 && g !== own));
  const signalAll = (signal: NodeJS.Signals) => {
    for (const g of groups) send(-g, signal);
    for (const p of targets) send(p.pid, signal);
  };
  signalAll("SIGTERM");
  const pids = targets.map((p) => p.pid);
  if (!(await waitGone(pids, graceMs))) {
    signalAll("SIGKILL");
    await waitGone(pids, graceMs);
  }
  return pids;
}

/**
 * Windows (T55, untested): no groups and no signals. The tree below `root` is read by parent
 * links, each link is checked against the start times (a child that started before its
 * parent only has a reused pid for a parent, and is left alone), and every process left is
 * ended by itself with `taskkill /F`. Without `includeRoot`, `root` keeps running.
 * Returns the pids it asked taskkill to end.
 */
export function killWindowsTree(root: number, includeRoot: boolean, io?: WindowsKillIo): number[] {
  return windowsKillTree(root, includeRoot, io).pids;
}

async function waitGone(pids: number[], ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  for (;;) {
    if (!pids.some(alive)) return true;
    if (Date.now() >= end) return false;
    await Bun.sleep(25);
  }
}
