// Starts Claude Code for the Agent SDK in its own process group (master plan 4.4, rule 4).
// The SDK's `spawnClaudeCodeProcess` hook gets a Node-style process. This wraps the engine-kit
// process helper, which starts the child detached and removes the API-key variables.

import { EventEmitter } from "node:events";
import { Readable, Writable } from "node:stream";
import type { SpawnedProcess, SpawnOptions } from "@anthropic-ai/claude-agent-sdk";
import { signalTree } from "@kivobot/engine-kit/platform";
import { type EngineProcess, groupAlive, killTree, spawnEngine } from "@kivobot/engine-kit/process";

// biome-ignore lint/suspicious/noExplicitAny: EventEmitter listeners take any arguments.
type Listener = (...args: any[]) => void;

export interface ClaudeProcess {
  /** The child's pid, which is also its process group id. */
  readonly pgid: number;
  readonly engine: EngineProcess;
  /** Resolves when the child has exited. */
  readonly exited: Promise<{ code: number | null; signal: string | null }>;
  /** Ends the whole group: SIGTERM, then SIGKILL after the grace period. */
  killGroup(graceMs?: number): Promise<void>;
}

/**
 * Returns a spawn function for the SDK, and calls `onSpawn` with each process it starts.
 * A session starts exactly one.
 */
export function createSpawner(onSpawn: (p: ClaudeProcess) => void) {
  return (options: SpawnOptions): SpawnedProcess => {
    const engine = spawnEngine({
      argv: [options.command, ...options.args],
      cwd: options.cwd ?? process.cwd(),
      env: options.env,
    });
    const proc = engine.proc;
    const emitter = new EventEmitter();
    let killed = false;
    let exitCode: number | null = null;
    let signalCode: NodeJS.Signals | null = null;
    let hasExited = false;

    const exited = engine.exited.then(() => {
      hasExited = true;
      signalCode = (proc.signalCode as NodeJS.Signals | null) ?? null;
      exitCode = signalCode ? null : proc.exitCode;
      return { code: exitCode, signal: signalCode as string | null };
    });
    exited.then(({ code, signal }) => emitter.emit("exit", code, signal));

    const killGroup = async (graceMs?: number): Promise<void> => {
      killed = true;
      await engine.kill(graceMs).catch(() => {});
      // The leader may be gone while its children live on. Its pid stays reserved while
      // anything in its group lives, so a group that still answers holds only what this
      // child left behind.
      if (groupAlive(engine.pid)) await killTree(engine.pid, { graceMs, ownChild: true });
      // Let Bun reap the leader, so no zombie is left in the group when this resolves.
      await Promise.race([exited, Bun.sleep(1000)]);
    };

    const stdin = new Writable({
      write(chunk, _encoding, callback) {
        try {
          const sink = proc.stdin;
          if (sink && typeof sink === "object") {
            sink.write(chunk);
            sink.flush();
          }
          callback();
        } catch (error) {
          callback(error as Error);
        }
      },
      final(callback) {
        try {
          const sink = proc.stdin;
          if (sink && typeof sink === "object") sink.end();
        } catch {
          // The child has gone already.
        }
        callback();
      },
    });
    // A write after the child exited is not worth a crash. The exit is reported on its own.
    stdin.on("error", () => {});

    const stdout = Readable.fromWeb(
      proc.stdout as unknown as import("node:stream/web").ReadableStream<Uint8Array>,
    );

    options.signal.addEventListener("abort", () => void killGroup().catch(() => {}), {
      once: true,
    });

    onSpawn({ pgid: engine.pid, engine, exited, killGroup });

    const spawned: SpawnedProcess = {
      stdin,
      stdout,
      get killed() {
        return killed;
      },
      get exitCode() {
        return exitCode;
      },
      get signalCode() {
        return signalCode;
      },
      kill(signal) {
        killed = true;
        if (hasExited) return false;
        try {
          signalTree(engine.pid, signal);
          return true;
        } catch {
          return false;
        }
      },
      on(event: "exit" | "error", listener: Listener) {
        emitter.on(event, listener);
      },
      once(event: "exit" | "error", listener: Listener) {
        emitter.once(event, listener);
      },
      off(event: "exit" | "error", listener: Listener) {
        emitter.off(event, listener);
      },
    } as SpawnedProcess;
    return spawned;
  };
}
