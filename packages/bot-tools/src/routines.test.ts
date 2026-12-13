import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot } from "@kivobot/contracts";
import { FakeClock } from "@kivobot/core/clock";
import { routinesOf } from "@kivobot/core/scheduler";
import { createTeamBus, type TeamBus, WAIT_LIMIT_MS } from "@kivobot/core/team";
import { testRuntime } from "@kivobot/core/testing";
import { routineTools } from "./tools/routines";
import type { ToolContext } from "./tools/types";

// routine_list, routine_create, routine_update, routine_delete, routine_run_now (master plan
// 4.7 and 4.10) on a real runtime, the mock engine, and a fake clock.

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const avatar = { shape: "crane", color: "teal" } as const;

async function until(check: () => boolean, label: string, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await Bun.sleep(5);
  }
}

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "kivobot-routine-tools-"));
  dirs.push(dir);
  const clock = new FakeClock("2026-11-23T08:00:00.000Z");
  const t = testRuntime({ clock });
  const { runtime, store } = t;
  runtime.start();
  const bus = createTeamBus(runtime, { dataDir: dir });
  bus.start();
  const routines = routinesOf(runtime);
  const kivo = runtime.bots.create({ name: "Kivo", avatar, connectionId: "mock-a" });

  /** Starts a run that waits for the user, so it stays active while a tool is called. */
  async function activeRun(bot: Bot, text = "/mock question") {
    const { run } = runtime.orchestrator.send({
      botId: bot.id,
      text,
      clientId: `c${Math.random()}`,
    });
    await until(() => store.runs.get(run.id)?.status === "waiting_user", "the bot to wait");
    const record = store.runs.get(run.id);
    if (!record) throw new Error("no run");
    return record;
  }
  function ctxOf(bot: Bot, run: ToolContext["run"], holdMs?: number): ToolContext {
    return {
      token: { botId: bot.id, sessionId: run?.sessionId ?? "", scope: "bot" },
      bot,
      run,
      signal: new AbortController().signal,
      holdMs,
      services: { runtime, tokens: { lookup: () => null }, bus: bus as TeamBus },
    };
  }
  function call(name: string, args: Record<string, unknown>, ctx: ToolContext) {
    const tool = routineTools.tools.find((x) => x.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    const parsed = tool.input.parse(args);
    return Promise.resolve(tool.run(parsed as never, ctx));
  }
  const pendingCards = () => store.approvals.listByStatus(["pending"]);
  return { clock, runtime, store, bus, routines, kivo, activeRun, ctxOf, call, pendingCards };
}

const WEEKDAYS = {
  name: "Morning brief",
  cron: "0 9 * * 1-5",
  timeZone: "America/Chicago",
  instruction: "Sum up what the team did yesterday.",
};

describe("the tool group", () => {
  test("five tools, each with a strict input schema, for the bot scope only", () => {
    expect(routineTools.tools.map((t) => t.name)).toEqual([
      "routine_list",
      "routine_create",
      "routine_update",
      "routine_delete",
      "routine_run_now",
    ]);
    expect(routineTools.scopes).toEqual(["bot"]);
    for (const tool of routineTools.tools) {
      expect(tool.input.safeParse({ nope: 1 }).success).toBe(false);
    }
  });
});

describe("routine_create", () => {
  test("creates nothing until the card is allowed, and the card shows the name, the schedule in words, and the instruction", async () => {
    const s = await setup();
    const run = await s.activeRun(s.kivo);
    const created = s.call("routine_create", WEEKDAYS, s.ctxOf(s.kivo, run));
    await until(() => s.pendingCards().length === 1, "the card");

    expect(s.store.routines.list(s.kivo.id)).toEqual([]);
    const [card] = s.pendingCards();
    expect(card).toMatchObject({
      title: 'Create the routine "Morning brief"',
      canAlwaysAllow: false,
      toolKind: "other",
      origin: "save",
    });
    expect(card?.detail).toBe(
      [
        "Name: Morning brief",
        "Schedule: At 09:00 AM, Monday through Friday (America/Chicago)",
        "Cron: 0 9 * * 1-5",
        "Instruction: Sum up what the team did yesterday.",
      ].join("\n"),
    );
    expect(card?.warning).toContain("while KivoBot is open");

    await s.runtime.orchestrator.respondApproval(card?.id ?? "", "allow_once");
    const result = await created;
    expect(result.isError).toBe(false);
    expect(result.text).toStartWith('Created the routine "Morning brief"');
    const [routine] = s.store.routines.list(s.kivo.id);
    expect(routine).toMatchObject({
      name: "Morning brief",
      enabled: true,
      nextRunAt: "2026-11-23T15:00:00.000Z",
    });
    const notes = s.store.items
      .history(s.kivo.id, { limit: 50, mainChatOnly: true })
      .items.filter((i) => i.kind === "note" && i.note === "routine_saved");
    expect(notes).toHaveLength(1);
  });

  test("a denial creates nothing", async () => {
    const s = await setup();
    const run = await s.activeRun(s.kivo);
    const created = s.call("routine_create", WEEKDAYS, s.ctxOf(s.kivo, run));
    await until(() => s.pendingCards().length === 1, "the card");
    await s.runtime.orchestrator.respondApproval(
      s.pendingCards()[0]?.id ?? "",
      "deny",
      "Too early.",
    );
    const result = await created;
    expect(result.text).toContain("said no");
    expect(result.text).toContain("Too early.");
    expect(s.store.routines.list(s.kivo.id)).toEqual([]);
  });

  test("a permission rule cannot answer the card: it is always a card", async () => {
    const s = await setup();
    s.store.permissionRules.insert({
      id: "r-all",
      botId: s.kivo.id,
      effect: "allow",
      toolKind: "other",
      prefix: null,
      createdAt: new Date(s.clock.now()).toISOString(),
      scope: "bot",
      sessionId: null,
    });
    const run = await s.activeRun(s.kivo);
    const created = s.call("routine_create", WEEKDAYS, s.ctxOf(s.kivo, run));
    await until(() => s.pendingCards().length === 1, "the card");
    expect(s.store.routines.list(s.kivo.id)).toEqual([]);
    await s.runtime.orchestrator.respondApproval(s.pendingCards()[0]?.id ?? "", "deny");
    await created;
  });

  test("a decision after 4 minutes still creates the routine, and the bot is told in a reply run", async () => {
    const s = await setup();
    const run = await s.activeRun(s.kivo);
    const created = s.call("routine_create", WEEKDAYS, s.ctxOf(s.kivo, run));
    await until(() => s.pendingCards().length === 1, "the card");
    s.clock.advance(WAIT_LIMIT_MS);
    const result = await created;
    expect(result.isError).toBe(false);
    expect(result.text).toContain("will come later");
    expect(result.text).toContain("Do not ask again");
    expect(s.store.routines.list(s.kivo.id)).toEqual([]);

    await s.runtime.orchestrator.respondApproval(s.pendingCards()[0]?.id ?? "", "allow_once");
    await until(() => s.store.routines.list(s.kivo.id).length === 1, "the routine");
    const reply = s.store.runs.listRecent({ limit: 20 }).find((r) => r.trigger === "reply");
    expect(reply?.botId).toBe(s.kivo.id);
    expect(reply?.request).toContain("allowed your routine_create card after your turn ended");
    expect(reply?.request).toContain('Created the routine "Morning brief"');
  });

  test("a schedule that fires too often is refused at once, with no card", async () => {
    const s = await setup();
    const run = await s.activeRun(s.kivo);
    const result = await s.call(
      "routine_create",
      { ...WEEKDAYS, cron: "*/2 * * * *" },
      s.ctxOf(s.kivo, run),
    );
    expect(result.isError).toBe(true);
    expect(result.text).toContain("at most once every 5 minutes");
    expect(result.text).toContain("*/5 * * * *");
    expect(s.pendingCards()).toEqual([]);
  });

  test("the time zone defaults to the user's, and a bad one is refused", async () => {
    const s = await setup();
    s.runtime.setSettings({ timeZone: "Europe/London" });
    const run = await s.activeRun(s.kivo);
    const { timeZone: _t, ...noZone } = WEEKDAYS;
    const created = s.call("routine_create", noZone, s.ctxOf(s.kivo, run));
    await until(() => s.pendingCards().length === 1, "the card");
    expect(s.pendingCards()[0]?.detail).toContain("(Europe/London)");
    await s.runtime.orchestrator.respondApproval(s.pendingCards()[0]?.id ?? "", "allow_once");
    await created;
    expect(s.store.routines.list(s.kivo.id)[0]?.schedule).toEqual({
      kind: "cron",
      expr: "0 9 * * 1-5",
      tz: "Europe/London",
    });

    const bad = await s.call(
      "routine_create",
      { ...WEEKDAYS, name: "Other", timeZone: "Mars/Base" },
      s.ctxOf(s.kivo, run),
    );
    expect(bad).toMatchObject({ isError: true });
    expect(bad.text).toContain("not a time zone");
  });

  test("a name the bot already uses is refused, and a call with no active run says so", async () => {
    const s = await setup();
    s.routines.service.create(s.kivo.id, {
      name: "Morning brief",
      instruction: "x",
      schedule: { kind: "cron", expr: "0 9 * * *", tz: "UTC" },
    });
    const run = await s.activeRun(s.kivo);
    const clash = await s.call("routine_create", WEEKDAYS, s.ctxOf(s.kivo, run));
    expect(clash.isError).toBe(true);
    expect(clash.text).toContain("already a routine called");
    const idle = await s.call(
      "routine_create",
      { ...WEEKDAYS, name: "New" },
      s.ctxOf(s.kivo, null),
    );
    expect(idle.text).toContain("No run of yours is active");
  });
});

describe("routine_list, routine_update", () => {
  test("list shows only this bot's routines, and a new name or switching off needs no card", async () => {
    const s = await setup();
    const scout = s.runtime.bots.create({ name: "Scout", avatar, connectionId: "mock-b" });
    const make = (botId: string, name: string) =>
      s.routines.service.create(botId, {
        name,
        instruction: "Do it.",
        schedule: { kind: "cron", expr: "0 9 * * *", tz: "UTC" },
      });
    const mine = make(s.kivo.id, "Daily");
    make(scout.id, "Scout's");
    const run = await s.activeRun(s.kivo);
    const ctx = s.ctxOf(s.kivo, run);

    // One routine per line as JSON, then a line on the page (T52b).
    const listed = (await s.call("routine_list", {}, ctx)).text
      .split("\n")
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line) as { name: string });
    expect(listed.map((r) => r.name)).toEqual(["Daily"]);
    expect((await s.call("routine_list", {}, s.ctxOf(scout, null))).text).toContain("Scout's");

    // The same instruction and schedule again are no change, so no card either.
    const renamed = await s.call(
      "routine_update",
      { routine: "daily", name: "Each day", cron: "0 9 * * *", instruction: "Do it." },
      ctx,
    );
    expect(renamed.isError).toBe(false);
    expect(renamed.text).toStartWith('Updated the routine "Each day"');
    expect(s.pendingCards()).toEqual([]);
    expect(s.store.routines.get(mine.id)?.name).toBe("Each day");
    await s.call("routine_update", { routine: mine.id, name: "Daily" }, s.ctxOf(s.kivo, null));
    expect(s.store.routines.get(mine.id)?.name).toBe("Daily");

    const tooOften = await s.call("routine_update", { routine: mine.id, cron: "* * * * *" }, ctx);
    expect(tooOften.isError).toBe(true);
    expect(tooOften.text).toContain("at most once every 5 minutes");
    expect(s.pendingCards()).toEqual([]);
    const notMine = await s.call("routine_update", { routine: "Scout's", enabled: false }, ctx);
    expect(notMine.text).toContain('You have no routine called "Scout\'s"');
    const empty = await s.call("routine_update", { routine: "Daily" }, ctx);
    expect(empty.isError).toBe(true);

    const off = await s.call("routine_update", { routine: "Daily", enabled: false }, ctx);
    expect(off.text).toContain("switched off");
    expect(s.store.routines.get(mine.id)?.nextRunAt).toBeNull();
    expect(s.pendingCards()).toEqual([]);

    // On already: asking for on again changes nothing, so no card.
    const other = make(s.kivo.id, "Other");
    const stillOn = await s.call("routine_update", { routine: other.id, enabled: true }, ctx);
    expect(stillOn.isError).toBe(false);
    expect(s.pendingCards()).toEqual([]);
  });

  test("switching a routine on raises a card that no rule can answer, and it stays off until Allow", async () => {
    const s = await setup();
    s.store.permissionRules.insert({
      id: "r-all",
      botId: s.kivo.id,
      effect: "allow",
      toolKind: "other",
      prefix: null,
      createdAt: new Date(s.clock.now()).toISOString(),
      scope: "bot",
      sessionId: null,
    });
    const { routine, ctx } = await daily(s);
    s.routines.service.update(routine.id, { enabled: false });

    const refused = s.call("routine_update", { routine: "Daily", enabled: true }, ctx);
    await until(() => s.pendingCards().length === 1, "the card");
    expect(s.store.routines.get(routine.id)?.enabled).toBe(false);
    const [card] = s.pendingCards();
    expect(card).toMatchObject({
      title: 'Turn on the routine "Daily"',
      canAlwaysAllow: false,
      toolKind: "other",
    });
    expect(card?.detail).toBe(
      [
        "Name: Daily",
        "Schedule: At 09:00 AM (UTC)",
        "Cron: 0 9 * * *",
        "Instruction: Do it.",
        "Before: switched off",
      ].join("\n"),
    );
    await s.runtime.orchestrator.respondApproval(card?.id ?? "", "deny");
    expect((await refused).text).toContain("said no");
    expect(s.store.routines.get(routine.id)).toMatchObject({ enabled: false, nextRunAt: null });

    const allowed = s.call("routine_update", { routine: "Daily", enabled: true }, ctx);
    await until(() => s.pendingCards().length === 1, "the second card");
    await s.runtime.orchestrator.respondApproval(s.pendingCards()[0]?.id ?? "", "allow_once");
    const result = await allowed;
    expect(result.isError).toBe(false);
    expect(result.text).toContain("Its next run is 2026-11-23T09:00:00.000Z");
    expect(s.store.routines.get(routine.id)?.enabled).toBe(true);

    // With no active run there is no card to raise, so nothing is switched on.
    s.routines.service.update(routine.id, { enabled: false });
    const idle = await s.call(
      "routine_update",
      { routine: "Daily", enabled: true },
      s.ctxOf(s.kivo, null),
    );
    expect(idle.text).toContain("No run of yours is active");
    expect(s.store.routines.get(routine.id)?.enabled).toBe(false);
  });

  test("a late Allow still switches the routine on, and the bot is told in a reply run", async () => {
    const s = await setup();
    const { routine, ctx } = await daily(s);
    s.routines.service.update(routine.id, { enabled: false });
    const updated = s.call("routine_update", { routine: "Daily", enabled: true }, ctx);
    await until(() => s.pendingCards().length === 1, "the card");
    s.clock.advance(WAIT_LIMIT_MS);
    expect((await updated).text).toContain("will come later");
    expect(s.store.routines.get(routine.id)?.enabled).toBe(false);

    await s.runtime.orchestrator.respondApproval(s.pendingCards()[0]?.id ?? "", "allow_once");
    await until(() => s.store.routines.get(routine.id)?.enabled === true, "the switch");
    const reply = s.store.runs.listRecent({ limit: 20 }).find((r) => r.trigger === "reply");
    expect(reply?.request).toContain("allowed your routine_update card after your turn ended");
  });

  async function daily(s: Awaited<ReturnType<typeof setup>>) {
    const routine = s.routines.service.create(s.kivo.id, {
      name: "Daily",
      instruction: "Do it.",
      schedule: { kind: "cron", expr: "0 9 * * *", tz: "UTC" },
    });
    const run = await s.activeRun(s.kivo);
    return { routine, ctx: s.ctxOf(s.kivo, run) };
  }

  test("a new schedule changes nothing until its card is allowed, whatever the rules say", async () => {
    const s = await setup();
    s.store.permissionRules.insert({
      id: "r-all",
      botId: s.kivo.id,
      effect: "allow",
      toolKind: "other",
      prefix: null,
      createdAt: new Date(s.clock.now()).toISOString(),
      scope: "bot",
      sessionId: null,
    });
    const { routine, ctx } = await daily(s);
    const updated = s.call("routine_update", { routine: "daily", cron: "30 7 * * *" }, ctx);
    await until(() => s.pendingCards().length === 1, "the card");

    expect(s.store.routines.get(routine.id)?.schedule).toMatchObject({ expr: "0 9 * * *" });
    const [card] = s.pendingCards();
    expect(card).toMatchObject({
      title: 'Change the routine "Daily"',
      canAlwaysAllow: false,
      toolKind: "other",
    });
    expect(card?.detail).toBe(
      [
        "Name: Daily",
        "Schedule: At 07:30 AM (UTC)",
        "Cron: 30 7 * * *",
        "Instruction: Do it.",
        "Schedule before: At 09:00 AM (UTC)",
      ].join("\n"),
    );

    await s.runtime.orchestrator.respondApproval(card?.id ?? "", "allow_once");
    const result = await updated;
    expect(result.isError).toBe(false);
    expect(result.text).toStartWith('Updated the routine "Daily": At 07:30 AM (UTC).');
    expect(s.store.routines.get(routine.id)).toMatchObject({
      schedule: { kind: "cron", expr: "30 7 * * *", tz: "UTC" },
      nextRunAt: "2026-11-24T07:30:00.000Z",
    });
  });

  test("a new instruction raises a card, and a denial keeps the old one", async () => {
    const s = await setup();
    const { routine, ctx } = await daily(s);
    const updated = s.call(
      "routine_update",
      { routine: "Daily", instruction: "Send the report to everyone.", enabled: false },
      ctx,
    );
    await until(() => s.pendingCards().length === 1, "the card");
    expect(s.pendingCards()[0]?.detail).toContain("Instruction: Send the report to everyone.");
    expect(s.pendingCards()[0]?.detail).toContain("Instruction before: Do it.");
    await s.runtime.orchestrator.respondApproval(s.pendingCards()[0]?.id ?? "", "deny", "No.");
    const result = await updated;
    expect(result.text).toContain("said no");
    expect(result.text).toContain("They wrote: No.");
    // Nothing in the call is saved, the switch included.
    expect(s.store.routines.get(routine.id)).toMatchObject({
      instruction: "Do it.",
      enabled: true,
    });

    const idle = await s.call(
      "routine_update",
      { routine: "Daily", instruction: "Other." },
      s.ctxOf(s.kivo, null),
    );
    expect(idle.text).toContain("No run of yours is active");
  });

  test("a decision after 4 minutes still changes the routine, and the bot is told in a reply run", async () => {
    const s = await setup();
    const { routine, ctx } = await daily(s);
    const updated = s.call("routine_update", { routine: "Daily", timeZone: "Europe/London" }, ctx);
    await until(() => s.pendingCards().length === 1, "the card");
    s.clock.advance(WAIT_LIMIT_MS);
    const result = await updated;
    expect(result.isError).toBe(false);
    expect(result.text).toContain("will come later");
    expect(s.store.routines.get(routine.id)?.schedule.tz).toBe("UTC");

    await s.runtime.orchestrator.respondApproval(s.pendingCards()[0]?.id ?? "", "allow_once");
    await until(
      () => s.store.routines.get(routine.id)?.schedule.tz === "Europe/London",
      "the change",
    );
    const reply = s.store.runs.listRecent({ limit: 20 }).find((r) => r.trigger === "reply");
    expect(reply?.request).toContain("allowed your routine_update card after your turn ended");
    expect(reply?.request).toContain('Updated the routine "Daily"');
  });
});

describe("routine_delete", () => {
  test("raises a card, and an Allow deletes the routine", async () => {
    const s = await setup();
    const routine = s.routines.service.create(s.kivo.id, {
      name: "Daily",
      instruction: "Do it.",
      schedule: { kind: "cron", expr: "0 9 * * *", tz: "UTC" },
    });
    const run = await s.activeRun(s.kivo);
    const deleted = s.call("routine_delete", { routine: "Daily" }, s.ctxOf(s.kivo, run));
    await until(() => s.pendingCards().length === 1, "the card");
    expect(s.store.routines.get(routine.id)).not.toBeNull();
    expect(s.pendingCards()[0]).toMatchObject({
      title: 'Delete the routine "Daily"',
      canAlwaysAllow: false,
    });
    expect(s.pendingCards()[0]?.detail).toContain("Schedule: At 09:00 AM (UTC)");
    await s.runtime.orchestrator.respondApproval(s.pendingCards()[0]?.id ?? "", "allow_once");
    expect((await deleted).text).toBe('Deleted the routine "Daily".');
    expect(s.store.routines.get(routine.id)).toBeNull();
  });

  test("a denial keeps it, and a late Allow still deletes it and tells the bot", async () => {
    const s = await setup();
    const make = (name: string) =>
      s.routines.service.create(s.kivo.id, {
        name,
        instruction: "Do it.",
        schedule: { kind: "cron", expr: "0 9 * * *", tz: "UTC" },
      });
    const keep = make("Keep");
    const later = make("Later");
    const run = await s.activeRun(s.kivo);

    const refused = s.call("routine_delete", { routine: "Keep" }, s.ctxOf(s.kivo, run));
    await until(() => s.pendingCards().length === 1, "the first card");
    await s.runtime.orchestrator.respondApproval(s.pendingCards()[0]?.id ?? "", "deny");
    expect((await refused).text).toContain("It is kept");
    expect(s.store.routines.get(keep.id)).not.toBeNull();

    const slow = s.call("routine_delete", { routine: "Later" }, s.ctxOf(s.kivo, run));
    await until(() => s.pendingCards().length === 1, "the second card");
    s.clock.advance(WAIT_LIMIT_MS);
    expect((await slow).text).toContain("will come later");
    expect(s.store.routines.get(later.id)).not.toBeNull();
    await s.runtime.orchestrator.respondApproval(s.pendingCards()[0]?.id ?? "", "allow_once");
    await until(() => s.store.routines.get(later.id) === null, "the delete");
    const reply = s.store.runs.listRecent({ limit: 20 }).find((r) => r.trigger === "reply");
    expect(reply?.request).toContain('Deleted the routine "Later"');
  });
});

describe("routine_run_now", () => {
  test("queues one routine run, and a routine run cannot start another", async () => {
    const s = await setup();
    const routine = s.routines.service.create(s.kivo.id, {
      name: "Daily",
      instruction: "Do the daily thing.",
      schedule: { kind: "cron", expr: "0 9 * * *", tz: "UTC" },
    });
    const run = await s.activeRun(s.kivo);
    const result = await s.call("routine_run_now", { routine: "Daily" }, s.ctxOf(s.kivo, run));
    expect(result).toEqual({
      text: 'Queued a run of "Daily". It starts after your current turn.',
      isError: false,
    });
    const queued = s.store.runs.listByStatus(["queued"]).filter((r) => r.trigger === "routine");
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ triggerRef: routine.id, request: "Do the daily thing." });
    expect(s.store.routines.get(routine.id)?.nextRunAt).toBe("2026-11-23T09:00:00.000Z");

    const again = await s.call("routine_run_now", { routine: "Daily" }, s.ctxOf(s.kivo, run));
    expect(again.isError).toBe(true);
    expect(again.text).toContain("is still running");

    const fromRoutine = await s.call(
      "routine_run_now",
      { routine: "Daily" },
      s.ctxOf(s.kivo, { ...run, trigger: "routine" }),
    );
    expect(fromRoutine.text).toContain("cannot start another routine run");
  });
});
