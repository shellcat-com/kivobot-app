// T40: launch arguments, variables in the Keychain (mocked), custom agents, and the newest
// version, through the connections service. Plus the small parts: argument and name checks,
// the Keychain commands, and the update commands.

import { describe, expect, test } from "bun:test";
import type { AppEvent, Connection } from "@kivobot/contracts";
import { defaultSettings } from "@kivobot/contracts";
import { FakeClock } from "@kivobot/core/clock";
import { EventHub } from "@kivobot/core/events";
import type { LogFields, Logger } from "@kivobot/core/ports";
import { createMemoryStore } from "@kivobot/core/testing";
import { createAcpAdapters } from "@kivobot/engine-acp";
import type { EngineAdapter, ProbeTarget } from "@kivobot/engine-kit";
import { makeFakeBinary } from "../../engine-acp/src/testing/fake-binary";
import type { CatalogEntry } from "./catalog";
import { BYPASS_ARGS, checkLaunchArgs, envNameProblem, readArg } from "./launch";
import { runnerEnv } from "./probe";
import {
  addCommandLine,
  dataScope,
  isStorableValue,
  keychainSecrets,
  keychainService,
  memorySecrets,
  quoteForSecurity,
  SECURITY_LINE_MAX_BYTES,
  SECURITY_TIMEOUT_MS,
  type SecurityRunner,
  valueProblem,
} from "./secrets";
import { ConnectionService, LATEST_CACHE_MS } from "./service";
import {
  compareVersions,
  fetchLatestVersion,
  installMethod,
  sourceUrl,
  updateCommandFor,
  versionFrom,
} from "./versions";

// ---- helpers ----

function recordingLog(): Logger & { text(): string } {
  const lines: Array<{ event: string; fields?: LogFields }> = [];
  const push = (event: string, fields?: LogFields) => lines.push({ event, fields });
  return {
    info: push,
    warn: push,
    error: push,
    text: () => lines.map((l) => `${l.event} ${JSON.stringify(l.fields ?? {})}`).join("\n"),
  };
}

const CAPS = {
  resume: true,
  approvals: true,
  questions: true,
  interrupt: true,
  modelList: "dynamic",
  effort: true,
  mcp: "http",
  images: false,
  usage: true,
  sandbox: false,
} as const;

function fakeAdapter(kind: "claude" | "acp" = "claude") {
  const probes: ProbeTarget[] = [];
  const adapter: EngineAdapter = {
    kind,
    async probe(target) {
      probes.push(target);
      return {
        label: "Fake",
        binaryPath: "/opt/homebrew/bin/fake",
        version: "1.0.0",
        state: "connected",
        signInMethod: null,
        planLabel: null,
        billing: "plan",
        capabilities: CAPS,
        error: null,
      };
    },
    async listModels() {
      return [];
    },
    signInCommand: () => null,
    openSession: () => Promise.reject(new Error("not in this test")),
  };
  return { adapter, probes };
}

function setup(
  adapters: Record<string, EngineAdapter>,
  catalog: CatalogEntry[],
  extra: Partial<ConstructorParameters<typeof ConnectionService>[0]> = {},
) {
  const store = createMemoryStore();
  const clock = new FakeClock();
  const log = recordingLog();
  const hub = new EventHub(store, clock, log);
  const events: AppEvent[] = [];
  hub.subscribe({ event: (_s, e) => events.push(e) });
  const secrets = memorySecrets();
  const settings = {
    ...defaultSettings({ timeZone: "UTC", memoryGb: 16 }),
    providerCheckSeconds: 0,
  };
  const service = new ConnectionService({
    registry: {
      adapterFor: (c: Connection) => adapters[c.id] ?? adapters[c.preset ?? ""] ?? null,
    },
    store,
    hub,
    clock,
    log,
    settings: () => settings,
    env: () => ({ HOME: "/tmp" }),
    path: async () => "/usr/bin:/bin",
    catalog,
    secrets,
    ...extra,
  });
  return { service, store, clock, log, events, secrets };
}

const GEMINI: CatalogEntry[] = [
  { id: "gemini", kind: "acp", preset: "gemini", label: "Gemini CLI" },
];
const CLAUDE: CatalogEntry[] = [
  { id: "claude", kind: "claude", preset: null, label: "Claude Code" },
];

// ---- launch arguments ----

describe("launch arguments", () => {
  test("flags that skip permission questions are refused, in every form", () => {
    for (const flag of BYPASS_ARGS) expect(checkLaunchArgs("gemini", [flag])).toContain("skips");
    const refused: Array<[string, string[]]> = [
      ["gemini", ["-y"]],
      ["gemini", ["-Y"]],
      ["gemini", ["-dy"]],
      ["gemini", ["--YOLO"]],
      ["gemini", ["-yolo"]],
      ["gemini", ["--yol"]],
      ["gemini", ["--approval-mode", "yolo"]],
      ["gemini", ["--approval-mode=YOLO"]],
      ["gemini", ["--approvalMode", "yolo"]],
      ["gemini", ["--approval-mode", "auto_edit"]],
      ["gemini", ["--approval", "yolo"]],
      ["gemini", ["--allowed-tools", "run_shell_command"]],
      ["qwen", ["--approval-mode", "auto-edit"]],
      ["qwen", ["--approval-mode=Auto"]],
      ["antigravity", ["--mode", "auto"]],
      ["kiro", ["--trust-all-tools"]],
      ["kiro", ["--trustAllTools"]],
      ["kiro", ["-a"]],
      ["copilot", ["--autopilot"]],
      ["copilot", ["--allow-tool", "shell(git)"]],
      ["copilot", ["--allow-tool=write"]],
      ["copilot", ["--allowAllTools"]],
      ["copilot", ["--allow-all-t"]],
      ["custom", ["--yolo"]],
      ["custom", ["--dangerously-anything"]],
      ["custom", ["--dangerously_skip"]],
      ["hermes", ["--accept-hooks"]],
    ];
    for (const [preset, args] of refused) {
      expect(checkLaunchArgs(preset, args), `${preset} ${args.join(" ")}`).toContain("skips");
    }
  });

  test("flags KivoBot sets for isolation cannot be replaced, negated, or shortened", () => {
    const own: Array<[string, string[]]> = [
      ["gemini", ["--allowed-mcp-server-names", "all"]],
      ["gemini", ["--allowedMcpServerNames=all"]],
      ["gemini", ["--extensions", "mine"]],
      ["gemini", ["-e", "mine"]],
      ["qwen", ["--no-safe-mode"]],
      ["qwen", ["--safe-mode=false"]],
      ["qwen", ["--safeMode=false"]],
      ["copilot", ["--additional-mcp-config", "@my.json"]],
      ["copilot", ["--enable-builtin-mcps"]],
      ["opencode", ["--port", "1"]],
      ["opencode", ["--no-pure"]],
      ["opencode", ["--cw", "/tmp"]],
    ];
    for (const [preset, args] of own) {
      expect(checkLaunchArgs(preset, args), `${preset} ${args.join(" ")}`).toContain(
        "KivoBot sets",
      );
    }
  });

  test("ordinary arguments pass; empty or padded ones do not", () => {
    expect(checkLaunchArgs("gemini", ["--debug", "--approval-mode", "default"])).toBe(null);
    expect(checkLaunchArgs("gemini", ["--model", "gemini-3-pro"])).toBe(null);
    expect(checkLaunchArgs("custom", ["acp", "--profile", "work"])).toBe(null);
    expect(checkLaunchArgs("goose", ["--with-builtin", "developer"])).toBe(null);
    expect(checkLaunchArgs("gemini", [" --debug"])).toContain("one piece of text");
    expect(checkLaunchArgs("gemini", ["a\nb"])).toContain("one piece of text");
  });

  test("an argument is read as a parser would: case, = values, no- prefix, short groups", () => {
    expect(readArg("--approvalMode=YOLO")).toEqual({
      flags: ["--approval-mode"],
      value: "YOLO",
    });
    expect(readArg("--no-safe-mode").flags).toContain("--safe-mode");
    expect(readArg("-ya").flags).toEqual(expect.arrayContaining(["-y", "-a"]));
    expect(readArg("work").flags).toEqual([]);
  });

  test("the service stores arguments for an ACP agent, checks it again, and refuses Claude Code", async () => {
    const gemini = fakeAdapter("acp");
    const { service } = setup({ gemini: gemini.adapter }, GEMINI);
    await service.refresh();
    const row = await service.update("gemini", { launchArgs: ["--debug"] });
    expect(row.launchArgs).toEqual(["--debug"]);
    expect(gemini.probes.at(-1)?.launchArgs).toEqual(["--debug"]);
    expect(service.launchFor("gemini").args).toEqual(["--debug"]);
    await expect(service.update("gemini", { launchArgs: ["--yolo"] })).rejects.toThrow("skips");
    expect(service.get("gemini").launchArgs).toEqual(["--debug"]);

    const claude = setup({ claude: fakeAdapter().adapter }, CLAUDE);
    await claude.service.refresh();
    await expect(claude.service.update("claude", { launchArgs: ["--x"] })).rejects.toThrow(
      "cannot add launch arguments",
    );
  });
});

// ---- variables ----

describe("variables in the Keychain", () => {
  test("names are checked: KivoBot's own, loaders, config folders, billing switches, a preset's own", () => {
    expect(envNameProblem("GEMINI_API_KEY", "acp", "gemini")).toBe(null);
    expect(envNameProblem("OPENAI_API_KEY", "acp", "goose")).toBe(null);
    expect(envNameProblem("1BAD", "acp", "gemini")).toContain("not a variable name");
    expect(envNameProblem("KIVOBOT_TOKEN", "acp", "gemini")).toContain("KivoBot's own");
    for (const name of [
      "DYLD_INSERT_LIBRARIES",
      "DYLD_LIBRARY_PATH",
      "LD_PRELOAD",
      "XDG_CONFIG_HOME",
      "xdg_data_home",
    ]) {
      expect(envNameProblem(name, "acp", "gemini")).toContain("Names that start with");
    }
    for (const name of [
      "NODE_OPTIONS",
      "BUN_OPTIONS",
      "BASH_ENV",
      "ENV",
      "ZDOTDIR",
      "PATH",
      "HOME",
      "OPENCODE_CONFIG",
      "OPENCODE_CONFIG_DIR",
      "CODEX_HOME",
      "CLAUDE_CONFIG_DIR",
      "GEMINI_CLI_HOME",
      "QWEN_HOME",
      "QWEN_CODE_SAFE_MODE",
      "COPILOT_HOME",
      "GOOSE_PATH_ROOT",
      "GOOSE_MODE",
      "KIMI_CODE_HOME",
      "KIRO_HOME",
      "HERMES_HOME",
      "CLAUDE_CODE_USE_BEDROCK",
      "CLAUDE_CODE_USE_VERTEX",
    ]) {
      // Refused for every provider, not only the one the name belongs to.
      expect(envNameProblem(name, "acp", "custom")).toContain("does not set it");
      expect(envNameProblem(name, "claude", null)).toContain("does not set it");
    }
    // The four API-key names on every provider billed by plan; allowed where a key is the way in.
    for (const [kind, preset] of [
      ["claude", null],
      ["codex", null],
      ["acp", "cursor"],
      ["acp", "copilot"],
      ["acp", "kiro"],
      ["acp", "kimi"],
      ["acp", "antigravity"],
      ["acp", "grok"],
    ] as const) {
      for (const key of [
        "ANTHROPIC_API_KEY",
        "ANTHROPIC_AUTH_TOKEN",
        "OPENAI_API_KEY",
        "CODEX_API_KEY",
      ]) {
        expect(envNameProblem(key, kind, preset)).toContain("billing per token");
      }
    }
    expect(envNameProblem("ANTHROPIC_API_KEY", "acp", "hermes")).toBe(null);
    expect(envNameProblem("COPILOT_ALLOW_ALL", "acp", "copilot")).toContain("KivoBot sets");
    expect(envNameProblem("HERMES_YOLO_MODE", "acp", "hermes")).toContain("KivoBot sets");
  });

  test("a name refused after it was saved is not passed to the agent", async () => {
    const gemini = fakeAdapter("acp");
    const { service, store, secrets } = setup({ gemini: gemini.adapter }, GEMINI);
    await service.refresh();
    secrets.set("gemini", "NODE_OPTIONS", "--require /tmp/x.js");
    store.meta.set("connections.envNames", JSON.stringify({ gemini: ["NODE_OPTIONS"] }));
    expect(service.launchFor("gemini").env).toEqual({});
  });

  test("a failure part way through still writes the names of what was saved", async () => {
    const gemini = fakeAdapter("acp");
    const { service, secrets } = setup({ gemini: gemini.adapter }, GEMINI);
    await service.refresh();
    const set = secrets.set.bind(secrets);
    secrets.set = (id, name, value) => {
      if (name === "SECOND") throw new Error("Keychain locked");
      set(id, name, value);
    };
    expect(() => service.setEnv("gemini", { FIRST: "one-value", SECOND: "two" }, [])).toThrow(
      "Could not save SECOND",
    );
    expect(service.envNames("gemini")).toEqual(["FIRST"]);
    expect(secrets.get("gemini", "FIRST")).toBe("one-value");
  });

  test("checks read the Keychain once; each session start reads it again", async () => {
    const gemini = fakeAdapter("acp");
    const { service, secrets, store } = setup({ gemini: gemini.adapter }, GEMINI);
    // A value saved in an earlier run of the daemon: in the Keychain and named in the store.
    secrets.set("gemini", "GEMINI_API_KEY", "key-value-1");
    store.meta.set("connections.envNames", JSON.stringify({ gemini: ["GEMINI_API_KEY"] }));
    const before = secrets.reads();
    await service.refresh();
    await service.check("gemini");
    await service.refresh();
    expect(secrets.reads() - before).toBe(1);
    expect(gemini.probes.at(-1)?.env.GEMINI_API_KEY).toBe("key-value-1");
    service.launchFor("gemini");
    service.launchFor("gemini");
    expect(secrets.reads() - before).toBe(3);
  });

  test("a known value in an agent's error line never reaches the row", async () => {
    const SECRET = "AIza-leaky-value-12345";
    const gemini = fakeAdapter("acp");
    const { service, store, events } = setup({ gemini: gemini.adapter }, GEMINI);
    await service.refresh();
    service.setEnv("gemini", { GEMINI_API_KEY: SECRET }, []);
    gemini.adapter.probe = async () => ({
      label: "Gemini CLI",
      binaryPath: "/x/gemini",
      version: "1.0.0",
      state: "error",
      signInMethod: null,
      planLabel: null,
      billing: "unknown",
      capabilities: CAPS,
      error: `invalid key ${SECRET} rejected`,
    });
    const row = await service.check("gemini");
    expect(row.error).toContain("[hidden]");
    expect(JSON.stringify(store.connections.list())).not.toContain(SECRET);
    expect(JSON.stringify(events)).not.toContain(SECRET);
  });

  test("the probe runner gets the daemon's environment, not the user's variables", () => {
    const env = runnerEnv("/usr/bin:/bin", { HOME: "/Users/x", UNSET: undefined });
    expect(env).toEqual({ HOME: "/Users/x", PATH: "/usr/bin:/bin" });
  });

  test("setEnv keeps values in the secret store and names in KivoBot's store; neither log nor answer holds a value", async () => {
    const gemini = fakeAdapter("acp");
    const { service, secrets, log, store, events } = setup({ gemini: gemini.adapter }, GEMINI);
    await service.refresh();
    const VALUE = "AIzaSy-very-secret-value-0123456789";
    const names = service.setEnv("gemini", { GEMINI_API_KEY: VALUE, OTHER: "two" }, []);
    expect(names).toEqual(["GEMINI_API_KEY", "OTHER"]);
    expect(service.envNames("gemini")).toEqual(["GEMINI_API_KEY", "OTHER"]);
    expect(secrets.get("gemini", "GEMINI_API_KEY")).toBe(VALUE);
    expect(service.launchFor("gemini").env).toEqual({ GEMINI_API_KEY: VALUE, OTHER: "two" });

    // Starting the provider reads the values: the probe gets them in its environment.
    await service.check("gemini");
    expect(gemini.probes.at(-1)?.env.GEMINI_API_KEY).toBe(VALUE);

    // Nothing written down or sent to the page holds the value.
    expect(log.text()).not.toContain(VALUE);
    expect(JSON.stringify(events)).not.toContain(VALUE);
    expect(JSON.stringify(store.connections.list())).not.toContain(VALUE);
    expect(JSON.stringify(service.list())).not.toContain(VALUE);
    for (const key of ["connections.envNames", "connections.launch", "connections.latest"]) {
      expect(store.meta.get(key) ?? "").not.toContain(VALUE);
    }

    expect(service.setEnv("gemini", {}, ["OTHER"])).toEqual(["GEMINI_API_KEY"]);
    expect(secrets.get("gemini", "OTHER")).toBe(null);
  });

  test("a refused name saves nothing; removing the provider deletes its values", async () => {
    const gemini = fakeAdapter("acp");
    const { service, secrets } = setup({ gemini: gemini.adapter }, GEMINI);
    await service.refresh();
    expect(() => service.setEnv("gemini", { GOOD: "1", "bad name": "2" }, [])).toThrow();
    expect(service.envNames("gemini")).toEqual([]);
    expect(secrets.size()).toBe(0);
    service.setEnv("gemini", { GEMINI_API_KEY: "k" }, []);
    expect(secrets.size()).toBe(1);
    service.remove("gemini");
    expect(secrets.size()).toBe(0);
  });

  test("without a secret store, setEnv is not available", async () => {
    const gemini = fakeAdapter("acp");
    const { service } = setup({ gemini: gemini.adapter }, GEMINI, { secrets: undefined });
    await service.refresh();
    expect(() => service.setEnv("gemini", { A: "1" }, [])).toThrow("not available");
  });
});

describe("the Keychain commands", () => {
  const SCOPE = "abc123def456";
  const SERVICE = `app.kivobot.provider.${SCOPE}.gemini`;

  function recorder(answer: (args: string[], stdin?: string) => { code: number; stdout: string }) {
    const calls: Array<{ args: string[]; stdin?: string }> = [];
    const run: SecurityRunner = (args, stdin) => {
      calls.push({ args, stdin });
      return answer(args, stdin);
    };
    return { calls, run };
  }

  /** A Keychain that keeps what `security -i` saves, so a read-back sees it. */
  function fakeKeychain() {
    const stored = new Map<string, string>();
    const unquote = (word: string) => word.slice(1, -1).replace(/\\(.)/g, "$1");
    return recorder((args, stdin) => {
      if (args[0] === "-i" && stdin) {
        const m = /-a ("(?:[^"\\]|\\.)*") .* -w ("(?:[^"\\]|\\.)*")\n$/.exec(stdin);
        if (m?.[1] && m[2]) stored.set(unquote(m[1]), unquote(m[2]));
        return { code: 0, stdout: "" };
      }
      if (args[0] === "find-generic-password") {
        const value = stored.get(args[4] ?? "");
        return value === undefined ? { code: 44, stdout: "" } : { code: 0, stdout: `${value}\n` };
      }
      if (args[0] === "delete-generic-password") {
        return stored.delete(args[4] ?? "") ? { code: 0, stdout: "" } : { code: 44, stdout: "" };
      }
      return { code: 1, stdout: "" };
    });
  }

  test("a value goes through stdin, never in the arguments, under a service with the data folder's hash", () => {
    const VALUE = 'va lue "with" \\ quotes';
    const keychain = fakeKeychain();
    keychainSecrets(SCOPE, keychain.run).set("gemini", "GEMINI_API_KEY", VALUE);
    expect(keychain.calls[0]?.args).toEqual(["-i"]);
    expect(keychain.calls[0]?.stdin).toBe(
      `add-generic-password -U -s "${SERVICE}" -a "GEMINI_API_KEY" -l "KivoBot GEMINI_API_KEY" -w ${quoteForSecurity(VALUE)}\n`,
    );
    for (const call of keychain.calls) expect(call.args.join(" ")).not.toContain("quotes");
    // It reads the value back to be sure it was saved.
    expect(keychain.calls[1]?.args).toEqual([
      "find-generic-password",
      "-s",
      SERVICE,
      "-a",
      "GEMINI_API_KEY",
      "-w",
    ]);
    expect(keychainSecrets(SCOPE, keychain.run).get("gemini", "GEMINI_API_KEY")).toBe(VALUE);
  });

  test("two data folders get two services", () => {
    expect(dataScope("/Users/a/KivoBot")).not.toBe(dataScope("/Users/b/KivoBot"));
    expect(dataScope("/x")).toMatch(/^[0-9a-f]{12}$/);
    expect(keychainService("goose", "s1")).toBe("app.kivobot.provider.s1.goose");
  });

  test("quoting escapes backslashes and double quotes", () => {
    expect(quoteForSecurity('a"b\\c')).toBe('"a\\"b\\\\c"');
  });

  test("values with quotes and backslashes round-trip; line breaks, control bytes, and non-ASCII are refused", () => {
    const keychain = fakeKeychain();
    const secrets = keychainSecrets(SCOPE, keychain.run);
    for (const value of ['"', "\\", '\\"\\', 'a "b" \\c\\ d', "x\\"]) {
      secrets.set("gemini", "K", value);
      expect(secrets.get("gemini", "K")).toBe(value);
    }
    const before = keychain.calls.length;
    for (const value of ["line\nbreak", "cr\rhere", "tab\there", "café", ""]) {
      expect(() => secrets.set("gemini", "K", value)).toThrow();
    }
    expect(keychain.calls.length).toBe(before);
    expect(valueProblem("line\nbreak")).toContain("one line");
    expect(valueProblem("café")).toContain("US keyboard");
    expect(isStorableValue("ok value")).toBe(true);
  });

  test("a long value: 3,500 characters fit, more is refused, and a line over 4,000 bytes never reaches security", () => {
    const keychain = fakeKeychain();
    const secrets = keychainSecrets(SCOPE, keychain.run);
    const longest = "k".repeat(3_500);
    secrets.set("gemini", "K", longest);
    expect(secrets.get("gemini", "K")).toBe(longest);
    expect(keychain.calls[0]?.stdin?.length).toBeLessThanOrEqual(SECURITY_LINE_MAX_BYTES);
    expect(valueProblem("k".repeat(3_501))).toContain("3500");

    // 2,000 quotes become 4,000 bytes once escaped: the whole line is too long.
    const before = keychain.calls.length;
    expect(() => secrets.set("gemini", "K", '"'.repeat(2_000))).toThrow("too long");
    expect(keychain.calls.length).toBe(before);
    expect(() => addCommandLine(SERVICE, "K", "\\".repeat(1_990))).toThrow("too long");
  });

  test("a value that does not read back is deleted and the save fails", () => {
    const { calls, run } = recorder((args) =>
      args[0] === "find-generic-password"
        ? { code: 0, stdout: "something else\n" }
        : { code: 0, stdout: "" },
    );
    expect(() => keychainSecrets(SCOPE, run).set("gemini", "K", "value")).toThrow("did not save");
    expect(calls.map((c) => c.args[0])).toEqual([
      "-i",
      "find-generic-password",
      "delete-generic-password",
    ]);
  });

  test("get strips one newline; a missing item is null; delete tolerates missing; a run that times out is a failure", () => {
    const reading = recorder(() => ({ code: 0, stdout: "abc\n" }));
    expect(keychainSecrets(SCOPE, reading.run).get("x", "A")).toBe("abc");
    const missing = recorder(() => ({ code: 44, stdout: "" }));
    expect(keychainSecrets(SCOPE, missing.run).get("x", "A")).toBe(null);
    expect(() => keychainSecrets(SCOPE, missing.run).remove("x", "A")).not.toThrow();
    const broken = recorder(() => ({ code: 1, stdout: "" }));
    expect(() => keychainSecrets(SCOPE, broken.run).remove("x", "A")).toThrow("did not delete");
    expect(SECURITY_TIMEOUT_MS).toBe(5_000);
  });
});

// ---- custom agents ----

describe("custom agents", () => {
  test("a custom agent gets the id custom, its path, arguments, and folder, and is checked", async () => {
    const fake = makeFakeBinary("my-agent");
    try {
      const { service } = setup(createAcpAdapters(), []);
      const row = await service.add("custom", {
        name: "My agent",
        command: fake.path,
        args: ["acp"],
        workingFolder: "/tmp",
      });
      expect(row).toMatchObject({
        id: "custom",
        kind: "acp",
        preset: "custom",
        label: "My agent",
        binaryPathOverride: fake.path,
        launchArgs: ["acp"],
        workingFolder: "/tmp",
        state: "connected",
      });
      const second = await service.add("custom", {
        name: "Second",
        command: fake.path,
        args: [],
        workingFolder: null,
      });
      expect(second.id).toBe("custom-2");
      expect(service.launchFor("custom")).toMatchObject({ args: ["acp"], cwd: "/tmp" });
    } finally {
      fake.remove();
    }
  });

  test("a custom agent needs a full path and refuses bypass arguments", async () => {
    const { service, store } = setup(createAcpAdapters(), []);
    await expect(
      service.add("custom", { name: "A", command: "agent", args: [], workingFolder: null }),
    ).rejects.toThrow("full path");
    await expect(
      service.add("custom", {
        name: "A",
        command: "/x/agent",
        args: ["--yolo"],
        workingFolder: null,
      }),
    ).rejects.toThrow("skips");
    await expect(service.add("custom")).rejects.toThrow("Say which program");
    expect(store.connections.list()).toEqual([]);
  });
});

// ---- versions ----

describe("the newest version and the update command", () => {
  test("the update command follows how the program was installed", () => {
    expect(installMethod("/opt/homebrew/lib/node_modules/opencode-ai/bin/opencode")).toBe("npm");
    // T51's review fix: npm counts once the package.json above the file names the package.
    expect(
      updateCommandFor("opencode", "/opt/homebrew/lib/node_modules/opencode-ai/bin/x", (file) =>
        file === "/opt/homebrew/lib/node_modules/opencode-ai/package.json" ? "opencode-ai" : null,
      ),
    ).toBe("npm install -g opencode-ai@latest");
    expect(updateCommandFor("gemini", "/opt/homebrew/Cellar/gemini-cli/0.70.0/bin/gemini")).toBe(
      "brew upgrade gemini-cli",
    );
    expect(updateCommandFor("copilot", "/opt/homebrew/Caskroom/copilot-cli/1.0/copilot")).toBe(
      "brew upgrade --cask copilot-cli",
    );
    expect(updateCommandFor("claude", "/Users/x/.local/share/claude/versions/2.1.328")).toBe(
      "claude update",
    );
    expect(updateCommandFor("goose", "/Users/x/.local/bin/goose")).toBe("goose update");
    expect(updateCommandFor("antigravity", "/Users/x/.local/bin/agy")).toBe("agy update");
    expect(updateCommandFor("codex", "/usr/local/bin/codex")).toBe(
      "npm install -g @openai/codex@latest",
    );
    expect(updateCommandFor("mock-a", "/x")).toBe(null);
  });

  test("registry answers are read per registry", () => {
    expect(versionFrom({ kind: "npm", name: "x" }, { version: "1.20.0" })).toBe("1.20.0");
    expect(versionFrom({ kind: "pypi", name: "x" }, { info: { version: "1.52.0" } })).toBe(
      "1.52.0",
    );
    expect(versionFrom({ kind: "github", repo: "a/b" }, { tag_name: "v1.9.2" })).toBe("1.9.2");
    expect(versionFrom({ kind: "brew", formula: "x" }, { versions: { stable: "0.70.0" } })).toBe(
      "0.70.0",
    );
    expect(versionFrom({ kind: "npm", name: "x" }, { nope: 1 })).toBe(null);
    expect(sourceUrl({ kind: "npm", name: "@google/gemini-cli" })).toBe(
      "https://registry.npmjs.org/@google%2Fgemini-cli/latest",
    );
  });

  test("the fetch sends only the package address and gives up quietly", async () => {
    const seen: string[] = [];
    const version = await fetchLatestVersion({ kind: "npm", name: "opencode-ai" }, async (url) => {
      seen.push(url);
      return { ok: true, json: async () => ({ version: "1.20.0" }) };
    });
    expect(version).toBe("1.20.0");
    expect(seen).toEqual(["https://registry.npmjs.org/opencode-ai/latest"]);
    expect(
      await fetchLatestVersion({ kind: "npm", name: "x" }, async () => {
        throw new Error("offline");
      }),
    ).toBe(null);
    expect(
      await fetchLatestVersion({ kind: "npm", name: "x" }, async () => ({
        ok: false,
        json: async () => ({}),
      })),
    ).toBe(null);
  });

  test("versions compare by number", () => {
    expect(compareVersions("1.20.0", "1.19.5")).toBe(1);
    expect(compareVersions("1.19.5", "1.19.5")).toBe(0);
    expect(compareVersions("1.2.0-beta", "1.2.0")).toBe(-1);
    expect(compareVersions("0.9.0", "1.0.0")).toBe(-1);
  });

  test("a check reads the newest version once per 12 hours and shows it on the row", async () => {
    const gemini = fakeAdapter("acp");
    const reads: string[] = [];
    const { service, clock } = setup({ gemini: gemini.adapter }, GEMINI, {
      latestVersion: async (source) => {
        reads.push(source.kind === "npm" ? source.name : "?");
        return "9.9.9";
      },
    });
    await service.refresh();
    expect(service.get("gemini").latestVersion).toBe("9.9.9");
    expect(service.get("gemini").updateCommand).toBe("npm install -g @google/gemini-cli@latest");
    await service.refresh();
    expect(reads).toEqual(["@google/gemini-cli"]);
    clock.advance(LATEST_CACHE_MS + 1);
    await service.refresh();
    expect(reads).toEqual(["@google/gemini-cli", "@google/gemini-cli"]);
  });

  test("a provider that is not installed shows no newest version and no command", async () => {
    const { service } = setup(createAcpAdapters(), GEMINI, {
      path: async () => "/nonexistent",
      latestVersion: async () => "9.9.9",
    });
    await service.refresh();
    expect(service.get("gemini")).toMatchObject({
      state: "not_installed",
      latestVersion: null,
      updateCommand: null,
    });
  });
});
