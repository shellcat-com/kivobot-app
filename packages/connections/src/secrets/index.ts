// Environment variable values for providers (M2, T40), kept in the macOS Keychain as generic
// passwords: service `app.kivobot.provider.<data folder hash>.<connection id>`, account = the
// variable name. The hash keeps two KivoBot copies with different data folders apart.
// A value is written through `security -i` on stdin, so it never appears in a process list,
// and read back only when that provider starts. Nothing here logs a value.
//
// Values are printable ASCII only (decided in the T40 review): `security -w` prints a value
// with other bytes as hex, and ASCII makes one character one byte for the line limit below.

import { createHash } from "node:crypto";
import { PROVIDER_LAUNCH_LIMITS } from "@kivobot/contracts";

/** A short hash of the data folder, for the Keychain service name. */
export function dataScope(dataDir: string): string {
  return createHash("sha256").update(dataDir).digest("hex").slice(0, 12);
}

/** The Keychain service for one provider's variables. */
export function keychainService(connectionId: string, scope: string): string {
  return `app.kivobot.provider.${scope}.${connectionId}`;
}

export interface ProviderSecrets {
  /** Saves or replaces one value. Throws when the value is refused or the Keychain fails. */
  set(connectionId: string, name: string, value: string): void;
  /** The value, or null when there is none or the Keychain did not answer. */
  get(connectionId: string, name: string): string | null;
  /** Deletes one value. A missing one is not an error. */
  remove(connectionId: string, name: string): void;
}

/** Runs `/usr/bin/security` with arguments and optional stdin. For tests to replace. */
export type SecurityRunner = (args: string[], stdin?: string) => { code: number; stdout: string };

const SECURITY = "/usr/bin/security";
/** `security` exits with this when the item is not there. */
const NOT_FOUND = 44;
/** A locked Keychain may wait for a password prompt. The daemon waits this long at most. */
export const SECURITY_TIMEOUT_MS = 5_000;
/**
 * `security -i` reads a command line in 4,095-byte pieces and runs the rest as another
 * command. A whole line, newline included, stays under this.
 */
export const SECURITY_LINE_MAX_BYTES = 4_000;

export const runSecurity: SecurityRunner = (args, stdin) => {
  const result = Bun.spawnSync([SECURITY, ...args], {
    stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin),
    stdout: "pipe",
    stderr: "ignore",
    timeout: SECURITY_TIMEOUT_MS,
  });
  // A timed-out run has no exit code: a failure.
  return { code: result.exitCode ?? 1, stdout: result.stdout?.toString() ?? "" };
};

/** A word for one line of `security -i`: in double quotes, with `\` and `"` escaped. */
export function quoteForSecurity(word: string): string {
  return `"${word.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
}

/** Why a value cannot be stored, or null. Printable ASCII, one line, at most 3,500 characters. */
export function valueProblem(value: string): string | null {
  if (value.length === 0) return "A value cannot be empty.";
  if (/[\r\n]/.test(value)) return "A value must be one line of text.";
  if (!/^[\x20-\x7e]+$/.test(value)) {
    return "A value may hold only letters, digits, spaces, and the symbols on a US keyboard.";
  }
  if (value.length > PROVIDER_LAUNCH_LIMITS.envValue) {
    return `A value can be at most ${PROVIDER_LAUNCH_LIMITS.envValue} characters.`;
  }
  return null;
}

/** True for a value KivoBot will store. */
export function isStorableValue(value: string): boolean {
  return valueProblem(value) === null;
}

/** The `security -i` line that saves one value. Throws when it would be too long. */
export function addCommandLine(service: string, name: string, value: string): string {
  const line = `${[
    "add-generic-password",
    "-U",
    "-s",
    quoteForSecurity(service),
    "-a",
    quoteForSecurity(name),
    "-l",
    quoteForSecurity(`KivoBot ${name}`),
    "-w",
    quoteForSecurity(value),
  ].join(" ")}\n`;
  if (new TextEncoder().encode(line).length > SECURITY_LINE_MAX_BYTES) {
    throw new Error(
      "This value is too long for the Keychain once quotes and backslashes are escaped. Use a shorter value.",
    );
  }
  return line;
}

export function keychainSecrets(scope: string, run: SecurityRunner = runSecurity): ProviderSecrets {
  const service = (id: string) => keychainService(id, scope);
  const secrets: ProviderSecrets = {
    set(connectionId, name, value) {
      const problem = valueProblem(value);
      if (problem) throw new Error(problem);
      const line = addCommandLine(service(connectionId), name, value);
      const result = run(["-i"], line);
      // `security -i` exits 0 even when a command fails, so read the value back. A value that
      // does not read back is deleted, so nothing half-saved stays in the Keychain.
      if (result.code !== 0 || secrets.get(connectionId, name) !== value) {
        try {
          secrets.remove(connectionId, name);
        } catch {
          // Nothing more to do: the caller reports the failure.
        }
        throw new Error("The Keychain did not save the value.");
      }
    },
    get(connectionId, name) {
      const result = run(["find-generic-password", "-s", service(connectionId), "-a", name, "-w"]);
      if (result.code !== 0) return null;
      return result.stdout.endsWith("\n") ? result.stdout.slice(0, -1) : result.stdout;
    },
    remove(connectionId, name) {
      const result = run(["delete-generic-password", "-s", service(connectionId), "-a", name]);
      if (result.code !== 0 && result.code !== NOT_FOUND) {
        throw new Error("The Keychain did not delete the value.");
      }
    },
  };
  return secrets;
}

/** Values in memory, for tests and for dev daemons that must not touch the Keychain. */
export function memorySecrets(): ProviderSecrets & { size(): number; reads(): number } {
  const values = new Map<string, string>();
  let reads = 0;
  const key = (id: string, name: string) => `${id}\u0000${name}`;
  return {
    set(id, name, value) {
      const problem = valueProblem(value);
      if (problem) throw new Error(problem);
      values.set(key(id, name), value);
    },
    get(id, name) {
      reads++;
      return values.get(key(id, name)) ?? null;
    },
    remove(id, name) {
      values.delete(key(id, name));
    },
    size: () => values.size,
    reads: () => reads,
  };
}

// Windows and Linux (T55, untested).
export {
  NO_SECRET_TOOL,
  runSecretCommand,
  type SecretRunner,
  secretToolSecrets,
  systemProviderSecrets,
  unavailableSecrets,
  VAULT_SCRIPTS,
  vaultArgv,
  windowsVaultSecrets,
} from "./other-systems";
