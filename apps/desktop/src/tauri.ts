import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Shared by build.ts and dev.ts. Rust lives in ~/.cargo (rustup, installed for this user
// only, with no change to shell profiles), so the Tauri CLI gets that folder on its PATH.

export const repoRoot = join(import.meta.dir, "..", "..", "..");
export const desktopDir = join(import.meta.dir, "..");
export const cargoBin = join(homedir(), ".cargo", "bin");

/** The environment for the Tauri CLI: ~/.cargo/bin first on PATH. */
export function tauriEnv(): Record<string, string | undefined> {
  if (!existsSync(join(cargoBin, "cargo"))) {
    console.error(
      `Rust is not installed: ${join(cargoBin, "cargo")} is missing.\n` +
        "Install it for this user only:\n" +
        "  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --no-modify-path --profile minimal",
    );
    process.exit(1);
  }
  return { ...process.env, PATH: `${cargoBin}:${process.env.PATH ?? ""}` };
}

/**
 * The same environment without the variables that make Tauri's bundler sign with an Apple
 * identity, notarise, or sign an update: every APPLE_* and every TAURI_SIGNING_*. app:build
 * and dmg:build use it, so they can only sign ad hoc, whatever the shell has set.
 */
export function withoutSigningEnv(
  env: Record<string, string | undefined>,
): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !/^(APPLE_|TAURI_SIGNING_)/i.test(name)),
  );
}

/** Runs a command and stops this script when it fails. */
export async function run(cmd: string[], cwd: string, env = process.env): Promise<void> {
  console.log(`\n$ ${cmd.join(" ")}`);
  const proc = Bun.spawn(cmd, { cwd, env, stdout: "inherit", stderr: "inherit" });
  const code = await proc.exited;
  if (code !== 0) {
    console.error(`Failed with exit code ${code}: ${cmd.join(" ")}`);
    process.exit(code);
  }
}
