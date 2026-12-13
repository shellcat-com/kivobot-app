import { describe, expect, test } from "bun:test";
import { groupAlive, killTree, STDERR_TAIL_BYTES, spawnEngine } from "./spawn";

const env = { PATH: process.env.PATH ?? "/usr/bin:/bin" };

/** The pids in a process group, from ps. */
function groupPids(pgid: number): number[] {
  const out = Bun.spawnSync(["ps", "-o", "pid=", "-g", String(pgid)]).stdout.toString();
  return out
    .split("\n")
    .map((s) => Number(s.trim()))
    .filter((n) => n > 0);
}

async function waitForPids(pgid: number, count: number): Promise<number[]> {
  for (let i = 0; i < 100; i++) {
    const pids = groupPids(pgid);
    if (pids.length >= count) return pids;
    await Bun.sleep(20);
  }
  return groupPids(pgid);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("spawnEngine", () => {
  test("starts the child as the leader of its own process group", async () => {
    const p = spawnEngine({ argv: ["sh", "-c", "ps -o pgid= -p $$"], cwd: "/", env });
    const lines: string[] = [];
    for await (const line of p.lines()) lines.push(line.trim());
    await p.exited;
    expect(lines).toEqual([String(p.pid)]);
    expect(p.pid).not.toBe(process.pid);
  });

  test("reads stdout lines written in partial chunks, with U+2028 inside one", async () => {
    // The child writes one JSON line in three pieces, with pauses between them.
    const script = [
      "const w = (s) => process.stdout.write(s);",
      'w(\'{"id":1,"text":"a \');',
      "await Bun.sleep(30);",
      'w(\'b"}\\n{"id"\');',
      "await Bun.sleep(30);",
      "w(':2}\\n');",
    ].join("\n");
    const p = spawnEngine({ argv: [process.execPath, "-e", script], cwd: "/", env });
    const lines: string[] = [];
    for await (const line of p.lines()) lines.push(line);
    expect(await p.exited).toBe(0);
    expect(lines.map((l) => JSON.parse(l))).toEqual([{ id: 1, text: "a b" }, { id: 2 }]);
  });

  test("echoes stdin through a pipe", async () => {
    const p = spawnEngine({ argv: ["head", "-n", "1"], cwd: "/", env });
    p.write("hello\n");
    const lines: string[] = [];
    for await (const line of p.lines()) lines.push(line);
    expect(lines).toEqual(["hello"]);
  });

  test("removes the API-key variables from the child's environment unless keepKeys is set", async () => {
    const keyed = { ...env, ANTHROPIC_API_KEY: "k1", OPENAI_API_KEY: "k2", KEEP_ME: "yes" };
    const argv = ["sh", "-c", 'echo "[$ANTHROPIC_API_KEY][$OPENAI_API_KEY][$KEEP_ME]"'];
    const read = async (keepKeys?: boolean): Promise<string[]> => {
      const p = spawnEngine({ argv, cwd: "/", env: keyed, stdin: "ignore", keepKeys });
      const lines: string[] = [];
      for await (const line of p.lines()) lines.push(line);
      await p.exited;
      return lines;
    };
    expect(await read()).toEqual(["[][][yes]"]);
    expect(await read(true)).toEqual(["[k1][k2][yes]"]);
  });

  test("keeps only the last 64 KB of stderr that nobody reads", async () => {
    // 300 KB of stderr would fill the pipe and block the child if nothing drained it.
    const script = [
      'const line = "x".repeat(1023) + "\\n";',
      "for (let i = 0; i < 300; i++) process.stderr.write(line);",
      'process.stderr.write("the end\\n");',
      'console.log("done");',
    ].join("\n");
    const p = spawnEngine({ argv: [process.execPath, "-e", script], cwd: "/", env });
    const lines: string[] = [];
    for await (const line of p.lines()) lines.push(line);
    expect(await p.exited).toBe(0);
    expect(lines).toEqual(["done"]);
    for (let i = 0; i < 100 && !p.stderrTail().endsWith("the end\n"); i++) await Bun.sleep(10);
    const tail = p.stderrTail();
    expect(tail.endsWith("the end\n")).toBe(true);
    expect(tail.length).toBeLessThanOrEqual(STDERR_TAIL_BYTES);
    expect(tail.length).toBeGreaterThan(STDERR_TAIL_BYTES - 2048);
  });

  test("stderrLines starts with the stderr written before it was read", async () => {
    const p = spawnEngine({
      argv: ["sh", "-c", "echo early >&2; sleep 0.2; echo late >&2"],
      cwd: "/",
      env,
      stdin: "ignore",
    });
    await Bun.sleep(100);
    const lines: string[] = [];
    for await (const line of p.stderrLines()) lines.push(line);
    expect(lines).toEqual(["early", "late"]);
  });

  test("reports a stdout line over the cap and goes on with the next line", async () => {
    const script = 'console.log("a"); console.log("x".repeat(9 * 1024 * 1024)); console.log("b");';
    const seen: string[] = [];
    const p = spawnEngine({
      argv: [process.execPath, "-e", script],
      cwd: "/",
      env,
      onLineTooLong: (stream, error) => seen.push(`${stream}:${error.name}`),
    });
    const lines: string[] = [];
    for await (const line of p.lines()) lines.push(line);
    expect(lines).toEqual(["a", "b"]);
    expect(seen).toEqual(["stdout:LineTooLongError"]);
  });
});

describe("kill", () => {
  test("resolves when called right after stdout ends, before the child is reaped", async () => {
    // macOS answers EPERM for a group that holds only an exited, unreaped leader.
    for (let i = 0; i < 10; i++) {
      const p = spawnEngine({ argv: ["sh", "-c", "echo hi"], cwd: "/", env, stdin: "ignore" });
      for await (const _line of p.lines()) {
        // Read to the end of stdout.
      }
      const results = await Promise.allSettled([p.kill(), p.kill()]);
      expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
    }
  });

  test("gives every caller the same promise", async () => {
    const p = spawnEngine({ argv: ["sleep", "60"], cwd: "/", env, stdin: "ignore" });
    const first = p.kill();
    expect(p.kill()).toBe(first);
    await first;
    expect(p.kill()).toBe(first);
    expect(groupAlive(p.pid)).toBe(false);
  });

  test("sends no signal once the process has exited", async () => {
    const p = spawnEngine({ argv: ["true"], cwd: "/", env, stdin: "ignore" });
    await p.exited;
    const realKill = process.kill;
    const calls: Array<[number, string | number | undefined]> = [];
    process.kill = ((pid: number, signal?: string | number) => {
      calls.push([pid, signal]);
      return true;
    }) as typeof process.kill;
    try {
      await p.kill();
    } finally {
      process.kill = realKill;
    }
    expect(calls).toEqual([]);
  });
});

describe("killTree", () => {
  test("gives up 10 seconds after SIGKILL when the group never goes away", async () => {
    const realKill = process.kill;
    const realNow = Date.now;
    const signals: Array<string | number | undefined> = [];
    // A group that takes every signal and stays. The clock runs 200 times faster.
    // Other test files can leave timers that call process.kill while this runs, so only
    // signals for this test's own fake group count.
    process.kill = ((pid: number, signal?: string | number) => {
      if (Math.abs(pid) === 999_999) signals.push(signal);
      else return realKill(pid, signal);
      return true;
    }) as typeof process.kill;
    const t0 = realNow();
    Date.now = () => t0 + (realNow() - t0) * 200;
    try {
      const started = Date.now();
      await expect(killTree(999_999, { graceMs: 0 })).rejects.toThrow("still alive");
      const waited = Date.now() - started;
      expect(waited).toBeGreaterThanOrEqual(10_000);
      expect(waited).toBeLessThan(20_000);
    } finally {
      process.kill = realKill;
      Date.now = realNow;
    }
    expect(signals.filter((s) => s !== 0)).toEqual(["SIGTERM", "SIGKILL"]);
  });

  test("treats EPERM as gone for a child of this process, and as an error otherwise", async () => {
    const realKill = process.kill;
    process.kill = (() => {
      throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
    }) as typeof process.kill;
    try {
      await killTree(999_999, { ownChild: true });
      await expect(killTree(999_999)).rejects.toThrow("EPERM");
    } finally {
      process.kill = realKill;
    }
  });

  test("ends the leader and its grandchildren with SIGTERM", async () => {
    const p = spawnEngine({
      argv: ["sh", "-c", "sleep 60 & sleep 60 & wait"],
      cwd: "/",
      env,
      stdin: "ignore",
    });
    const pids = await waitForPids(p.pid, 3);
    expect(pids.length).toBe(3);
    const started = Date.now();
    await p.kill();
    expect(Date.now() - started).toBeLessThan(2000);
    expect(pids.filter(alive)).toEqual([]);
    expect(groupAlive(p.pid)).toBe(false);
  });

  test("sends SIGKILL 5 seconds after SIGTERM when the group ignores SIGTERM", async () => {
    // An ignored signal stays ignored across exec, so the sleeps ignore SIGTERM too.
    const p = spawnEngine({
      argv: ["sh", "-c", "trap '' TERM; sleep 60 & sleep 60 & wait"],
      cwd: "/",
      env,
      stdin: "ignore",
    });
    const pids = await waitForPids(p.pid, 3);
    expect(pids.length).toBe(3);
    const started = Date.now();
    await killTree(p.pid, { exited: p.exited });
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(5000);
    expect(elapsed).toBeLessThan(7000);
    expect(pids.filter(alive)).toEqual([]);
  }, 10_000);

  test("returns at once for a group that is already gone", async () => {
    const p = spawnEngine({ argv: ["true"], cwd: "/", env, stdin: "ignore" });
    await p.exited;
    const started = Date.now();
    await killTree(p.pid);
    expect(Date.now() - started).toBeLessThan(500);
  });
});
