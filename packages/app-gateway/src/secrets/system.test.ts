import { describe, expect, test } from "bun:test";
import {
  NO_SECRET_TOOL,
  type SecretCommandRunner,
  secretToolSecretStore,
  systemSecretStore,
  windowsVaultSecretStore,
} from "./index";

function fakeLinuxRunner(): {
  run: SecretCommandRunner;
  calls: Array<{ argv: string[]; stdin?: string }>;
} {
  const entries = new Map<string, string>();
  const calls: Array<{ argv: string[]; stdin?: string }> = [];
  const keyOf = (argv: string[]) => {
    const s = argv.indexOf("service");
    const a = argv.indexOf("account");
    return `${argv[s + 1]}::${argv[a + 1]}`;
  };
  const run: SecretCommandRunner = (argv, options) => {
    calls.push({ argv, ...(options?.stdin !== undefined ? { stdin: options.stdin } : {}) });
    const cmd = argv[1];
    const key = keyOf(argv);
    if (cmd === "store") {
      entries.set(key, options?.stdin ?? "");
      return { code: 0, stdout: "" };
    }
    if (cmd === "lookup") {
      const value = entries.get(key);
      return value === undefined ? { code: 1, stdout: "" } : { code: 0, stdout: `${value}\n` };
    }
    if (cmd === "clear") {
      entries.delete(key);
      return { code: 0, stdout: "" };
    }
    return { code: 1, stdout: "" };
  };
  return { run, calls };
}

function fakeWindowsRunner(): {
  run: SecretCommandRunner;
  calls: Array<{ argv: string[]; stdin?: string; env?: Record<string, string> }>;
} {
  const entries = new Map<string, string>();
  const calls: Array<{ argv: string[]; stdin?: string; env?: Record<string, string> }> = [];
  const run: SecretCommandRunner = (argv, options) => {
    calls.push({
      argv,
      ...(options?.stdin !== undefined ? { stdin: options.stdin } : {}),
      ...(options?.env !== undefined ? { env: options.env } : {}),
    });
    const script = argv[argv.length - 1] ?? "";
    const key = `${options?.env?.KIVOBOT_SECRET_SERVICE ?? ""}::${options?.env?.KIVOBOT_SECRET_NAME ?? ""}`;
    if (script.includes("$v.Add(")) {
      entries.set(key, options?.stdin ?? "");
      return { code: 0, stdout: "" };
    }
    if (script.includes("[Console]::Out.Write")) {
      const value = entries.get(key);
      return value === undefined ? { code: 44, stdout: "" } : { code: 0, stdout: value };
    }
    if (script.includes("$v.Remove(")) {
      entries.delete(key);
      return { code: 0, stdout: "" };
    }
    return { code: 1, stdout: "" };
  };
  return { run, calls };
}

describe("cross-platform app secret store", () => {
  test("Linux secret-tool stores, reads, and clears via stdin without leaking value on argv", async () => {
    const fake = fakeLinuxRunner();
    const store = secretToolSecretStore("KivoBot", "/usr/bin/secret-tool", fake.run);

    await store.set("apps/linear/token", "lin_api_secret_123");
    expect(await store.get("apps/linear/token")).toBe("lin_api_secret_123");

    const storeCall = fake.calls.find((c) => c.argv[1] === "store");
    expect(storeCall?.stdin).toBe("lin_api_secret_123");
    expect(storeCall?.argv.join(" ")).not.toContain("lin_api_secret_123");

    await store.delete("apps/linear/token");
    expect(await store.get("apps/linear/token")).toBeNull();
  });

  test("Linux refuses cleanly when secret-tool is not installed", async () => {
    const store = systemSecretStore("KivoBot", {
      system: "linux",
      findSecretTool: () => null,
    });
    expect(await store.get("apps/github/token")).toBeNull();
    await expect(store.set("apps/github/token", "secret")).rejects.toThrow(NO_SECRET_TOOL);
  });

  test("Windows PasswordVault passes secret via stdin and service/name via env", async () => {
    const fake = fakeWindowsRunner();
    const store = windowsVaultSecretStore("KivoBot", fake.run, { SystemRoot: "C:\\Windows" });

    await store.set("apps/slack/oauth-tokens", '{"access_token":"xoxb-123"}');
    expect(await store.get("apps/slack/oauth-tokens")).toBe('{"access_token":"xoxb-123"}');

    const setCall = fake.calls[0];
    expect(setCall?.argv[0]).toContain("powershell.exe");
    expect(setCall?.stdin).toBe('{"access_token":"xoxb-123"}');
    expect(setCall?.argv.join(" ")).not.toContain("xoxb-123");
    expect(setCall?.env).toEqual({
      KIVOBOT_SECRET_SERVICE: "KivoBot",
      KIVOBOT_SECRET_NAME: "apps/slack/oauth-tokens",
    });

    await store.delete("apps/slack/oauth-tokens");
    expect(await store.get("apps/slack/oauth-tokens")).toBeNull();
  });

  test("systemSecretStore selects Linux or Windows runner by host system", async () => {
    const linuxFake = fakeLinuxRunner();
    const linux = systemSecretStore("KivoBot", {
      system: "linux",
      findSecretTool: () => "/usr/bin/secret-tool",
      run: linuxFake.run,
    });
    await linux.set("apps/test/token", "linux-val");
    expect(await linux.get("apps/test/token")).toBe("linux-val");

    const winFake = fakeWindowsRunner();
    const win = systemSecretStore("KivoBot", {
      system: "windows",
      run: winFake.run,
      env: { SystemRoot: "C:\\Windows" },
    });
    await win.set("apps/test/token", "win-val");
    expect(await win.get("apps/test/token")).toBe("win-val");
  });
});
