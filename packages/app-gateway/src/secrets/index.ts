import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type HostSystem,
  hostSystem,
  pathDelimiter,
  windowsProgram,
} from "@kivobot/engine-kit/platform";

// Where app tokens live (master plan 7.7).
// - macOS: Keychain through `Bun.secrets`.
// - Linux: Secret Service (GNOME Keyring, KWallet) through `secret-tool` from libsecret.
// - Windows: Credential Manager through Windows PowerShell's PasswordVault.
// Values never reach the database, a log, an event, or command-line arguments.

/** A store for secrets, keyed by a name. Values never reach the database, a log, or an event. */
export interface SecretStore {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  /** Removing a name that is not there is not an error. */
  delete(name: string): Promise<void>;
}

/** The Keychain service KivoBot's items use. */
export const KEYCHAIN_SERVICE = "KivoBot";

const SECRET_TIMEOUT_MS = 10_000;

export const NO_SECRET_TOOL =
  "KivoBot keeps app sign-ins in the Secret Service through secret-tool, which is not installed. Install libsecret's secret-tool (the libsecret-tools package on Debian and Ubuntu), then try again.";

/** Runs a system secret command with optional stdin and extra environment. Tests replace this. */
export type SecretCommandRunner = (
  argv: string[],
  options?: { stdin?: string; env?: Record<string, string> },
) => { code: number; stdout: string };

export const runSecretCommand: SecretCommandRunner = (argv, options = {}) => {
  try {
    const result = Bun.spawnSync(argv, {
      stdin: options.stdin === undefined ? "ignore" : new TextEncoder().encode(options.stdin),
      stdout: "pipe",
      stderr: "ignore",
      timeout: SECRET_TIMEOUT_MS,
      env: { ...process.env, ...(options.env ?? {}) },
      windowsHide: true,
    });
    return { code: result.exitCode ?? 1, stdout: result.stdout?.toString() ?? "" };
  } catch {
    return { code: 127, stdout: "" };
  }
};

function stripTrailingNewline(text: string): string {
  return text.endsWith("\r\n") ? text.slice(0, -2) : text.endsWith("\n") ? text.slice(0, -1) : text;
}

function findOnPath(name: string, pathVar: string, system: HostSystem): string | null {
  for (const dir of pathVar.split(pathDelimiter(system))) {
    if (!dir) continue;
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * The macOS Keychain through `Bun.secrets`: one generic password item per name, under
 * `service`. While KivoBot runs under plain `bun`, any script that same `bun` runs can read
 * these items without a prompt (master plan 4.17).
 */
export function keychainSecretStore(service: string = KEYCHAIN_SERVICE): SecretStore {
  return {
    async get(name) {
      return (await Bun.secrets.get({ service, name })) ?? null;
    },
    async set(name, value) {
      await Bun.secrets.set({ service, name, value });
    },
    async delete(name) {
      await Bun.secrets.delete({ service, name });
    },
  };
}

/** Linux: Secret Service via `secret-tool`. Secret values pass only on stdin. */
export function secretToolSecretStore(
  service: string = KEYCHAIN_SERVICE,
  program = "secret-tool",
  run: SecretCommandRunner = runSecretCommand,
): SecretStore {
  const attrs = (name: string) => ["service", service, "account", name];
  const lookup = (name: string): string | null => {
    const result = run([program, "lookup", ...attrs(name)]);
    if (result.code !== 0 || result.stdout.length === 0) return null;
    return stripTrailingNewline(result.stdout);
  };
  const clear = (name: string): void => {
    run([program, "clear", ...attrs(name)]);
    if (lookup(name) !== null) throw new Error("The Secret Service did not delete the value.");
  };
  return {
    async get(name) {
      return lookup(name);
    },
    async set(name, value) {
      if (value.includes("\0")) throw new Error("Secret values cannot hold a null byte.");
      const stored = run([program, "store", `--label=KivoBot ${name}`, ...attrs(name)], {
        stdin: value,
      });
      if (stored.code !== 0 || lookup(name) !== value) {
        try {
          clear(name);
        } catch {
          // Best-effort cleanup before reporting the failure.
        }
        throw new Error("The Secret Service did not save the value.");
      }
    },
    async delete(name) {
      clear(name);
    },
  };
}

const VAULT_PRELUDE =
  "$ErrorActionPreference = 'Stop'; [void][Windows.Security.Credentials.PasswordVault, Windows.Security.Credentials, ContentType = WindowsRuntime]; $v = New-Object Windows.Security.Credentials.PasswordVault;";

const VAULT_SCRIPTS = {
  set: "$p = [Console]::In.ReadToEnd(); $v.Add((New-Object Windows.Security.Credentials.PasswordCredential($env:KIVOBOT_SECRET_SERVICE, $env:KIVOBOT_SECRET_NAME, $p)))",
  get: "try { $c = $v.Retrieve($env:KIVOBOT_SECRET_SERVICE, $env:KIVOBOT_SECRET_NAME) } catch { exit 44 }; $c.RetrievePassword(); [Console]::Out.Write($c.Password)",
  remove:
    "try { $c = $v.Retrieve($env:KIVOBOT_SECRET_SERVICE, $env:KIVOBOT_SECRET_NAME) } catch { exit 0 }; $v.Remove($c)",
} as const;

function vaultArgv(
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

/** Windows: Credential Manager via PowerShell PasswordVault. Secret values pass only on stdin. */
export function windowsVaultSecretStore(
  service: string = KEYCHAIN_SERVICE,
  run: SecretCommandRunner = runSecretCommand,
  hostEnv: Record<string, string | undefined> = process.env,
): SecretStore {
  const envFor = (name: string) => ({
    KIVOBOT_SECRET_SERVICE: service,
    KIVOBOT_SECRET_NAME: name,
  });
  const lookup = (name: string): string | null => {
    const result = run(vaultArgv("get", hostEnv), { env: envFor(name) });
    return result.code === 0 && result.stdout.length > 0 ? result.stdout : null;
  };
  const remove = (name: string): void => {
    if (run(vaultArgv("remove", hostEnv), { env: envFor(name) }).code !== 0) {
      throw new Error("The Credential Manager did not delete the value.");
    }
  };
  return {
    async get(name) {
      return lookup(name);
    },
    async set(name, value) {
      if (value.includes("\0")) throw new Error("Secret values cannot hold a null byte.");
      const stored = run(vaultArgv("set", hostEnv), { stdin: value, env: envFor(name) });
      if (stored.code !== 0 || lookup(name) !== value) {
        try {
          remove(name);
        } catch {
          // Best-effort cleanup before reporting the failure.
        }
        throw new Error("The Credential Manager did not save the value.");
      }
    },
    async delete(name) {
      remove(name);
    },
  };
}

/** Refuses writes with a plain message when no OS secret store is available. */
export function unavailableSecretStore(message: string): SecretStore {
  return {
    async get() {
      return null;
    },
    async set() {
      throw new Error(message);
    },
    async delete() {},
  };
}

/**
 * Picks the OS secret store for app sign-ins:
 * - macOS: Keychain (`Bun.secrets`)
 * - Windows: Credential Manager (`PasswordVault`)
 * - Linux: Secret Service (`secret-tool`), or refusal with install instructions if missing
 */
export function systemSecretStore(
  service: string = KEYCHAIN_SERVICE,
  options: {
    system?: HostSystem;
    path?: string;
    run?: SecretCommandRunner;
    env?: Record<string, string | undefined>;
    findSecretTool?: (pathVar: string) => string | null;
  } = {},
): SecretStore {
  const system = options.system ?? hostSystem();
  if (system === "mac") return keychainSecretStore(service);
  if (system === "windows") return windowsVaultSecretStore(service, options.run, options.env);
  const pathVar = options.path ?? options.env?.PATH ?? process.env.PATH ?? "";
  const program = options.findSecretTool
    ? options.findSecretTool(pathVar)
    : findOnPath("secret-tool", pathVar, system);
  return program === null
    ? unavailableSecretStore(NO_SECRET_TOOL)
    : secretToolSecretStore(service, program, options.run);
}

/** A store in memory, for tests. `values` shows what was written. */
export interface MemorySecretStore extends SecretStore {
  readonly values: Map<string, string>;
}

export function memorySecretStore(): MemorySecretStore {
  const values = new Map<string, string>();
  return {
    values,
    async get(name) {
      return values.get(name) ?? null;
    },
    async set(name, value) {
      values.set(name, value);
    },
    async delete(name) {
      values.delete(name);
    },
  };
}

/** The names the gateway uses for one app's secrets. */
export function secretNames(appId: string): {
  /** A token the user pasted. */
  token: string;
  /** The OAuth tokens, as JSON. */
  oauth: string;
  /** The OAuth client registration, as JSON. It may hold a client secret. */
  client: string;
} {
  return {
    token: `apps/${appId}/token`,
    oauth: `apps/${appId}/oauth-tokens`,
    client: `apps/${appId}/oauth-client`,
  };
}
