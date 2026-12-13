// Short commands: a version check, a model list. Each runs in its own process group.

import { accessSync, constants } from "node:fs";
import { spawnEngine } from "@kivobot/engine-kit/process";

/**
 * Runs a short command and returns its stdout, the end of its stderr, and its exit code, or
 * null on timeout.
 */
export async function runShort(
  argv: string[],
  env: Record<string, string>,
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string; code: number } | null> {
  const p = spawnEngine({ argv, cwd: process.cwd(), env, stdin: "ignore" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  const read = (async () => {
    const lines: string[] = [];
    // Read stderr to its end alongside stdout, so nothing printed just before exit is lost.
    // Keep the last 200 lines: a short command's help or error, never a stream.
    const errors: string[] = [];
    const readErrors = (async () => {
      for await (const line of p.stderrLines()) {
        errors.push(line);
        if (errors.length > 200) errors.shift();
      }
    })();
    for await (const line of p.lines()) lines.push(line);
    const code = await p.exited;
    await readErrors;
    return { stdout: lines.join("\n"), stderr: errors.join("\n"), code };
  })();
  const result = await Promise.race([read, timeout]);
  clearTimeout(timer);
  if (result === null) await p.kill(500).catch(() => {});
  return result;
}

/** The binary to use: the user's choice when it is executable, else `command` on `path`. */
export function findBinary(command: string, override: string | null, path: string): string | null {
  if (override) {
    try {
      accessSync(override, constants.X_OK);
      return override;
    } catch {
      return null;
    }
  }
  return Bun.which(command, { PATH: path }) ?? null;
}

/** "1.19.5" from any text that holds a version number. null when there is none. */
export function parseVersion(text: string): string | null {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(text);
  return match ? `${match[1]}.${match[2]}.${match[3]}` : null;
}
