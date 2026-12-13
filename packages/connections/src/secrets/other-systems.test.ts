import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  keychainService,
  NO_SECRET_TOOL,
  type SecretRunner,
  secretToolSecrets,
  systemProviderSecrets,
  unavailableSecrets,
  vaultArgv,
  windowsVaultSecrets,
} from "./index";

// The Windows and Linux stores (T55), with fake programs. No secret-tool or PowerShell runs:
// the runner records what it was given and answers from a map.

const SECRET = "sk-test-VALUE with spaces";

/** Where PowerShell is when %SystemRoot% is not set, as on this Mac. */
const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";

function fakeSecretTool() {
  const store = new Map<string, string>();
  const calls: Array<{ argv: string[]; stdin?: string }> = [];
  const key = (argv: string[]) => argv.slice(-4).join("|");
  const run: SecretRunner = (argv, options = {}) => {
    calls.push({ argv, ...(options.stdin === undefined ? {} : { stdin: options.stdin }) });
    const action = argv[1];
    if (action === "store") {
      store.set(key(argv), options.stdin ?? "");
      return { code: 0, stdout: "" };
    }
    if (action === "lookup") {
      const value = store.get(key(argv));
      return value === undefined ? { code: 1, stdout: "" } : { code: 0, stdout: `${value}\n` };
    }
    store.delete(key(argv));
    return { code: 0, stdout: "" };
  };
  return { run, calls, store };
}

function fakeVault() {
  const store = new Map<string, string>();
  const calls: Array<{ argv: string[]; stdin?: string; env?: Record<string, string> }> = [];
  const run: SecretRunner = (argv, options = {}) => {
    calls.push({ argv, ...options });
    const env = options.env ?? {};
    const key = `${env.KIVOBOT_SECRET_SERVICE}|${env.KIVOBOT_SECRET_NAME}`;
    const script = argv.at(-1) ?? "";
    if (script.includes("ReadToEnd")) {
      store.set(key, options.stdin ?? "");
      return { code: 0, stdout: "" };
    }
    if (script.includes("RetrievePassword")) {
      const value = store.get(key);
      return value === undefined ? { code: 44, stdout: "" } : { code: 0, stdout: value };
    }
    store.delete(key);
    return { code: 0, stdout: "" };
  };
  return { run, calls, store };
}

describe("Linux: secret-tool", () => {
  test("stores through stdin, reads back, and deletes", () => {
    const tool = fakeSecretTool();
    const secrets = secretToolSecrets("scope1", "/usr/bin/secret-tool", tool.run);
    secrets.set("conn-1", "API_KEY", SECRET);
    expect(secrets.get("conn-1", "API_KEY")).toBe(SECRET);
    const store = tool.calls.find((c) => c.argv[1] === "store");
    expect(store?.argv).toEqual([
      "/usr/bin/secret-tool",
      "store",
      "--label=KivoBot API_KEY",
      "service",
      keychainService("conn-1", "scope1"),
      "account",
      "API_KEY",
    ]);
    expect(store?.stdin).toBe(SECRET);
    // The value is never an argument.
    for (const call of tool.calls) expect(call.argv.join(" ")).not.toContain(SECRET);
    secrets.remove("conn-1", "API_KEY");
    expect(secrets.get("conn-1", "API_KEY")).toBeNull();
    // A missing value is not an error.
    secrets.remove("conn-1", "API_KEY");
  });

  test("refuses a bad value before running anything", () => {
    const tool = fakeSecretTool();
    const secrets = secretToolSecrets("s", "secret-tool", tool.run);
    expect(() => secrets.set("c", "N", "two\nlines")).toThrow("one line");
    expect(tool.calls).toEqual([]);
  });

  test("a value that does not read back is removed and reported", () => {
    const calls: string[] = [];
    const run: SecretRunner = (argv) => {
      calls.push(argv[1] ?? "");
      return { code: 0, stdout: argv[1] === "lookup" ? "something else\n" : "" };
    };
    const secrets = secretToolSecrets("s", "secret-tool", run);
    expect(() => secrets.set("c", "N", SECRET)).toThrow(
      "The Secret Service did not save the value.",
    );
    expect(calls).toContain("clear");
  });
});

describe("Windows: the Credential Manager", () => {
  test("names go in environment variables and the value on stdin", () => {
    const vault = fakeVault();
    const secrets = windowsVaultSecrets("scope2", vault.run);
    secrets.set("conn-2", "TOKEN", SECRET);
    expect(secrets.get("conn-2", "TOKEN")).toBe(SECRET);
    const set = vault.calls[0];
    expect(set?.argv.slice(0, 4)).toEqual([
      POWERSHELL,
      "-NoProfile",
      "-NonInteractive",
      "-Command",
    ]);
    expect(set?.stdin).toBe(SECRET);
    expect(set?.env).toEqual({
      KIVOBOT_SECRET_SERVICE: keychainService("conn-2", "scope2"),
      KIVOBOT_SECRET_NAME: "TOKEN",
    });
    for (const call of vault.calls) {
      expect(call.argv.join(" ")).not.toContain(SECRET);
      expect(call.argv.join(" ")).not.toContain("TOKEN");
    }
    secrets.remove("conn-2", "TOKEN");
    expect(secrets.get("conn-2", "TOKEN")).toBeNull();
  });

  test("the script reads only its environment and stdin", () => {
    for (const action of ["set", "get", "remove"] as const) {
      const script = vaultArgv(action).at(-1) ?? "";
      expect(script).toContain("$env:KIVOBOT_SECRET_SERVICE");
      expect(script).toContain("PasswordVault");
    }
  });

  test("a failed delete is reported", () => {
    const run: SecretRunner = () => ({ code: 1, stdout: "" });
    expect(() => windowsVaultSecrets("s", run).remove("c", "N")).toThrow("Credential Manager");
  });
});

describe("choosing the store", () => {
  test("Linux without secret-tool refuses every value with what to install", () => {
    const secrets = systemProviderSecrets("s", { system: "linux", path: "/nonexistent" });
    expect(() => secrets.set("c", "N", SECRET)).toThrow(NO_SECRET_TOOL);
    expect(secrets.get("c", "N")).toBeNull();
    secrets.remove("c", "N");
  });

  test("Linux with secret-tool on PATH uses it", () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobot-secret-tool-"));
    try {
      const program = join(dir, "secret-tool");
      writeFileSync(program, "#!/bin/sh\nexit 1\n");
      chmodSync(program, 0o755);
      const tool = fakeSecretTool();
      const secrets = systemProviderSecrets("s", { system: "linux", path: dir, run: tool.run });
      secrets.set("c", "N", SECRET);
      expect(tool.calls[0]?.argv[0]).toBe(program);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("Windows uses the Credential Manager", () => {
    const vault = fakeVault();
    const secrets = systemProviderSecrets("s", { system: "windows", run: vault.run });
    secrets.set("c", "N", SECRET);
    expect(vault.calls[0]?.argv[0]).toBe(POWERSHELL);
  });

  test("PowerShell is named by its full path under %SystemRoot%", () => {
    expect(vaultArgv("get", { SystemRoot: "D:\\WinNT" })[0]).toBe(
      "D:\\WinNT\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    );
    // No variable, or one that is not a full path: C:\Windows.
    expect(vaultArgv("get", {})[0]).toBe(POWERSHELL);
    expect(vaultArgv("get", { SystemRoot: "Windows" })[0]).toBe(POWERSHELL);
  });

  test("an unavailable store never reads or saves", () => {
    const secrets = unavailableSecrets("No store.");
    expect(() => secrets.set("c", "N", "v")).toThrow("No store.");
    expect(secrets.get("c", "N")).toBeNull();
  });
});
