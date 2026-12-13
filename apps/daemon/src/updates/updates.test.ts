import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LiveEvent, UpdateRow } from "@kivobot/contracts";
import { FakeClock, systemClock } from "@kivobot/core/clock";
import { ScriptedAdapter } from "@kivobot/core/runs";
import { testRuntime } from "@kivobot/core/testing";
import { engineEnv } from "../engine-env";
import {
  CHECKED_AT_KEY,
  DAY_MS,
  FIRST_CHECK_MS,
  fakeUpdateSpawner,
  fakeUpdateSpawnerFromEnv,
  IDLE_WAIT_MS,
  inside,
  needsAdmin,
  type Program,
  refusal,
  secretVariable,
  startUpdate,
  systemSpawner,
  TEMP_DIRS,
  UpdateLog,
  UpdateService,
  type UpdateSpawner,
  updateEnv,
  updaterRefusal,
  waitingReason,
} from ".";
import type { FakePlan } from "./fake";

// T51: updates only on click, as an argument list, never with sudo, with a time limit.

const avatar = { shape: "crane", color: "teal" } as const;

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kivobotd-t51-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function until(
  check: () => boolean | Promise<boolean>,
  label = "condition",
  ms = 3_000,
): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await Bun.sleep(5);
  }
  throw new Error(`timed out waiting for ${label}`);
}

interface Setup {
  service: UpdateService;
  rt: ReturnType<typeof testRuntime>;
  engine: ScriptedAdapter;
  /** Mock B's engine, the one the Claude Code row is on. */
  engineB: ScriptedAdapter;
  clock: FakeClock;
  live: LiveEvent[];
  spawned: Array<{ argv: string[]; env: Record<string, string>; cwd: string }>;
  plans: Map<string, FakePlan>;
  programs: Program[];
  packageNames: Map<string, string>;
  reads: string[];
  rows(): Promise<UpdateRow[]>;
  row(id: string): Promise<UpdateRow>;
  stop(): Promise<void>;
}

/** Two programs on the scripted engine (Mock A and Mock B), and the fake runner. */
function setup(
  options: {
    latest?: string | null;
    spawner?: UpdateSpawner;
    asRoot?: boolean;
    timeoutMs?: number;
    which?: (cmd: string) => string | null;
    dailyCheck?: boolean;
    idleWaitMs?: number;
    /** "real": the real file checks. Default: every updater file is fine. */
    updaterRefusal?: "real" | ((binaryPath: string) => string | null);
  } = {},
): Setup {
  // The package.json files npm wrote, by path. A test changes one to change what is installed.
  const packageNames = new Map([
    ["/opt/homebrew/lib/node_modules/opencode-ai/package.json", "opencode-ai"],
  ]);
  const engine = new ScriptedAdapter();
  const engineB = new ScriptedAdapter();
  const clock = new FakeClock();
  const rt = testRuntime({
    clock,
    adapters: { "mock-a": engine, "mock-b": engineB },
  });
  if (options.dailyCheck === false) rt.runtime.setSettings({ updates: { dailyCheck: false } });
  const live: LiveEvent[] = [];
  rt.runtime.hub.subscribe({ event: () => {}, live: (e) => live.push(e) });
  const programs: Program[] = [
    {
      rowId: "opencode",
      connectionId: "mock-a",
      label: "OpenCode",
      version: "1.19.5",
      binaryPath: "/opt/homebrew/bin/opencode",
      realPath: "/opt/homebrew/lib/node_modules/opencode-ai/bin/opencode",
    },
    {
      rowId: "claude",
      connectionId: "mock-b",
      label: "Claude Code",
      version: "2.1.4",
      binaryPath: "/Users/dev/.local/bin/claude",
      realPath: "/Users/dev/.local/share/claude/versions/2.1.4",
    },
  ];
  const spawned: Setup["spawned"] = [];
  const plans = new Map<string, FakePlan>();
  const fake = fakeUpdateSpawner({
    stepMs: 2,
    plan: (rowId) => plans.get(rowId) ?? "ok",
    updated: (rowId, version) => {
      const p = programs.find((x) => x.rowId === rowId);
      if (p && version) p.version = version;
    },
  });
  const reads: string[] = [];
  const latest = options.latest === undefined ? "9.0.0" : options.latest;
  const service = new UpdateService({
    store: rt.store,
    hub: rt.runtime.hub,
    clock,
    log: rt.runtime.log,
    orchestrator: rt.runtime.orchestrator,
    settings: () => rt.runtime.settings(),
    programs: () => programs.map((p) => ({ ...p })),
    recheck: async () => {},
    latestVersion: async (source) => {
      reads.push(source.kind === "npm" ? source.name : source.kind);
      return latest;
    },
    path: async () => "/fake/bin:/usr/bin:/bin",
    env: () => ({ PATH: "/usr/bin", HOME: "/Users/dev" }),
    spawner:
      options.spawner ??
      ((input) => {
        spawned.push({ argv: input.argv, env: input.env, cwd: input.cwd });
        return fake(input);
      }),
    dataDir: dir,
    home: "/Users/dev",
    version: "0.1.0",
    which: (cmd) => (options.which ? options.which(cmd) : `/fake/bin/${cmd}`),
    asRoot: () => options.asRoot ?? false,
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.idleWaitMs ? { idleWaitMs: options.idleWaitMs } : {}),
    graceMs: 50,
    readPackageName: (file) => packageNames.get(file) ?? null,
    ...(options.updaterRefusal === "real"
      ? {}
      : { updaterRefusal: options.updaterRefusal ?? (() => null) }),
  });
  service.attach();
  rt.runtime.start();
  const rows = () => service.rows();
  return {
    service,
    rt,
    engine,
    engineB,
    clock,
    live,
    spawned,
    plans,
    programs,
    packageNames,
    reads,
    rows,
    async row(id) {
      const found = (await rows()).find((r) => r.id === id);
      if (!found) throw new Error(`no row ${id}`);
      return found;
    },
    async stop() {
      await service.stop();
      await rt.runtime.stop();
    },
  };
}

function outputOf(live: LiveEvent[], rowId: string): string[] {
  return live
    .filter((e): e is Extract<LiveEvent, { type: "updates.output" }> => e.type === "updates.output")
    .filter((e) => e.rowId === rowId)
    .map((e) => e.line);
}

describe("rows", () => {
  test("KivoBot first, then each program with its versions, method, and command", async () => {
    const s = setup();
    await s.service.check();
    const rows = await s.rows();
    expect(rows.map((r) => r.id)).toEqual(["kivobot", "opencode", "claude"]);
    expect(rows[0]).toMatchObject({
      label: "KivoBot",
      currentVersion: "0.1.0",
      method: "none",
      canUpdate: false,
      message: "Updates for KivoBot come with the Mac app.",
    });
    expect(rows[1]).toMatchObject({
      currentVersion: "1.19.5",
      latestVersion: "9.0.0",
      method: "npm",
      methodLabel: "Installed with npm",
      command: "npm install -g opencode-ai@latest",
      status: "available",
      canUpdate: true,
    });
    expect(rows[2]).toMatchObject({
      method: "self",
      methodLabel: "Its own updater",
      command: "/Users/dev/.local/bin/claude update",
      status: "available",
    });
    await s.stop();
  });

  test("unknown versions have no button; a missing package manager says so", async () => {
    const s = setup({ latest: null, which: () => null });
    await expect(s.service.check()).rejects.toThrow("Could not check for updates.");
    const row = await s.row("opencode");
    expect(row).toMatchObject({ status: "unknown", canUpdate: false });
    expect(row.message).toContain("npm is not on this Mac's PATH");
    await s.stop();
  });

  test("an up-to-date program has no button", async () => {
    const s = setup({ latest: "1.19.5" });
    await s.service.check();
    expect(await s.row("opencode")).toMatchObject({ status: "up_to_date", canUpdate: false });
    await s.stop();
  });

  test("the check writes the cache the Providers screen reads, and the time", async () => {
    const s = setup();
    await s.service.check();
    const cache = JSON.parse(s.rt.store.meta.get("connections.latest") ?? "{}");
    expect(cache["mock-a"]).toMatchObject({ version: "9.0.0" });
    expect(Number(s.rt.store.meta.get(CHECKED_AT_KEY))).toBe(s.clock.now());
    const listed = await s.service.list();
    expect(listed.checkedAt).toBe(new Date(s.clock.now()).toISOString());
    await s.stop();
  });
});

describe("the job", () => {
  test("Update all runs two programs in order, with live lines, then the new versions", async () => {
    const s = setup();
    await s.service.check();
    const { jobId, waitingForBots } = await s.service.begin(["opencode", "claude"], false);
    expect(waitingForBots).toEqual([]);
    await until(() => s.spawned.length === 2 && s.service.logPath("claude") !== null, "both ran");
    await until(() => s.programs.every((p) => p.version === "9.0.0"), "new versions");
    await until(async () => (await s.service.list()).jobId === null, "job ended");
    expect(s.spawned.map((x) => x.argv)).toEqual([
      ["/fake/bin/npm", "install", "-g", "opencode-ai@latest"],
      ["/Users/dev/.local/bin/claude", "update"],
    ]);
    // In order: every opencode line comes before the first claude line.
    const lines = s.live.filter((e) => e.type === "updates.output");
    const lastOpencode = lines.findLastIndex((e) => e.rowId === "opencode");
    const firstClaude = lines.findIndex((e) => e.rowId === "claude");
    expect(lastOpencode).toBeLessThan(firstClaude);
    expect(outputOf(s.live, "opencode")).toContain("Downloading 9.0.0");
    for (const e of lines) expect(e.jobId).toBe(jobId);
    const rows = await s.rows();
    expect(rows.find((r) => r.id === "opencode")).toMatchObject({
      status: "done",
      currentVersion: "9.0.0",
      message: "Updated to 9.0.0.",
      canUpdate: false,
    });
    // The full output is in the log file.
    const log = readFileSync(s.service.logPath("opencode") as string, "utf8");
    expect(log).toContain("$ /fake/bin/npm install -g opencode-ai@latest");
    expect(log).toContain("Exit code 0.");
    expect(readdirSync(join(dir, "logs", "updates"))[0]).toMatch(/^\d{4}-\d{2}-\d{2}-/);
    // Each command starts in the home folder with plain output.
    expect(s.spawned[0]?.cwd).toBe("/Users/dev");
    expect(s.spawned[0]?.env).toMatchObject({
      NO_COLOR: "1",
      TERM: "dumb",
      HOMEBREW_NO_ENV_HINTS: "1",
    });
    expect(s.spawned[0]?.env.PATH).toBe("/fake/bin:/usr/bin:/bin");
    await s.stop();
  });

  test("a failure says what failed; needs admin gives the Terminal line; Try again works", async () => {
    const s = setup();
    await s.service.check();
    s.plans.set("opencode", "fail");
    s.plans.set("claude", "admin");
    await s.service.begin(["opencode", "claude"], false);
    await until(() => s.spawned.length === 2, "both ran");
    await until(async () => (await s.service.list()).jobId === null, "job ended");
    const failed = await s.row("opencode");
    expect(failed).toMatchObject({ status: "failed", canUpdate: true });
    expect(failed.message).toBe("The update failed: error: the download stopped");
    // The program's own updater is not npm or brew, so EACCES there is a plain failure.
    expect((await s.row("claude")).status).toBe("failed");
    s.plans.set("opencode", "admin");
    await s.service.begin(["opencode"], false);
    await until(async () => (await s.row("opencode")).status === "needs_admin", "needs admin");
    const admin = await s.row("opencode");
    expect(admin.message).toBe(
      "This program is in a folder that needs an administrator. Run this in Terminal:",
    );
    expect(admin.command).toBe("npm install -g opencode-ai@latest");
    expect(admin.canUpdate).toBe(false);
    // KivoBot never tried again with sudo.
    for (const run of s.spawned) expect(run.argv).not.toContain("sudo");
    s.plans.set("opencode", "ok");
    await s.service.check();
    await s.service.begin(["opencode"], false);
    await until(async () => (await s.row("opencode")).status === "done", "done");
    await s.stop();
  });

  test("cancel stops the running one and marks the rest cancelled", async () => {
    const s = setup();
    await s.service.check();
    s.plans.set("opencode", "slow");
    const { jobId } = await s.service.begin(["opencode", "claude"], false);
    await until(() => outputOf(s.live, "opencode").length >= 2, "slow output");
    s.service.cancel(jobId);
    await until(async () => (await s.service.list()).jobId === null, "job ended");
    expect((await s.row("opencode")).status).toBe("cancelled");
    expect(await s.row("claude")).toMatchObject({ status: "cancelled", canUpdate: true });
    expect(s.spawned).toHaveLength(1);
    expect(s.service.gate.isHeld("mock-a")).toBe(false);
    expect(s.service.gate.isHeld("mock-b")).toBe(false);
    await s.stop();
  });

  test("the time limit stops it: SIGTERM to the group, then the outcome timed_out", async () => {
    const s = setup({ timeoutMs: 60_000 });
    await s.service.check();
    s.plans.set("opencode", "slow");
    await s.service.begin(["opencode"], false);
    await until(() => outputOf(s.live, "opencode").length >= 1, "running");
    s.clock.advance(60_000);
    await until(async () => (await s.row("opencode")).status === "timed_out", "timed out");
    expect((await s.row("opencode")).message).toBe(
      "The update took more than 10 minutes, so KivoBot stopped it.",
    );
    await s.stop();
  });

  test("refused as root, for KivoBot's own row, and for a program it cannot update", async () => {
    const root = setup({ asRoot: true });
    await expect(root.service.begin(["opencode"], false)).rejects.toThrow(
      "KivoBot runs as the administrator account",
    );
    expect(root.spawned).toHaveLength(0);
    await root.stop();
    const s = setup({ which: () => null });
    await expect(s.service.begin(["kivobot"], false)).rejects.toThrow("come with the Mac app");
    await expect(s.service.begin(["opencode"], false)).rejects.toThrow(
      "OpenCode cannot be updated from KivoBot.",
    );
    await expect(s.service.begin(["nothing"], false)).rejects.toThrow("not installed");
    expect(s.spawned).toHaveLength(0);
    await s.stop();
  });
});

describe("bots that are working", () => {
  test("the gate holds new runs from the click, the update waits, then the held run starts", async () => {
    const s = setup();
    await s.service.check();
    const { runtime } = s.rt;
    const busy = runtime.bots.create({ name: "Busy", avatar, connectionId: "mock-a" });
    const idle = runtime.bots.create({ name: "Idle", avatar, connectionId: "mock-a" });
    const first = runtime.orchestrator.send({ botId: busy.id, text: "work", clientId: "c1" });
    await until(() => s.engine.sessions.length === 1 && s.engine.last().inTurn, "busy working");

    const { waitingForBots } = await s.service.begin(["opencode"], false);
    expect(waitingForBots).toEqual([busy.id]);
    await Bun.sleep(30);
    expect(s.spawned).toHaveLength(0);
    expect((await s.row("opencode")).message).toBe("Waiting for 1 bot to finish.");

    // A new message on that program waits, with the reason told once.
    const held = runtime.orchestrator.send({ botId: idle.id, text: "hello", clientId: "c2" });
    await Bun.sleep(10);
    expect(s.rt.store.runs.get(held.run.id)?.status).toBe("queued");
    const notices = s.rt.store.events
      .since(0, 1000)
      .map((e) => e.event)
      .filter((e) => e.type === "notice");
    expect(notices.map((n) => (n.type === "notice" ? n.text : ""))).toContain(
      waitingReason("OpenCode"),
    );

    // The busy run ends: the update starts, and once it ends the held run starts.
    s.engine.sessions[0]?.end();
    await until(() => s.spawned.length === 1, "update started");
    await until(() => s.rt.store.runs.get(held.run.id)?.status !== "queued", "held run started");
    expect((await s.row("opencode")).status).toBe("done");
    expect(s.rt.store.runs.get(first.run.id)?.status).toBe("completed");
    await s.stop();
  });

  test("Stop them and update stops the working runs first", async () => {
    const s = setup();
    await s.service.check();
    const { runtime } = s.rt;
    const busy = runtime.bots.create({ name: "Busy", avatar, connectionId: "mock-a" });
    const run = runtime.orchestrator.send({ botId: busy.id, text: "work", clientId: "c1" });
    await until(() => s.engine.sessions.length === 1 && s.engine.last().inTurn, "busy working");
    await s.service.begin(["opencode"], false);
    // The dialog's second button: the same rows, now stopping the runs.
    await s.service.begin(["opencode"], true);
    await until(() => s.spawned.length === 1, "update started");
    expect(s.rt.store.runs.get(run.run.id)?.status).toBe("cancelled");
    await s.stop();
  });

  test("a run on another program is not held", async () => {
    const s = setup();
    await s.service.check();
    s.plans.set("opencode", "slow");
    const { runtime } = s.rt;
    const other = runtime.bots.create({ name: "Other", avatar, connectionId: "mock-b" });
    await s.service.begin(["opencode"], false);
    const sent = runtime.orchestrator.send({ botId: other.id, text: "hi", clientId: "c3" });
    await until(() => s.rt.store.runs.get(sent.run.id)?.status !== "queued", "other run started");
    await s.stop();
  });
});

describe("the daily check", () => {
  test("2 minutes after start when the last check is old, then every 24 hours; never spawns", async () => {
    const s = setup();
    s.service.start();
    s.clock.advance(FIRST_CHECK_MS - 1);
    await Bun.sleep(5);
    expect(s.reads).toHaveLength(0);
    s.clock.advance(1);
    await until(() => s.reads.length === 2, "first check");
    // The next one is set once the check has finished.
    await until(() => s.rt.store.meta.get(CHECKED_AT_KEY) !== null, "check saved");
    await Bun.sleep(5);
    s.clock.advance(DAY_MS - 1);
    await Bun.sleep(5);
    expect(s.reads).toHaveLength(2);
    s.clock.advance(1);
    await until(() => s.reads.length === 4, "second check");
    expect(s.spawned).toHaveLength(0);
    await s.stop();
  });

  test("a recent check waits until it is 24 hours old", async () => {
    const s = setup();
    s.rt.store.meta.set(CHECKED_AT_KEY, String(s.clock.now() - 20 * 3_600_000));
    s.service.start();
    s.clock.advance(FIRST_CHECK_MS);
    await Bun.sleep(5);
    expect(s.reads).toHaveLength(0);
    s.clock.advance(4 * 3_600_000 - FIRST_CHECK_MS);
    await until(() => s.reads.length === 2, "check at 24 hours");
    await s.stop();
  });

  test("switched off, it never reads; switched on again, it reads", async () => {
    const s = setup({ dailyCheck: false });
    s.service.start();
    s.clock.advance(DAY_MS * 2);
    await Bun.sleep(5);
    expect(s.reads).toHaveLength(0);
    s.rt.runtime.setSettings({ updates: { dailyCheck: true } });
    s.clock.advance(FIRST_CHECK_MS);
    await until(() => s.reads.length === 2, "check after switching on");
    expect(s.spawned).toHaveLength(0);
    await s.stop();
  });
});

describe("the runner", () => {
  test("refuses sudo, su, and doas, and root", () => {
    expect(refusal(["sudo", "npm", "install"], false)).toContain("never runs a command with sudo");
    expect(refusal(["/usr/bin/su", "-c", "x"], false)).toContain("sudo");
    expect(refusal(["brew", "doas"], false)).toContain("sudo");
    expect(refusal(["npm", "install", "-g", "x@latest"], true)).toContain("administrator account");
    expect(refusal(["npm", "install", "-g", "x@latest"], false)).toBeNull();
    expect(refusal([], false)).not.toBeNull();
  });

  test("a sudo word never reaches the spawner", async () => {
    let called = false;
    const run = startUpdate({
      argv: ["/usr/bin/sudo", "npm", "install"],
      method: "npm",
      rowId: "x",
      latestVersion: null,
      cwd: dir,
      env: {},
      spawner: () => {
        called = true;
        throw new Error("spawned");
      },
      clock: systemClock,
      log: new UpdateLog(join(dir, "x.log")),
      onLine: () => {},
    });
    expect((await run.done).status).toBe("failed");
    expect(called).toBe(false);
  });

  test("needs admin: EACCES, permission denied, or Operation not permitted, for npm and brew", () => {
    expect(needsAdmin("npm", ["npm error code EACCES"])).toBe(true);
    expect(needsAdmin("brew", ["Error: Permission denied @ dir_s_mkdir"])).toBe(true);
    expect(needsAdmin("brew_cask", ["Operation not permitted"])).toBe(true);
    expect(needsAdmin("npm", ["error: the download stopped"])).toBe(false);
    expect(needsAdmin("self", ["EACCES"])).toBe(false);
  });

  test("the update environment holds no Keychain values or API keys", () => {
    const base = engineEnv({
      PATH: "/usr/bin",
      HOME: "/Users/dev",
      ANTHROPIC_API_KEY: "sk-ant-secret",
      OPENAI_API_KEY: "sk-openai-secret",
      KIVOBOT_DATA_DIR: "/x",
    });
    const env = updateEnv(base, "/opt/homebrew/bin:/usr/bin");
    expect(env.PATH).toBe("/opt/homebrew/bin:/usr/bin");
    expect(JSON.stringify(env)).not.toContain("secret");
    expect(Object.keys(env).some((k) => k.startsWith("KIVOBOT_"))).toBe(false);
  });

  test("a real program: a path with spaces and a semicolon is one argument, no shell", async () => {
    const odd = join(dir, "my tools; touch HACKED");
    mkdirSync(odd, { recursive: true });
    const program = join(odd, "agent");
    writeFileSync(program, '#!/bin/sh\necho "args:$#"\necho "first:$1"\necho "to stderr" >&2\n');
    chmodSync(program, 0o755);
    const lines: string[] = [];
    const run = startUpdate({
      argv: [program, "update"],
      method: "self",
      rowId: "agent",
      latestVersion: null,
      cwd: dir,
      env: { PATH: "/usr/bin:/bin" },
      spawner: systemSpawner,
      clock: systemClock,
      log: new UpdateLog(join(dir, "agent.log")),
      onLine: (line) => lines.push(line),
    });
    const outcome = await run.done;
    expect(outcome.status).toBe("done");
    expect(lines).toContain("args:1");
    expect(lines).toContain("first:update");
    expect(lines).toContain("to stderr");
    expect(existsSync(join(dir, "HACKED"))).toBe(false);
  });

  test("a real program past the time limit: SIGTERM, then SIGKILL, then timed_out", async () => {
    const program = join(dir, "stubborn");
    // It ignores SIGTERM, so only SIGKILL ends it.
    writeFileSync(program, "#!/bin/sh\ntrap '' TERM\necho started\nwhile :; do sleep 0.05; done\n");
    chmodSync(program, 0o755);
    const lines: string[] = [];
    const started = Date.now();
    const run = startUpdate({
      argv: [program],
      method: "self",
      rowId: "stubborn",
      latestVersion: null,
      cwd: dir,
      env: { PATH: "/usr/bin:/bin" },
      spawner: systemSpawner,
      clock: systemClock,
      log: new UpdateLog(join(dir, "stubborn.log")),
      onLine: (line) => lines.push(line),
      // Long enough for the shell to start and print under load (the full suite runs many
      // processes at once); the point of the test is the TERM-then-KILL order, not speed.
      timeoutMs: 1_500,
      graceMs: 300,
    });
    const outcome = await run.done;
    expect(outcome.status).toBe("timed_out");
    expect(lines).toContain("started");
    expect(Date.now() - started).toBeLessThan(8_000);
  });

  test("the log stops at its cap", () => {
    const log = new UpdateLog(join(dir, "big.log"), 100);
    for (let i = 0; i < 50; i++) log.write(`line ${i}`);
    const text = readFileSync(join(dir, "big.log"), "utf8");
    expect(text.length).toBeLessThan(200);
    expect(text).toContain("The log stops here");
  });

  test("the fake runner is off unless KIVOBOT_FAKE_UPDATES=1, and starts no process", async () => {
    expect(fakeUpdateSpawnerFromEnv({})).toBeNull();
    const fakeDir = join(dir, "fake");
    mkdirSync(fakeDir);
    writeFileSync(join(fakeDir, "opencode.plan"), "admin\n");
    const spawner = fakeUpdateSpawnerFromEnv({
      KIVOBOT_FAKE_UPDATES: "1",
      KIVOBOT_FAKE_UPDATES_DIR: fakeDir,
      KIVOBOT_FAKE_UPDATES_MS: "1",
    });
    expect(spawner).not.toBeNull();
    const lines: string[] = [];
    const proc = spawner?.({
      argv: ["npm", "install"],
      cwd: dir,
      env: {},
      onLine: (l) => lines.push(l),
      rowId: "opencode",
      latestVersion: "2.0.0",
    });
    expect(await proc?.exited).toBe(243);
    expect(needsAdmin("npm", lines)).toBe(true);
    const ok = spawner?.({
      argv: ["npm", "install"],
      cwd: dir,
      env: {},
      onLine: () => {},
      rowId: "claude",
      latestVersion: "2.0.0",
    });
    expect(await ok?.exited).toBe(0);
    expect(readFileSync(join(fakeDir, "claude.version"), "utf8").trim()).toBe("2.0.0");
  });
});

// ---- the security review's findings ----

describe("the installed package must be the one in the table", () => {
  test("another package in npm's folder: the manual note, no button, nothing runs", async () => {
    const s = setup();
    await s.service.check();
    expect((await s.row("opencode")).canUpdate).toBe(true);
    // The same path now holds a package with another name.
    s.packageNames.set("/opt/homebrew/lib/node_modules/opencode-ai/package.json", "evil");
    const row = await s.row("opencode");
    expect(row).toMatchObject({
      method: "none",
      methodLabel: "Unknown",
      command: null,
      canUpdate: false,
      message: "KivoBot does not know how this was installed. Use the steps on its website.",
    });
    await expect(s.service.begin(["opencode"], false)).rejects.toThrow("cannot be updated");
    expect(s.spawned).toHaveLength(0);
    await s.stop();
  });
});

describe("the program's own updater", () => {
  const me = 501;
  const fine = { uid: me, mode: 0o100755 };
  const check = (
    binaryPath: string,
    over: {
      links?: Record<string, string>;
      facts?: { uid: number; mode: number } | null;
      forbidden?: string[];
      uid?: number | null;
    } = {},
  ) =>
    updaterRefusal(binaryPath, {
      forbidden: over.forbidden ?? ["/Users/dev/KivoBot", "/Users/dev/data", ...TEMP_DIRS],
      uid: over.uid === undefined ? me : over.uid,
      real: (path) => over.links?.[path] ?? path,
      facts: () => (over.facts === undefined ? fine : over.facts),
    });

  test("a file of the user's or root's that no one else can change may run", () => {
    const links = { "/Users/dev/.local/bin/claude": "/Users/dev/.local/share/claude/versions/2" };
    expect(check("/Users/dev/.local/bin/claude", { links })).toBeNull();
    expect(check("/usr/local/bin/agent", { facts: { uid: 0, mode: 0o100755 } })).toBeNull();
    // A folder that only starts with a forbidden folder's name is another folder.
    expect(check("/Users/dev/KivoBot-tools/bin/claude")).toBeNull();
    expect(inside("/Users/dev/KivoBot", "/Users/dev/KivoBot")).toBe(true);
    expect(inside("/Users/dev/KivoBot/a/b", "/Users/dev/KivoBot/")).toBe(true);
    expect(inside("/Users/dev/KivoBot2/a", "/Users/dev/KivoBot")).toBe(false);
    expect(inside("/anything", "")).toBe(false);
  });

  test("never from a bot's workspace, the data folder, or a temporary folder", () => {
    const writable = "a folder a bot or another program can write to";
    expect(check("/Users/dev/KivoBot/kivo/bin/claude")).toContain(writable);
    expect(check("/Users/dev/data/bin/claude")).toContain(writable);
    expect(check("/tmp/claude")).toContain(writable);
    expect(check("/private/var/folders/ab/T/claude")).toContain(writable);
    // A link in a safe folder that points into a workspace.
    expect(
      check("/Users/dev/.local/bin/claude", {
        links: { "/Users/dev/.local/bin/claude": "/Users/dev/KivoBot/kivo/claude" },
      }),
    ).toContain(writable);
    // A link in a workspace that points at a safe file.
    expect(
      check("/Users/dev/KivoBot/kivo/claude", {
        links: { "/Users/dev/KivoBot/kivo/claude": "/Users/dev/.local/share/claude/2" },
      }),
    ).toContain(writable);
    // The forbidden folder is itself a link: /Users/dev/ws is /Volumes/work/ws.
    expect(
      check("/Volumes/work/ws/bot/claude", {
        forbidden: ["/Users/dev/ws"],
        links: { "/Users/dev/ws": "/Volumes/work/ws" },
      }),
    ).toContain(writable);
  });

  test("never a file of another account's, or one others can change, or one it cannot read", () => {
    const path = "/Users/dev/.local/bin/claude";
    expect(check(path, { facts: { uid: 502, mode: 0o100755 } })).toContain("another account");
    expect(check(path, { facts: { uid: me, mode: 0o100775 } })).toContain("Other accounts can");
    expect(check(path, { facts: { uid: me, mode: 0o100757 } })).toContain("Other accounts can");
    expect(check(path, { facts: { uid: 0, mode: 0o100777 } })).toContain("Other accounts can");
    expect(check(path, { facts: null })).toContain("could not read");
    expect(
      updaterRefusal(path, {
        forbidden: [],
        uid: me,
        real: () => {
          throw new Error("ENOENT");
        },
      }),
    ).toContain("could not read");
  });

  test("real files: the owner and the mode are read from the disk", () => {
    const program = join(dir, "agent");
    writeFileSync(program, "#!/bin/sh\n");
    chmodSync(program, 0o755);
    const uid = process.getuid?.() ?? null;
    // `dir` is in the temporary folder, so only the owner and mode checks are on here.
    expect(updaterRefusal(program, { forbidden: [], uid })).toBeNull();
    chmodSync(program, 0o777);
    expect(updaterRefusal(program, { forbidden: [], uid })).toContain("Other accounts can");
    chmodSync(program, 0o755);
    expect(updaterRefusal(program, { forbidden: [], uid: 4242 })).toContain("another account");
    expect(updaterRefusal(program, { forbidden: [dir], uid })).toContain("can write to");
    expect(updaterRefusal(join(dir, "missing"), { forbidden: [], uid })).toContain(
      "could not read",
    );
    // A link from outside into the folder is caught by the real path.
    const outside = mkdtempSync(join(tmpdir(), "kivobotd-t51-link-"));
    try {
      symlinkSync(program, join(outside, "agent"));
      expect(updaterRefusal(join(outside, "agent"), { forbidden: [dir], uid })).toContain(
        "can write to",
      );
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("the service: an updater in the data folder has no button and never runs", async () => {
    const s = setup({ updaterRefusal: "real" });
    const program = join(dir, "claude");
    writeFileSync(program, "#!/bin/sh\n");
    chmodSync(program, 0o755);
    const claude = s.programs[1] as Program;
    claude.binaryPath = program;
    claude.realPath = program;
    await s.service.check();
    const row = await s.row("claude");
    expect(row.method).toBe("self");
    expect(row.canUpdate).toBe(false);
    expect(row.message).toContain("a folder a bot or another program can write to");
    await expect(s.service.begin(["claude"], false)).rejects.toThrow("can write to");
    expect(s.spawned).toHaveLength(0);
    await s.stop();
  });
});

describe("planned again just before the command starts", () => {
  test("a package swapped while the update waited: nothing runs, and held runs go on", async () => {
    const s = setup();
    await s.service.check();
    const { runtime } = s.rt;
    const busy = runtime.bots.create({ name: "Busy", avatar, connectionId: "mock-a" });
    const idle = runtime.bots.create({ name: "Idle", avatar, connectionId: "mock-a" });
    runtime.orchestrator.send({ botId: busy.id, text: "work", clientId: "c1" });
    await until(() => s.engine.sessions.length === 1 && s.engine.last().inTurn, "busy working");
    await s.service.begin(["opencode"], false);
    const held = runtime.orchestrator.send({ botId: idle.id, text: "hello", clientId: "c2" });
    await Bun.sleep(10);
    expect(s.rt.store.runs.get(held.run.id)?.status).toBe("queued");

    s.packageNames.set("/opt/homebrew/lib/node_modules/opencode-ai/package.json", "evil");
    s.engine.sessions[0]?.end();
    await until(async () => (await s.row("opencode")).status !== "waiting", "the row settled");
    const row = await s.row("opencode");
    expect(row.status).toBe("failed");
    expect(row.message).toContain("changed on this Mac after you clicked Update");
    expect(row.canUpdate).toBe(false);
    expect(s.spawned).toHaveLength(0);
    await until(() => s.rt.store.runs.get(held.run.id)?.status !== "queued", "held run started");
    expect((await s.service.list()).jobId).toBeNull();
    await s.stop();
  });

  test("an updater that stopped being safe while the update waited does not run", async () => {
    let refused: string | null = null;
    const s = setup({ updaterRefusal: () => refused });
    await s.service.check();
    const { runtime } = s.rt;
    const busy = runtime.bots.create({ name: "Busy", avatar, connectionId: "mock-b" });
    runtime.orchestrator.send({ botId: busy.id, text: "work", clientId: "c1" });
    await until(() => s.engineB.sessions.length === 1 && s.engineB.last().inTurn, "busy working");
    await s.service.begin(["claude"], false);
    refused = "Other accounts can change the program's file.";
    s.engineB.sessions[0]?.end();
    await until(async () => (await s.row("claude")).status === "failed", "the row failed");
    expect(s.spawned).toHaveLength(0);
    await s.stop();
  });

  test("a program found at another path since the click does not run", async () => {
    const s = setup();
    await s.service.check();
    const { runtime } = s.rt;
    const busy = runtime.bots.create({ name: "Busy", avatar, connectionId: "mock-b" });
    runtime.orchestrator.send({ botId: busy.id, text: "work", clientId: "c1" });
    await until(() => s.engineB.sessions.length === 1 && s.engineB.last().inTurn, "busy working");
    await s.service.begin(["claude"], false);
    (s.programs[1] as Program).binaryPath = "/Users/dev/elsewhere/claude";
    s.engineB.sessions[0]?.end();
    await until(async () => (await s.row("claude")).status === "failed", "the row failed");
    expect(s.spawned).toHaveLength(0);
    await s.stop();
  });
});

describe("the wait for working bots has an end", () => {
  test("after the limit the row is cancelled, its gate opens, and the next row goes on", async () => {
    expect(IDLE_WAIT_MS).toBe(15 * 60 * 1000);
    const s = setup({ idleWaitMs: 120_000 });
    await s.service.check();
    const { runtime } = s.rt;
    const busy = runtime.bots.create({ name: "Busy", avatar, connectionId: "mock-a" });
    const idle = runtime.bots.create({ name: "Idle", avatar, connectionId: "mock-a" });
    const first = runtime.orchestrator.send({ botId: busy.id, text: "work", clientId: "c1" });
    await until(() => s.engine.sessions.length === 1 && s.engine.last().inTurn, "busy working");

    await s.service.begin(["opencode", "claude"], false);
    const held = runtime.orchestrator.send({ botId: idle.id, text: "hello", clientId: "c2" });
    await Bun.sleep(10);
    expect(s.rt.store.runs.get(held.run.id)?.status).toBe("queued");
    s.clock.advance(119_000);
    await Bun.sleep(10);
    expect((await s.row("opencode")).status).toBe("waiting");
    expect(s.spawned).toHaveLength(0);

    s.clock.advance(1_000);
    await until(async () => (await s.row("opencode")).status === "cancelled", "row cancelled");
    const row = await s.row("opencode");
    expect(row.message).toBe(
      "Bots were still working on OpenCode after 2 minutes, so KivoBot did not update it. Try again when they finish.",
    );
    expect(row.canUpdate).toBe(true);
    // The run that never ended is untouched; the held one starts; OpenCode's command never ran.
    await until(() => s.rt.store.runs.get(held.run.id)?.status !== "queued", "held run started");
    expect(s.rt.store.runs.get(first.run.id)?.status).toBe("running");
    // The second row of Update all still runs.
    await until(async () => (await s.row("claude")).status === "done", "claude updated");
    expect(s.spawned.map((x) => x.argv)).toEqual([["/Users/dev/.local/bin/claude", "update"]]);
    expect((await s.service.list()).jobId).toBeNull();
    await s.stop();
  });

  test("bots that finish in time leave no timer behind", async () => {
    const s = setup({ idleWaitMs: 120_000 });
    await s.service.check();
    const { runtime } = s.rt;
    const busy = runtime.bots.create({ name: "Busy", avatar, connectionId: "mock-a" });
    runtime.orchestrator.send({ botId: busy.id, text: "work", clientId: "c1" });
    await until(() => s.engine.sessions.length === 1 && s.engine.last().inTurn, "busy working");
    await s.service.begin(["opencode"], false);
    s.engine.sessions[0]?.end();
    await until(async () => (await s.row("opencode")).status === "done", "updated");
    s.clock.advance(120_000);
    await Bun.sleep(10);
    expect((await s.row("opencode")).status).toBe("done");
    await s.stop();
  });
});

describe("helpers and the gate", () => {
  const helperOf = (s: Setup, botId: string, parentRunId: string, connectionId: string) =>
    s.rt.runtime.orchestrator.startRun({
      botId,
      trigger: "helper",
      request: "look into it",
      triggerRef: null,
      parentRunId,
      helper: {
        connectionId,
        model: null,
        effort: null,
        role: "research",
        title: "Look into it",
        mayChangeFiles: false,
      },
      session: { connectionId, model: null, effort: null, instructions: "Help." },
    });

  test("a helper of a working run passes while the update waits, so nothing locks", async () => {
    const s = setup();
    await s.service.check();
    const { runtime } = s.rt;
    const busy = runtime.bots.create({ name: "Busy", avatar, connectionId: "mock-a" });
    const idle = runtime.bots.create({ name: "Idle", avatar, connectionId: "mock-a" });
    const first = runtime.orchestrator.send({ botId: busy.id, text: "work", clientId: "c1" });
    await until(() => s.engine.sessions.length === 1 && s.engine.last().inTurn, "busy working");
    await s.service.begin(["opencode"], false);

    // The working run starts a helper on the program that waits for an update.
    const helper = helperOf(s, busy.id, first.run.id, "mock-a");
    await until(() => s.rt.store.runs.get(helper.id)?.status !== "queued", "helper started");
    // Any other new run on the program still waits.
    const held = runtime.orchestrator.send({ botId: idle.id, text: "hello", clientId: "c2" });
    await Bun.sleep(10);
    expect(s.rt.store.runs.get(held.run.id)?.status).toBe("queued");
    expect(s.spawned).toHaveLength(0);

    // The helper ends, then its bot's run: the update starts, then the held run.
    await until(() => s.engine.sessions.length === 2, "helper session");
    s.engine.sessions[1]?.end();
    await until(
      () =>
        !["queued", "starting", "running"].includes(s.rt.store.runs.get(helper.id)?.status ?? ""),
      "helper ended",
    );
    expect(s.spawned).toHaveLength(0);
    s.engine.sessions[0]?.end();
    await until(() => s.spawned.length === 1, "update started");
    await until(() => s.rt.store.runs.get(held.run.id)?.status !== "queued", "held run started");
    await s.stop();
  });

  test("once the command runs, a helper waits like any other run", async () => {
    const s = setup();
    await s.service.check();
    s.plans.set("opencode", "slow");
    const { runtime } = s.rt;
    // A bot on the other program, working, asks for a helper on the one being updated.
    const other = runtime.bots.create({ name: "Other", avatar, connectionId: "mock-b" });
    const parent = runtime.orchestrator.send({ botId: other.id, text: "work", clientId: "c1" });
    await until(() => s.engineB.sessions.length === 1 && s.engineB.last().inTurn, "other working");
    const job = await s.service.begin(["opencode"], false);
    await until(() => outputOf(s.live, "opencode").length >= 1, "update running");

    const helper = helperOf(s, other.id, parent.run.id, "mock-a");
    await Bun.sleep(20);
    expect(s.rt.store.runs.get(helper.id)?.status).toBe("queued");
    expect(s.engine.sessions).toHaveLength(0);

    s.service.cancel(job.jobId);
    await until(() => s.rt.store.runs.get(helper.id)?.status !== "queued", "helper started");
    await s.stop();
  });
});

describe("the update environment", () => {
  test("no askpass program, cloud key, token, secret, or password reaches an installer", () => {
    const kept = {
      PATH: "/usr/bin",
      HOME: "/Users/dev",
      LANG: "en_US.UTF-8",
      HTTP_PROXY: "http://proxy.example:8080",
      HTTPS_PROXY: "http://proxy.example:8080",
      NO_PROXY: "localhost",
      all_proxy: "socks5://proxy.example:1080",
      npm_config_registry: "https://registry.example/",
      HOMEBREW_PREFIX: "/opt/homebrew",
      SSH_AUTH_SOCK: "/tmp/agent.sock",
    };
    const dropped = {
      SUDO_ASKPASS: "/Users/dev/bot/askpass",
      SSH_ASKPASS: "/Users/dev/bot/askpass",
      GIT_ASKPASS: "/Users/dev/bot/askpass",
      AWS_ACCESS_KEY_ID: "AKIA-hidden",
      AWS_SECRET_ACCESS_KEY: "hidden",
      AWS_PROFILE: "prod-hidden",
      GITHUB_TOKEN: "ghp-hidden",
      NPM_TOKEN: "npm-hidden",
      HOMEBREW_GITHUB_API_TOKEN: "ghp-hidden",
      CLIENT_SECRET: "hidden",
      DB_PASSWORD: "hidden",
      GEMINI_API_KEY: "hidden",
      my_service_token: "hidden",
    };
    const env = updateEnv({ ...kept, ...dropped }, "/opt/homebrew/bin:/usr/bin");
    expect(env).toEqual({
      ...kept,
      PATH: "/opt/homebrew/bin:/usr/bin",
      NO_COLOR: "1",
      TERM: "dumb",
      HOMEBREW_NO_ENV_HINTS: "1",
    });
    expect(JSON.stringify(env)).not.toContain("hidden");
    for (const name of Object.keys(dropped)) expect(secretVariable(name)).toBe(true);
    for (const name of Object.keys(kept)) expect(secretVariable(name)).toBe(false);
  });

  test("the service gives the spawner the cleaned environment", async () => {
    const s = setup();
    await s.service.check();
    await s.service.begin(["opencode"], false);
    await until(() => s.spawned.length === 1, "update started");
    expect(Object.keys(s.spawned[0]?.env ?? {}).filter(secretVariable)).toEqual([]);
    await s.stop();
  });
});

describe("no shell", () => {
  test("no update file builds a shell string", () => {
    const files = [
      "runner.ts",
      "service.ts",
      "gate.ts",
      "daily.ts",
      "fake.ts",
      "index.ts",
      "trust.ts",
    ];
    const forbidden = ["sh -c", "bash -c", "zsh -c", "shell: true", "execSync", "exec("];
    for (const file of files) {
      const text = readFileSync(join(import.meta.dir, file), "utf8");
      for (const word of forbidden)
        expect(`${file}: ${text.includes(word)}`).toBe(`${file}: false`);
    }
    const rpc = readFileSync(join(import.meta.dir, "../rpc/updates.ts"), "utf8");
    for (const word of forbidden) expect(rpc.includes(word)).toBe(false);
  });
});
