import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { sep } from "node:path";
import { hostSystem, psAllArgs, windowsProcesses } from "@kivobot/engine-kit/platform";

// How much memory each bot's browser uses (M2, T42): the resident size of the Chromium
// started with that bot's profile, plus every process under it (renderers, GPU, network).

interface Proc {
  pid: number;
  ppid: number;
  rssKb: number;
  args: string;
}

function processes(): Proc[] {
  // Windows has no `ps`: PowerShell's process list instead (T55, untested).
  if (hostSystem() === "windows") {
    return windowsProcesses().map((p) => ({ ...p, args: p.args ?? "" }));
  }
  const out = spawnSync("ps", psAllArgs("pid=,ppid=,rss=,args="), { encoding: "utf8" });
  if (out.status !== 0) return [];
  return out.stdout
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      rssKb: Number(m[3]),
      args: m[4] ?? "",
    }));
}

/** Bytes in use by the browser of each profile folder. A profile with no browser running is left out. */
export function browserMemory(profileDirs: readonly string[]): Map<string, number> {
  const all = processes();
  const children = new Map<number, Proc[]>();
  for (const p of all) children.set(p.ppid, [...(children.get(p.ppid) ?? []), p]);
  const out = new Map<string, number>();
  for (const dir of profileDirs) {
    const roots = all.filter(
      (p) => p.args.includes(`--user-data-dir=${dir}`) && !p.args.includes("--type="),
    );
    if (roots.length === 0) continue;
    let kb = 0;
    const seen = new Set<number>();
    const stack = [...roots];
    while (stack.length > 0) {
      const p = stack.pop() as Proc;
      if (seen.has(p.pid)) continue;
      seen.add(p.pid);
      kb += p.rssKb;
      stack.push(...(children.get(p.pid) ?? []));
    }
    out.set(dir, kb * 1024);
  }
  return out;
}

/**
 * Stops Chromium processes a previous daemon left behind: main browser processes (not their
 * helpers, which go with them) whose profile is under `botsDir`. Only those, by pid, with
 * SIGTERM. Returns how many were stopped.
 */
export function sweepOrphans(botsDir: string, kill: (pid: number) => void = defaultKill): number {
  const prefixes = new Set([botsDir.replace(/\/+$/, "") + sep]);
  try {
    prefixes.add(realpathSync(botsDir) + sep);
  } catch {
    // No bots folder yet: nothing can be running from it.
  }
  let stopped = 0;
  for (const p of processes()) {
    if (p.pid === process.pid || p.args.includes("--type=")) continue;
    const owned = [...prefixes].some((prefix) => p.args.includes(`--user-data-dir=${prefix}`));
    if (!owned) continue;
    try {
      kill(p.pid);
      stopped += 1;
    } catch {
      // Gone already.
    }
  }
  return stopped;
}

function defaultKill(pid: number): void {
  process.kill(pid, "SIGTERM");
}
