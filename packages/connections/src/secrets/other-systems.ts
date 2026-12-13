// Provider values off a Mac (M3, T55). Both are untested: they are written from the tools'
// documentation and have never run.
//
// - Linux: the Secret Service (GNOME Keyring, KWallet) through `secret-tool` from libsecret,
//   when it is on PATH. The value goes in on stdin, never as an argument.
// - Windows: the Credential Manager through Windows PowerShell and the PasswordVault class.
//   The value goes in on stdin; the service and the name go in two environment variables,
//   so nothing the user typed is ever part of the script.
// - Without either, every value is refused with a message that says what to install.
//
// Service names are the same as on the Mac (`keychainService`), and every value is checked
// with `valueProblem` first.

import { type HostSystem, hostSystem, windowsProgram } from "@kivobot/engine-kit/platform";
import { findBinary } from "../path";
import {
  keychainSecrets,
  keychainService,
  type ProviderSecrets,
  SECURITY_TIMEOUT_MS,
  valueProblem,
} from "./index";

/** Runs a program with optional stdin and extra environment. For tests to replace. */
export type SecretRunner = (
  argv: string[],
  options?: { stdin?: string; env?: Record<string, string> },
) => { code: number; stdout: string };

export const runSecretCommand: SecretRunner = (argv, options = {}) => {
  try {
    const result = Bun.spawnSync(argv, {
      stdin: options.stdin === undefined ? "ignore" : new TextEncoder().encode(options.stdin),
      stdout: "pipe",
      stderr: "ignore",
      timeout: SECURITY_TIMEOUT_MS,
      env: { ...process.env, ...(options.env ?? {}) },
      windowsHide: true,
    });
    return { code: result.exitCode ?? 1, stdout: result.stdout?.toString() ?? "" };
  } catch {
    // The program is not there.
    return { code: 127, stdout: "" };
  }
};

function stripNewline(text: string): string {
  return text.endsWith("\r\n") ? text.slice(0, -2) : text.endsWith("\n") ? text.slice(0, -1) : text;
}

/**
 * Saves a value, reads it back, and removes it when it does not read back, the same way the
 * Mac's Keychain store does.
 */
function checkedStore(
  name: string,
  store: (stdin: string) => number,
  read: () => string | null,
  remove: () => void,
): (value: string) => void {
  return (value) => {
    const problem = valueProblem(value);
    if (problem) throw new Error(problem);
    const code = store(value);
    if (code !== 0 || read() !== value) {
      try {
        remove();
      } catch {
        // Nothing more to do: the caller reports the failure.
      }
      throw new Error(`The ${name} did not save the value.`);
    }
  };
}

/** Linux: `secret-tool store|lookup|clear service <service> account <name>`. */
export function secretToolSecrets(
  scope: string,
  program: string,
  run: SecretRunner = runSecretCommand,
): ProviderSecrets {
  const attrs = (id: string, name: string) => [
    "service",
    keychainService(id, scope),
    "account",
    name,
  ];
  const get = (id: string, name: string): string | null => {
    const result = run([program, "lookup", ...attrs(id, name)]);
    if (result.code !== 0 || result.stdout.length === 0) return null;
    return stripNewline(result.stdout);
  };
  const remove = (id: string, name: string): void => {
    // `clear` says nothing about a missing item, so a value still there afterwards is the
    // failure.
    run([program, "clear", ...attrs(id, name)]);
    if (get(id, name) !== null) throw new Error("The Secret Service did not delete the value.");
  };
  return {
    set(id, name, value) {
      checkedStore(
        "Secret Service",
        (stdin) =>
          run([program, "store", `--label=KivoBot ${name}`, ...attrs(id, name)], { stdin }).code,
        () => get(id, name),
        () => remove(id, name),
      )(value);
    },
    get,
    remove,
  };
}

/** The PowerShell lines for one Credential Manager action. They read only $env and stdin. */
export const VAULT_SCRIPTS = {
  set: "$p = [Console]::In.ReadToEnd(); $v.Add((New-Object Windows.Security.Credentials.PasswordCredential($env:KIVOBOT_SECRET_SERVICE, $env:KIVOBOT_SECRET_NAME, $p)))",
  get: "try { $c = $v.Retrieve($env:KIVOBOT_SECRET_SERVICE, $env:KIVOBOT_SECRET_NAME) } catch { exit 44 }; $c.RetrievePassword(); [Console]::Out.Write($c.Password)",
  remove:
    "try { $c = $v.Retrieve($env:KIVOBOT_SECRET_SERVICE, $env:KIVOBOT_SECRET_NAME) } catch { exit 0 }; $v.Remove($c)",
} as const;

const VAULT_PRELUDE =
  "$ErrorActionPreference = 'Stop'; [void][Windows.Security.Credentials.PasswordVault, Windows.Security.Credentials, ContentType = WindowsRuntime]; $v = New-Object Windows.Security.Credentials.PasswordVault;";

/** The whole command for one action. PowerShell is named by its full path, not by PATH. */
export function vaultArgv(
  action: keyof typeof VAULT_SCRIPTS,
  env: Record<string, string | undefined> = process.env,
): string[] {
  return [
    windowsProgram("powershell.exe", env),
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `${VAULT_PRELUDE} ${VAULT_SCRIPTS[action]}`,
  ];
}

/** Windows: the Credential Manager, one entry per value. */
export function windowsVaultSecrets(
  scope: string,
  run: SecretRunner = runSecretCommand,
): ProviderSecrets {
  const env = (id: string, name: string) => ({
    KIVOBOT_SECRET_SERVICE: keychainService(id, scope),
    KIVOBOT_SECRET_NAME: name,
  });
  const get = (id: string, name: string): string | null => {
    const result = run(vaultArgv("get"), { env: env(id, name) });
    return result.code === 0 && result.stdout.length > 0 ? result.stdout : null;
  };
  const remove = (id: string, name: string): void => {
    if (run(vaultArgv("remove"), { env: env(id, name) }).code !== 0) {
      throw new Error("The Credential Manager did not delete the value.");
    }
  };
  return {
    set(id, name, value) {
      checkedStore(
        "Credential Manager",
        (stdin) => run(vaultArgv("set"), { stdin, env: env(id, name) }).code,
        () => get(id, name),
        () => remove(id, name),
      )(value);
    },
    get,
    remove,
  };
}

/** No store on this system: every value is refused with `message`. Nothing is read. */
export function unavailableSecrets(message: string): ProviderSecrets {
  return {
    set() {
      throw new Error(message);
    },
    get: () => null,
    remove() {},
  };
}

export const NO_SECRET_TOOL =
  "KivoBot keeps these values in the Secret Service through secret-tool, which is not installed. Install libsecret's secret-tool (the libsecret-tools package on Debian and Ubuntu), then try again.";

/**
 * The provider value store of this system: the Keychain on macOS, the Credential Manager on
 * Windows, the Secret Service on Linux when secret-tool is on `path`, else refusal.
 */
export function systemProviderSecrets(
  scope: string,
  options: { system?: HostSystem; path?: string; run?: SecretRunner } = {},
): ProviderSecrets {
  const system = options.system ?? hostSystem();
  if (system === "mac") return keychainSecrets(scope);
  if (system === "windows") return windowsVaultSecrets(scope, options.run);
  const program = findBinary("secret-tool", options.path ?? process.env.PATH ?? "", system);
  return program === null
    ? unavailableSecrets(NO_SECRET_TOOL)
    : secretToolSecrets(scope, program, options.run);
}
