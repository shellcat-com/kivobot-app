import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { examples } from "@kivobot/contracts/examples";
import { codexAdapter } from "@kivobot/engine-codex";
import type { ProbeTarget } from "@kivobot/engine-kit";
import { subprocessProbe } from "./probe";

// A fake `codex` whose `--version` never answers and leaves a grandchild behind. The Codex
// adapter's probe has no cancel, so only the runner process can end what it started.

const dir = mkdtempSync(join(tmpdir(), "kivo-probe-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function fakeCodex(name: string): { bin: string; pids: () => number[] } {
  const bin = join(dir, name);
  const out = join(dir, `${name}.pids`);
  writeFileSync(bin, `#!/bin/sh\nsleep 60 &\necho $! >> "${out}"\necho $$ >> "${out}"\nsleep 60\n`);
  chmodSync(bin, 0o755);
  return {
    bin,
    pids: () =>
      existsSync(out) ? readFileSync(out, "utf8").split("\n").filter(Boolean).map(Number) : [],
  };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(check: () => boolean, ms = 5_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await Bun.sleep(25);
  }
  return false;
}

function target(bin: string, timeoutMs: number): ProbeTarget {
  return {
    preset: null,
    path: "/usr/bin:/bin",
    binaryPathOverride: bin,
    env: { PATH: "/usr/bin:/bin", HOME: dir },
    timeoutMs,
  };
}

const codexRow = { ...examples.connection, id: "codex", kind: "codex" as const, label: "Codex" };

describe("subprocessProbe", () => {
  test("cancel ends the runner and every process the probe started", async () => {
    const fake = fakeCodex("hang");
    const handle = subprocessProbe(codexAdapter, codexRow, target(fake.bin, 60_000));
    handle.result.catch(() => {});
    expect(await until(() => fake.pids().length === 2)).toBe(true);
    const pids = fake.pids();
    expect(pids.every(alive)).toBe(true);
    await handle.cancel();
    expect(await until(() => !pids.some(alive))).toBe(true);
  }, 20_000);

  test("a probe that ends by itself leaves nothing behind", async () => {
    const fake = fakeCodex("short");
    const handle = subprocessProbe(codexAdapter, codexRow, target(fake.bin, 500));
    const result = await handle.result;
    expect(result.state).toBe("error");
    const pids = fake.pids();
    expect(pids.length).toBe(2);
    expect(await until(() => !pids.some(alive))).toBe(true);
  }, 20_000);

  test("a mock row runs in this process", async () => {
    const known = { ...examples.connection, state: "connected" } as never;
    const handle = subprocessProbe(
      { ...codexAdapter, probe: async () => known },
      { ...codexRow, kind: "mock" },
      target("/x", 100),
    );
    expect(await handle.result).toBe(known);
    await handle.cancel();
  });
});
