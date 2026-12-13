import { describe, expect, test } from "bun:test";
import type { AppEvent, Connection, LiveEvent, ModelInfo } from "@kivobot/contracts";
import { defaultSettings } from "@kivobot/contracts";
import { FakeClock, systemClock } from "@kivobot/core/clock";
import { EventHub } from "@kivobot/core/events";
import type { Clock, CoreStore, LogFields, Logger } from "@kivobot/core/ports";
import { createMemoryStore, testRuntime } from "@kivobot/core/testing";
import { createAcpAdapters } from "@kivobot/engine-acp";
import type { EngineAdapter, ProbeResult, ProbeTarget } from "@kivobot/engine-kit";
import { makeFakeBinary } from "../../engine-acp/src/testing/fake-binary";
import type { CatalogEntry } from "./catalog";
import { ConnectionService, type ConnectionServiceDeps, REMOVED_KEY } from "./service";

// ---- fakes ----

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

function model(id: string, extra: Partial<ModelInfo> = {}): ModelInfo {
  return {
    id,
    label: id.toUpperCase(),
    efforts: [],
    defaultEffort: null,
    isDefault: false,
    tags: [],
    note: null,
    favorite: false,
    hidden: false,
    ...extra,
  };
}

interface FakeAdapter extends EngineAdapter {
  probes: ProbeTarget[];
  modelCalls: number;
  result: Partial<ProbeResult> | (() => Promise<ProbeResult>);
  models: ModelInfo[];
}

function fakeAdapter(
  result: FakeAdapter["result"],
  models: ModelInfo[] = [model("m1", { isDefault: true }), model("m2")],
): FakeAdapter {
  const adapter: FakeAdapter = {
    kind: "claude",
    probes: [],
    modelCalls: 0,
    result,
    models,
    async probe(target) {
      adapter.probes.push(target);
      if (typeof adapter.result === "function") return adapter.result();
      return {
        label: "Claude Code",
        binaryPath: "/opt/fake/bin/fake",
        version: "2.1.328",
        state: "connected",
        signInMethod: "plan",
        planLabel: "Max",
        billing: "plan",
        capabilities: CAPS,
        error: null,
        ...adapter.result,
      };
    },
    async listModels() {
      adapter.modelCalls++;
      return adapter.models.map((m) => ({ ...m }));
    },
    signInCommand: () => ({ argv: ["/bin/sh", "-c", "exit 0"] }),
    openSession: () => Promise.reject(new Error("not in this test")),
  };
  return adapter;
}

interface Logged {
  level: string;
  event: string;
  fields?: LogFields;
}

function recordingLog(): Logger & { lines: Logged[] } {
  const lines: Logged[] = [];
  return {
    lines,
    info: (event, fields) => lines.push({ level: "info", event, fields }),
    warn: (event, fields) => lines.push({ level: "warn", event, fields }),
    error: (event, fields) => lines.push({ level: "error", event, fields }),
  };
}

const ONE: CatalogEntry[] = [{ id: "claude", kind: "claude", preset: null, label: "Claude Code" }];

function setup(
  adapters: Record<string, EngineAdapter>,
  options: {
    catalog?: CatalogEntry[];
    clock?: Clock;
    store?: CoreStore;
    checkSeconds?: number;
    extra?: Partial<ConnectionServiceDeps>;
  } = {},
) {
  const store = options.store ?? createMemoryStore();
  const clock = options.clock ?? new FakeClock();
  const log = recordingLog();
  const hub = new EventHub(store, clock, log);
  const events: AppEvent[] = [];
  const live: LiveEvent[] = [];
  hub.subscribe({ event: (_s, e) => events.push(e), live: (e) => live.push(e) });
  const settings = {
    ...defaultSettings({ timeZone: "UTC", memoryGb: 16 }),
    providerCheckSeconds: options.checkSeconds ?? 0,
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
    catalog: options.catalog ?? ONE,
    ...options.extra,
  });
  return { service, store, clock, log, hub, events, live, settings };
}

// ---- states ----

describe("each state is produced and stored", () => {
  const cases: Array<[string, Partial<ProbeResult>, Connection["state"]]> = [
    ["connected", { state: "connected" }, "connected"],
    ["needs_sign_in", { state: "needs_sign_in" }, "needs_sign_in"],
    ["not_installed", { state: "not_installed", binaryPath: null }, "not_installed"],
    ["error", { state: "error", error: "Could not read it." }, "error"],
    ["untested_version", { state: "connected", version: "3.0.1" }, "untested_version"],
  ];
  for (const [name, result, state] of cases) {
    test(name, async () => {
      const { service, store, events } = setup({ claude: fakeAdapter(result) });
      await service.refresh();
      const row = store.connections.get("claude");
      expect(row?.state).toBe(state);
      expect(row?.lastCheckedAt).not.toBeNull();
      const updates = events.filter((e) => e.type === "connection.updated");
      // First the new row as `checking`, then the result.
      expect(updates.map((e) => e.type === "connection.updated" && e.connection.state)).toEqual([
        "checking",
        state,
      ]);
      if (state === "error") expect(row?.error).toBe("Could not read it.");
      if (state === "not_installed") expect(row?.binaryPath).toBeNull();
    });
  }

  test("checking: a new row is stored as checking before its probe answers", async () => {
    let release: (r: ProbeResult) => void = () => {};
    const adapter = fakeAdapter(() => new Promise<ProbeResult>((r) => (release = r)));
    const { service, store } = setup({ claude: adapter });
    const pass = service.refresh();
    await Bun.sleep(5);
    expect(store.connections.get("claude")?.state).toBe("checking");
    release({
      label: "Claude Code",
      binaryPath: "/x/claude",
      version: "2.1.328",
      state: "connected",
      signInMethod: null,
      planLabel: null,
      billing: "plan",
      capabilities: CAPS,
      error: null,
    });
    await pass;
    expect(store.connections.get("claude")?.state).toBe("connected");
  });

  test("a later check keeps the old state until the new one is known", async () => {
    const adapter = fakeAdapter({ state: "connected" });
    const { service, events } = setup({ claude: adapter });
    await service.refresh();
    events.length = 0;
    await service.refresh();
    expect(events.map((e) => e.type === "connection.updated" && e.connection.state)).toEqual([
      "connected",
    ]);
  });

  test("an engine with no adapter in this build is an error row", async () => {
    const { service, store } = setup({});
    await service.refresh();
    expect(store.connections.get("claude")).toMatchObject({
      state: "error",
      error: "KivoBot cannot drive Claude Code in this build.",
    });
  });

  test("a version in the tested line counts as tested; 0.x needs the same minor", async () => {
    const codex: CatalogEntry[] = [{ id: "codex", kind: "codex", preset: null, label: "Codex" }];
    const a = fakeAdapter({ version: "0.170.4" });
    const one = setup({ codex: a }, { catalog: codex });
    await one.service.refresh();
    expect(one.store.connections.get("codex")?.state).toBe("connected");
    a.result = { version: "0.171.0" };
    await one.service.refresh();
    expect(one.store.connections.get("codex")?.state).toBe("untested_version");
  });
});

// ---- timeouts, order ----

describe("probes", () => {
  test("a probe that hangs is cut off at its timeout and reported as error", async () => {
    const hang = fakeAdapter(() => new Promise<ProbeResult>(() => {}));
    const { service, store } = setup(
      { claude: hang },
      { clock: systemClock, extra: { probeTimeoutMs: 50 } },
    );
    const started = Date.now();
    await service.refresh();
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(store.connections.get("claude")).toMatchObject({
      state: "error",
      error: "Claude Code did not answer in 0 seconds.",
    });
  });

  test("the default probe timeout is 15 seconds and is passed to the adapter", async () => {
    const adapter = fakeAdapter({});
    const { service } = setup({ claude: adapter });
    await service.refresh();
    expect(adapter.probes[0]?.timeoutMs).toBe(15_000);
    expect(adapter.probes[0]?.path).toBe("/usr/bin:/bin");
    expect(adapter.probes[0]?.env.PATH).toBe("/usr/bin:/bin");
  });

  test("probes run one at a time", async () => {
    let running = 0;
    let most = 0;
    const slow = () =>
      fakeAdapter(async () => {
        running++;
        most = Math.max(most, running);
        await Bun.sleep(10);
        running--;
        return {
          label: "X",
          binaryPath: null,
          version: null,
          state: "not_installed",
          signInMethod: null,
          planLabel: null,
          billing: "unknown",
          capabilities: CAPS,
          error: null,
        };
      });
    const catalog: CatalogEntry[] = ["a", "b", "c"].map((id) => ({
      id,
      kind: "claude",
      preset: null,
      label: id,
    }));
    const { service } = setup({ a: slow(), b: slow(), c: slow() }, { catalog });
    await service.refresh();
    most = 0;
    await Promise.all([
      service.refresh(),
      service.refresh(),
      service.check("a"),
      service.check("b"),
    ]);
    expect(most).toBe(1);
  });

  test("a thrown start error becomes its plain sentence", async () => {
    const adapter = fakeAdapter(async () => {
      throw Object.assign(new Error("raw engine text for someone@example.com"), {
        code: "engine_exited",
      });
    });
    const { service, store } = setup({ claude: adapter });
    await service.refresh();
    expect(store.connections.get("claude")?.error).toBe("Claude Code stopped while starting.");
  });

  test("noteStartError keeps the six codes in plain words", async () => {
    const { service, store } = setup({ claude: fakeAdapter({}) });
    await service.refresh();
    expect(service.noteStartError("claude", "needs_sign_in")?.state).toBe("needs_sign_in");
    expect(service.noteStartError("claude", "foreign_mcp")).toMatchObject({
      state: "error",
      error: "Claude Code loaded tools from outside KivoBot, so KivoBot stopped it.",
    });
    await service.refresh();
    expect(service.noteStartError("claude", "start_timeout")).toMatchObject({
      state: "connected",
      error: "Claude Code did not start in time.",
    });
    // The next check clears the line.
    await service.refresh();
    expect(store.connections.get("claude")?.error).toBeNull();
  });
});

// ---- privacy ----

describe("nothing that names a person is stored or logged", () => {
  test("an email and a token in a probe result reach neither the store nor the log", async () => {
    const email = "someone.person@example.com";
    const token = "sk-ant-oat01-AbCdEf0123456789AbCdEf0123456789";
    const leaky = {
      label: "Claude Code",
      binaryPath: "/opt/fake/bin/claude",
      version: "2.1.328",
      state: "error",
      signInMethod: `plan (${email})`,
      planLabel: `Max for org-7f3a9c2b1d`,
      billing: "plan",
      capabilities: { ...CAPS, accountEmail: email },
      error: `Auth failed for ${email} with token ${token}`,
      email,
      accessToken: token,
      organizationId: "org-7f3a9c2b1d",
    } as unknown as ProbeResult;
    const adapter = fakeAdapter(async () => leaky);
    const { service, store, log, events } = setup({ claude: adapter });
    await service.refresh();
    const row = store.connections.get("claude");
    const stored = JSON.stringify(row);
    const logged = JSON.stringify(log.lines);
    const emitted = JSON.stringify(events);
    for (const secret of [email, token, "org-7f3a9c2b1d", "accessToken", "organizationId"]) {
      expect(stored).not.toContain(secret);
      expect(logged).not.toContain(secret);
      expect(emitted).not.toContain(secret);
    }
    expect(row?.signInMethod).toBeNull();
    expect(row?.planLabel).toBeNull();
    expect(row?.error).toBe("Auth failed for [removed] with token [removed]");
    expect(Object.keys(row?.capabilities ?? {})).not.toContain("accountEmail");
  });
});

// ---- detection rules ----

describe("detection", () => {
  test("a disabled provider is not probed and cannot start a run", async () => {
    const adapter = fakeAdapter({});
    const t = testRuntime();
    const service = new ConnectionService({
      registry: { adapterFor: (c) => (c.id === "mock-a" ? adapter : null) },
      store: t.store,
      hub: t.runtime.hub,
      clock: t.clock,
      log: recordingLog(),
      settings: () => t.runtime.settings(),
      env: () => ({}),
      path: async () => "/usr/bin",
      catalog: [],
    });
    const bot = t.runtime.bots.create({
      name: "Ada",
      avatar: { shape: "crane", color: "teal" },
      connectionId: "mock-a",
    });
    await service.update("mock-a", { enabled: false });
    await service.refresh();
    expect(adapter.probes).toHaveLength(0);
    expect(() =>
      t.runtime.bots.create({
        name: "Bo",
        avatar: { shape: "fox", color: "sky" },
        connectionId: "mock-a",
      }),
    ).toThrow("Mock A is switched off in Providers.");
    const { run } = t.runtime.orchestrator.send({ botId: bot.id, text: "hi", clientId: "c1" });
    for (let i = 0; i < 50 && t.store.runs.get(run.id)?.status !== "failed"; i++) {
      await Bun.sleep(5);
    }
    expect(t.store.runs.get(run.id)).toMatchObject({
      status: "failed",
      error: { code: "engine_unavailable", message: "Mock A is switched off in Providers." },
    });
    // Switching it on checks it at once.
    await service.update("mock-a", { enabled: true });
    expect(adapter.probes).toHaveLength(1);
    await t.runtime.stop();
  });

  test("remove deletes the row, emits connection.removed, and detection does not bring it back", async () => {
    const adapter = fakeAdapter({});
    const { service, store, events } = setup({ claude: adapter });
    await service.refresh();
    let signedOut = false;
    adapter.signInCommand = () => {
      signedOut = true;
      return null;
    };
    service.remove("claude");
    expect(store.connections.get("claude")).toBeNull();
    expect(events.at(-1)).toEqual({ type: "connection.removed", connectionId: "claude" });
    expect(signedOut).toBe(false);
    expect(JSON.parse(store.meta.get(REMOVED_KEY) ?? "[]")).toEqual(["claude"]);
    await service.refresh();
    expect(store.connections.get("claude")).toBeNull();
    expect(adapter.probes).toHaveLength(1);
  });

  test("add lists a removed preset again and checks it; a listed one is a conflict", async () => {
    const adapter = fakeAdapter({});
    const { service, store } = setup({ claude: adapter });
    await service.refresh();
    service.remove("claude");
    const added = await service.add("claude");
    expect(added.state).toBe("connected");
    expect(store.connections.get("claude")?.state).toBe("connected");
    await expect(service.add("claude")).rejects.toMatchObject({ code: "conflict" });
    await expect(service.add("nope")).rejects.toMatchObject({ code: "invalid" });
  });

  test("a new binary path is checked at once; a bad one is an error with a plain line", async () => {
    const adapter = fakeAdapter({});
    const { service } = setup({ claude: adapter });
    await service.refresh();
    adapter.result = { state: "not_installed", binaryPath: null };
    const row = await service.update("claude", { binaryPathOverride: "/nope/claude" });
    expect(adapter.probes.at(-1)?.binaryPathOverride).toBe("/nope/claude");
    expect(row).toMatchObject({
      binaryPathOverride: "/nope/claude",
      state: "error",
      error: "KivoBot cannot run the program at the binary path you set.",
    });
    await expect(service.update("claude", { binaryPathOverride: "claude" })).rejects.toMatchObject({
      code: "invalid",
    });
    const named = await service.update("claude", { displayName: "Work Claude" });
    expect(named.displayName).toBe("Work Claude");
  });

  test("a row removed while its probe runs is not written back", async () => {
    let release: () => void = () => {};
    const adapter = fakeAdapter(
      () =>
        new Promise<ProbeResult>((r) => {
          release = () =>
            r({
              label: "Claude Code",
              binaryPath: null,
              version: null,
              state: "not_installed",
              signInMethod: null,
              planLabel: null,
              billing: "unknown",
              capabilities: CAPS,
              error: null,
            });
        }),
    );
    const { service, store } = setup({ claude: adapter });
    const pass = service.refresh();
    await Bun.sleep(5);
    service.remove("claude");
    release();
    await pass;
    expect(store.connections.get("claude")).toBeNull();
  });
});

// ---- background check ----

describe("the background check", () => {
  test("runs every providerCheckSeconds, is skipped while a sign-in is open, and 0 turns it off", async () => {
    const clock = new FakeClock();
    const adapter = fakeAdapter({});
    const { service, settings, hub } = setup({ claude: adapter }, { clock, checkSeconds: 60 });
    await service.start();
    await Bun.sleep(1);
    expect(adapter.probes).toHaveLength(1);
    clock.advance(60_000);
    await Bun.sleep(5);
    expect(adapter.probes).toHaveLength(2);

    // While a sign-in terminal is open the check is skipped.
    adapter.signInCommand = () => ({ argv: ["/bin/sh", "-c", "sleep 5"] });
    const terminalId = await service.signIn("claude");
    clock.advance(60_000);
    await Bun.sleep(5);
    expect(adapter.probes).toHaveLength(2);
    service.terminals.close(terminalId);
    await Bun.sleep(50);
    // Closing the terminal checks the connection again.
    expect(adapter.probes).toHaveLength(3);

    // 0 turns it off.
    settings.providerCheckSeconds = 0;
    hub.commit((emit) => emit({ type: "settings.updated", settings }));
    clock.advance(600_000);
    await Bun.sleep(5);
    expect(adapter.probes).toHaveLength(3);
    service.stop();
  });
});

// ---- models ----

describe("models", () => {
  test("connections.models uses a 5-minute cache, and refresh skips it", async () => {
    const clock = new FakeClock();
    const adapter = fakeAdapter({});
    const { service } = setup({ claude: adapter }, { clock });
    await service.refresh();
    expect(adapter.modelCalls).toBe(1);
    expect((await service.listModels("claude")).map((m) => m.id)).toEqual(["m1", "m2"]);
    expect(adapter.modelCalls).toBe(1);
    await service.listModels("claude", { refresh: true });
    expect(adapter.modelCalls).toBe(2);
    clock.advance(5 * 60 * 1000);
    await service.listModels("claude");
    expect(adapter.modelCalls).toBe(3);
  });

  test("favourite and hidden flags merge into the list", async () => {
    const { service, store } = setup({ claude: fakeAdapter({}) });
    await service.refresh();
    const after = await service.setModelPrefs("claude", "m2", { favorite: true });
    expect(after.find((m) => m.id === "m2")?.favorite).toBe(true);
    await service.setModelPrefs("claude", "m1", { hidden: true });
    expect(store.connections.getModelPrefs("claude")).toEqual({
      m2: { favorite: true, hidden: false },
      m1: { favorite: false, hidden: true },
    });
    // Back to the engine's own flags: the entry is dropped.
    await service.setModelPrefs("claude", "m1", { hidden: false });
    expect(Object.keys(store.connections.getModelPrefs("claude"))).toEqual(["m2"]);
  });

  test("a model list that fails with nothing cached is engine_unavailable", async () => {
    const adapter = fakeAdapter({});
    adapter.listModels = () => Promise.reject(new Error("boom"));
    const { service } = setup({ claude: adapter });
    await service.refresh();
    await expect(service.listModels("claude", { refresh: true })).rejects.toMatchObject({
      code: "engine_unavailable",
      message: "Could not read the model list from Claude Code.",
    });
  });

  test("a provider that is not connected lists no models", async () => {
    const adapter = fakeAdapter({ state: "needs_sign_in" });
    const { service } = setup({ claude: adapter });
    await service.refresh();
    expect(await service.listModels("claude")).toEqual([]);
    expect(adapter.modelCalls).toBe(0);
  });

  test("shortModelList: favourites and the default, at most eight, with the number left out", async () => {
    const models = Array.from({ length: 12 }, (_, i) =>
      model(`m${i}`, { isDefault: i === 11, label: i === 3 ? "Fast Thing" : `Model ${i}` }),
    );
    const { service } = setup({ claude: fakeAdapter({}, models) });
    await service.refresh();
    for (const id of ["m0", "m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8"]) {
      await service.setModelPrefs("claude", id, { favorite: true });
    }
    await service.setModelPrefs("claude", "m10", { hidden: true });
    const short = await service.shortModelList("claude");
    expect(short.models).toHaveLength(8);
    expect(short.more).toBe(11 - 8);
    const found = await service.shortModelList("claude", "fast");
    expect(found.models.map((m) => m.id)).toEqual(["m3"]);
    const none = await service.shortModelList("claude", "m10");
    expect(none.models).toEqual([]);
  });
});

// ---- the ACP presets, with the real adapters ----

describe("ACP presets", () => {
  const catalog: CatalogEntry[] = [
    { id: "opencode", kind: "acp", preset: "opencode", label: "OpenCode" },
    { id: "cursor", kind: "acp", preset: "cursor", label: "Cursor CLI" },
    { id: "grok", kind: "acp", preset: "grok", label: "Grok Build" },
  ];

  test("each preset gets a row even when it is not installed", async () => {
    const acp = createAcpAdapters();
    const { service, store } = setup(acp, { catalog, extra: { path: async () => "/nonexistent" } });
    await service.refresh();
    expect(store.connections.list().map((c) => [c.id, c.kind, c.preset, c.state])).toEqual([
      ["cursor", "acp", "cursor", "not_installed"],
      ["grok", "acp", "grok", "not_installed"],
      ["opencode", "acp", "opencode", "not_installed"],
    ]);
  });

  test("an installed preset nobody has tested shows untested_version", async () => {
    const fake = makeFakeBinary("grok");
    try {
      const acp = createAcpAdapters();
      const { service, store } = setup(acp, {
        catalog: [catalog[2] as CatalogEntry],
        extra: {
          path: async () => `${fake.dir}:/usr/bin:/bin`,
          env: () => ({ HOME: process.env.HOME ?? "/tmp" }),
        },
      });
      await service.refresh();
      expect(store.connections.get("grok")).toMatchObject({
        state: "untested_version",
        version: "0.0.1",
        binaryPath: fake.path,
      });
    } finally {
      fake.remove();
    }
  });
});

// ---- review round 1 ----

describe("review round 1", () => {
  test("1. a display name or binary path that looks like identity is refused and not stored", async () => {
    const { service, store, events } = setup({ claude: fakeAdapter({}) });
    await service.refresh();
    const before = events.length;
    for (const patch of [
      { displayName: "me@example.com" },
      { displayName: "sk-ant-api03-ABCDEFGH12345678" },
      { binaryPathOverride: "/Users/x/me@example.com/claude" },
    ]) {
      await expect(service.update("claude", patch)).rejects.toMatchObject({ code: "invalid" });
    }
    expect(events.length).toBe(before);
    const row = JSON.stringify(store.connections.get("claude"));
    expect(row).not.toContain("example.com");
    expect(row).not.toContain("sk-ant");
  });

  test("2. setModelPrefs accepts only a model the engine listed", async () => {
    const { service, store } = setup({ claude: fakeAdapter({}) });
    await service.refresh();
    await expect(
      service.setModelPrefs("claude", "someone@example.com", { favorite: true }),
    ).rejects.toMatchObject({ code: "invalid", message: "Claude Code does not list that model." });
    expect(store.connections.getModelPrefs("claude")).toEqual({});
    await service.setModelPrefs("claude", "m1", { favorite: true });
    expect(Object.keys(store.connections.getModelPrefs("claude"))).toEqual(["m1"]);
  });

  test("3. a switched-off provider lists no models, and its cache is dropped", async () => {
    const adapter = fakeAdapter({});
    const { service } = setup({ claude: adapter });
    await service.refresh();
    expect(adapter.modelCalls).toBe(1);
    await service.update("claude", { enabled: false });
    await expect(service.listModels("claude")).rejects.toMatchObject({
      code: "invalid",
      message: "Claude Code is switched off in Providers.",
    });
    await expect(service.shortModelList("claude")).rejects.toMatchObject({ code: "invalid" });
    await expect(service.setModelPrefs("claude", "m1", { favorite: true })).rejects.toMatchObject({
      code: "invalid",
    });
    expect(adapter.modelCalls).toBe(1);
    // Switched on again: a fresh check reads the list again, not the old cache.
    await service.update("claude", { enabled: true });
    expect(adapter.modelCalls).toBe(2);
  });

  test("4. switching off closes its sign-in terminal, and check() refuses the row", async () => {
    const adapter = fakeAdapter({});
    adapter.signInCommand = () => ({ argv: ["/bin/sh", "-c", "sleep 30"] });
    const { service, live } = setup({ claude: adapter });
    await service.refresh();
    const terminalId = await service.signIn("claude");
    expect(service.terminals.isOpen()).toBe(true);
    await service.update("claude", { enabled: false });
    expect(service.terminals.isOpen()).toBe(false);
    expect(live.some((e) => e.type === "terminal.exit" && e.terminalId === terminalId)).toBe(true);
    await Bun.sleep(20);
    // The terminal's exit did not probe the switched-off row.
    expect(adapter.probes).toHaveLength(1);
    await expect(service.check("claude")).rejects.toMatchObject({
      code: "invalid",
      message: "Claude Code is switched off in Providers.",
    });
  });

  test("6. a timed-out probe is cancelled and its cancel finishes before the next probe", async () => {
    const order: string[] = [];
    const catalog: CatalogEntry[] = [
      { id: "a", kind: "claude", preset: null, label: "A" },
      { id: "b", kind: "claude", preset: null, label: "B" },
    ];
    const adapter = fakeAdapter({});
    const { service, store } = setup(
      { a: adapter, b: adapter },
      {
        clock: systemClock,
        catalog,
        extra: {
          probeTimeoutMs: 50,
          probe: (_adapter, connection) => {
            order.push(`start ${connection.id}`);
            if (connection.id === "b")
              return { result: adapter.probe(fakeTarget()), cancel: async () => {} };
            return {
              result: new Promise<ProbeResult>(() => {}),
              async cancel() {
                await Bun.sleep(30);
                order.push("cancelled a");
              },
            };
          },
        },
      },
    );
    await service.refresh();
    expect(order).toEqual(["start a", "cancelled a", "start b"]);
    expect(store.connections.get("a")?.state).toBe("error");
    expect(store.connections.get("b")?.state).toBe("connected");
  });
});

function fakeTarget(): ProbeTarget {
  return { preset: null, path: "/usr/bin", binaryPathOverride: null, env: {}, timeoutMs: 1000 };
}
