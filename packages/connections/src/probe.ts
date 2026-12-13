// How the service runs a probe. `ProbeTarget` has no way to cancel a probe, and the engine
// packages are not this task's to change. So the daemon runs each real engine's probe in its
// own process (probe-runner.ts). On a timeout the service ends that process and everything
// below it, and waits for them, before the next probe starts.

import { join } from "node:path";
import type { Connection, EngineKind } from "@kivobot/contracts";
import type { EngineAdapter, ProbeResult, ProbeTarget } from "@kivobot/engine-kit";
import { helperCommand } from "@kivobot/engine-kit/app-bundle";
import { treeSpawnOptions } from "@kivobot/engine-kit/platform";
import { killDescendants } from "./proctree";

export interface ProbeHandle {
  result: Promise<ProbeResult>;
  /** Ends the probe and every process it started. Resolves when they are gone. */
  cancel(): Promise<void>;
}

export type ProbeRunner = (
  adapter: EngineAdapter,
  connection: Connection,
  target: ProbeTarget,
) => ProbeHandle;

/** Calls the adapter in this process. A timed-out probe cannot be stopped this way. */
export const inProcessProbe: ProbeRunner = (adapter, _connection, target) => ({
  result: adapter.probe(target),
  cancel: async () => {},
});

const RUNNER = join(import.meta.dir, "probe-runner.ts");

/**
 * The probe runner's own environment: the daemon's, with the user's PATH. Never the user's
 * provider variables (T40 review): those reach only the agent the probe starts, in `target`.
 */
export function runnerEnv(
  path: string,
  source: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) if (value !== undefined) env[name] = value;
  return { ...env, PATH: path };
}
const RUNNER_KINDS = new Set<EngineKind>(["claude", "codex", "acp"]);

/**
 * Runs the probe of a real engine (Claude Code, Codex, an ACP preset) in probe-runner.ts, in a
 * process group of its own. Other kinds, such as the mocks, run in this process.
 */
export const subprocessProbe: ProbeRunner = (adapter, connection, target) => {
  if (!RUNNER_KINDS.has(connection.kind)) return inProcessProbe(adapter, connection, target);
  // In the self-contained app the compiled daemon runs the probe runner itself (T53).
  const proc = Bun.spawn(helperCommand("probe-runner", RUNNER), {
    env: runnerEnv(target.path),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
    ...treeSpawnOptions(),
  });
  proc.stdin.write(JSON.stringify({ kind: connection.kind, preset: connection.preset, target }));
  void proc.stdin.end();
  const result = (async () => {
    const text = await new Response(proc.stdout).text();
    await proc.exited;
    const last = text.trim().split("\n").at(-1) ?? "";
    let answer: { result?: ProbeResult; error?: { message: string; code: string | null } };
    try {
      answer = JSON.parse(last);
    } catch {
      throw new Error(`The check of ${connection.label} stopped without an answer.`);
    }
    if (answer.result) return answer.result;
    throw Object.assign(new Error(answer.error?.message ?? "The check failed."), {
      code: answer.error?.code ?? undefined,
    });
  })();
  return {
    result,
    async cancel() {
      await killDescendants(proc.pid, { includeRoot: true });
      await proc.exited;
    },
  };
};
