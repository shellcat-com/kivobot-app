import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { UpdateProcess, UpdateSpawner } from "./runner";

// A stand-in for update commands in dev mode (T51), for tests: no test may update a real
// program. It starts no process. KIVOBOT_FAKE_UPDATES=1 turns it on, with KIVOBOT_DEV=1.
//
// KIVOBOT_FAKE_UPDATES_DIR (optional) is a folder the test owns:
//   <rowId>.plan     what the next update of that program does: ok, fail, admin, or slow
//                    (prints until it is stopped). Default ok.
//   <rowId>.version  written on success with the newest version, so a fake program can
//                    print it for `--version`.
// KIVOBOT_FAKE_UPDATES_MS is the wait between lines (default 250).

export type FakePlan = "ok" | "fail" | "admin" | "slow";
const PLANS: readonly FakePlan[] = ["ok", "fail", "admin", "slow"];

export function fakeUpdateSpawnerFromEnv(
  env: Record<string, string | undefined>,
): UpdateSpawner | null {
  if (env.KIVOBOT_FAKE_UPDATES !== "1") return null;
  const dir = env.KIVOBOT_FAKE_UPDATES_DIR ?? null;
  const stepMs = Number(env.KIVOBOT_FAKE_UPDATES_MS ?? "250") || 250;
  return fakeUpdateSpawner({
    stepMs,
    plan: (rowId) => {
      if (!dir) return "ok";
      const file = join(dir, `${rowId}.plan`);
      if (!existsSync(file)) return "ok";
      const word = readFileSync(file, "utf8").trim() as FakePlan;
      return PLANS.includes(word) ? word : "ok";
    },
    updated: (rowId, version) => {
      if (dir && version) writeFileSync(join(dir, `${rowId}.version`), `${version}\n`);
    },
  });
}

const LINES: Record<Exclude<FakePlan, "slow">, { lines: string[]; code: number }> = {
  ok: {
    lines: ["Reading the package list", "Downloading {version}", "Installing", "Done"],
    code: 0,
  },
  fail: {
    lines: ["Reading the package list", "Downloading {version}", "error: the download stopped"],
    code: 1,
  },
  admin: {
    lines: [
      "Reading the package list",
      "npm error code EACCES",
      "npm error syscall rename",
      "npm error Error: EACCES: permission denied, rename '/usr/local/lib/node_modules/fake'",
    ],
    code: 243,
  },
};

export function fakeUpdateSpawner(options: {
  stepMs: number;
  plan(rowId: string): FakePlan;
  updated(rowId: string, version: string | null): void;
}): UpdateSpawner {
  return (input): UpdateProcess => {
    const plan = options.plan(input.rowId);
    const version = input.latestVersion ?? "the newest version";
    let timer: ReturnType<typeof setTimeout> | null = null;
    let finish: (code: number) => void = () => {};
    const exited = new Promise<number>((resolve) => {
      finish = (code) => {
        if (timer) clearTimeout(timer);
        timer = null;
        resolve(code);
      };
    });
    let step = 0;
    const tick = () => {
      if (plan === "slow") {
        input.onLine(`Working, step ${++step}`);
        timer = setTimeout(tick, options.stepMs);
        return;
      }
      const script = LINES[plan];
      const line = script.lines[step++];
      if (line === undefined) {
        if (plan === "ok") options.updated(input.rowId, input.latestVersion);
        finish(script.code);
        return;
      }
      input.onLine(line.replace("{version}", version));
      timer = setTimeout(tick, options.stepMs);
    };
    timer = setTimeout(tick, options.stepMs);
    return {
      exited,
      kill: async () => finish(143),
    };
  };
}
