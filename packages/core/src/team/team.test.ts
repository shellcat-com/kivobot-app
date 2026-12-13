import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot, Item } from "@kivobot/contracts";
import type { ScriptedSession } from "../runs";
import { avatar, type Harness, harness } from "../runs/test-harness";
import { createTeamBus, laterNote, MAX_ASKS_PER_RUN, type TeamBus, WAIT_LIMIT_MS } from ".";

// Master plan 4.7 and 4.9 on the scripted engine and a fake clock.

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(settings: Parameters<typeof harness>[0] = {}): {
  h: Harness;
  bus: TeamBus;
} {
  const dir = mkdtempSync(join(tmpdir(), "kivobot-team-"));
  dirs.push(dir);
  const h = harness(settings);
  const bus = createTeamBus(h.runtime, { dataDir: dir });
  bus.start();
  return { h, bus };
}

function sessionOf(h: Harness, bot: Bot): ScriptedSession {
  const session = [...h.engine.sessions, ...h.engineB.sessions]
    .filter((s) => s.ctx.botId === bot.id)
    .at(-1);
  if (!session) throw new Error(`no session for ${bot.name}`);
  return session;
}

function reply(session: ScriptedSession, text: string): void {
  session.emit({ type: "text_done", text });
  session.end();
}

async function running(h: Harness, botId: string, trigger?: string): Promise<string> {
  let id = "";
  await h.until(() => {
    const run = h.store.runs
      .listByStatus(["running"])
      .find((r) => r.botId === botId && (trigger === undefined || r.trigger === trigger));
    id = run?.id ?? "";
    return id !== "";
  }, `a running run of ${botId}`);
  return id;
}

function notes(h: Harness, botId: string): Array<Extract<Item, { kind: "note" }>> {
  return h.chat(botId).filter((i): i is Extract<Item, { kind: "note" }> => i.kind === "note");
}

function runsOf(h: Harness, botId: string, trigger: string) {
  return h.store.runs
    .listRecent({ limit: 100 })
    .filter((r) => r.botId === botId && r.trigger === trigger);
}

describe("team_ask (master plan 4.9)", () => {
  test("a reply in time comes back in the call, and the waiting run holds no slot", async () => {
    const { h, bus } = setup({ settings: { maxConcurrentRuns: 1 } });
    const scout = h.newBot("Scout");
    const run = h.send("ask Scout").run;
    await h.until(() => h.status(run.id) === "running");

    const asked = bus.team.ask(
      { botId: h.bot.id, runId: run.id },
      { bot: "scout", message: "What is new?", wait: true },
    );
    // The cap is 1 and Kivo's run is still active: Scout starts only because Kivo waits.
    const peerId = await running(h, scout.id, "peer");
    const peer = sessionOf(h, scout);
    expect(peer.turns[0]?.text).toBe("What is new?");
    expect(peer.turns[0]?.context).toContain("Kivo sent this with team_ask");
    reply(peer, "Two new papers.");

    expect(await asked).toEqual({ text: "Two new papers.", isError: false });
    expect(h.status(peerId)).toBe("completed");
    const [message] = h.store.teamMessages.listForBot(h.bot.id, 10);
    expect(message).toMatchObject({
      fromBotId: h.bot.id,
      toBotId: scout.id,
      status: "answered",
      reply: "Two new papers.",
      repliedLate: false,
      fromRunId: run.id,
      toRunId: peerId,
      depth: 1,
    });
    expect(notes(h, h.bot.id).map((n) => n.note)).toEqual(["peer_request_out", "peer_reply"]);
    expect(notes(h, scout.id).map((n) => [n.note, n.text])).toEqual([
      ["peer_request_in", "Kivo asked: What is new?"],
    ]);
    expect(bus.team.exchanges(scout.id)[0]).toMatchObject({ status: "answered" });
    expect(runsOf(h, h.bot.id, "reply")).toEqual([]);
  });

  test("no reply in 4 minutes returns the later note, and the late reply arrives as a reply run", async () => {
    const { h, bus } = setup();
    const scout = h.newBot("Scout");
    const run = h.send("ask Scout").run;
    await h.until(() => h.status(run.id) === "running");

    const asked = bus.team.ask(
      { botId: h.bot.id, runId: run.id },
      { bot: "Scout", message: "Summarise the thread.", wait: true },
    );
    await running(h, scout.id, "peer");
    h.clock.advance(WAIT_LIMIT_MS);
    expect(await asked).toEqual({ text: laterNote("Scout's reply"), isError: false });
    expect(runsOf(h, h.bot.id, "reply")).toEqual([]);

    reply(sessionOf(h, scout), "Here is the summary.");
    await h.until(() => runsOf(h, h.bot.id, "reply").length === 1, "a reply run");
    const [late] = runsOf(h, h.bot.id, "reply");
    expect(late?.request).toContain("Summarise the thread.");
    expect(late?.request).toContain("Here is the summary.");
    const [message] = h.store.teamMessages.listForBot(h.bot.id, 10);
    expect(message).toMatchObject({ status: "answered", repliedLate: true });
    expect(late?.triggerRef).toBe(message?.id ?? "");

    // The reply run starts after Kivo's first run ends, with a line in its context block.
    reply(sessionOf(h, h.bot), "ok");
    await h.until(() => h.status(late?.id ?? "") === "running", "the reply run");
    expect(sessionOf(h, h.bot).turns.at(-1)?.context).toContain("Scout's late reply");
  });

  test("when the user stopped the asking run, the late reply is a note and starts no run", async () => {
    const { h, bus } = setup();
    const scout = h.newBot("Scout");
    const run = h.send("ask Scout").run;
    await h.until(() => h.status(run.id) === "running");
    const asked = bus.team.ask(
      { botId: h.bot.id, runId: run.id },
      { bot: "Scout", message: "Find the numbers.", wait: true },
    );
    await running(h, scout.id, "peer");
    h.runtime.orchestrator.stopRun(run.id);
    // The hold ends with the run, well before 4 minutes.
    expect(await asked).toEqual({ text: laterNote("Scout's reply"), isError: false });
    expect(h.status(run.id)).toBe("cancelled");

    reply(sessionOf(h, scout), "Line one.\nLine two.\n\nLine three.\nLine four.\nLine five.");
    await h.until(
      () => h.store.teamMessages.listForBot(h.bot.id, 10)[0]?.status === "answered",
      "the reply recorded",
    );
    await h.flush();
    expect(runsOf(h, h.bot.id, "reply")).toEqual([]);
    const note = notes(h, h.bot.id).find((n) => n.note === "peer_reply");
    expect(note?.text).toBe(
      "Scout replied after the run was stopped, so nothing new was started:\nLine one.\nLine two.\nLine three.\nLine four.",
    );
    expect(h.store.teamMessages.listForBot(h.bot.id, 10)[0]).toMatchObject({
      repliedLate: true,
      reply: "Line one.\nLine two.\n\nLine three.\nLine four.\nLine five.",
    });
  });

  test("B cannot ask A back while A waits on B", async () => {
    const { h, bus } = setup();
    const scout = h.newBot("Scout");
    const run = h.send("ask Scout").run;
    await h.until(() => h.status(run.id) === "running");
    void bus.team.ask(
      { botId: h.bot.id, runId: run.id },
      { bot: "Scout", message: "Help", wait: false },
    );
    const peerId = await running(h, scout.id, "peer");
    const before = h.store.runs.listRecent({ limit: 100 }).length;

    const back = await bus.team.ask(
      { botId: scout.id, runId: peerId },
      { bot: "Kivo", message: "What do you mean?", wait: true },
    );
    expect(back.isError).toBe(true);
    expect(back.text).toContain("Kivo is waiting for your answer");
    expect(h.store.runs.listRecent({ limit: 100 }).length).toBe(before);
  });

  test("a chain of four bots is refused at the fourth", async () => {
    const { h, bus } = setup({ settings: { maxConcurrentRuns: 6 } });
    const b = h.newBot("Bea");
    const c = h.newBot("Cal");
    h.newBot("Dot");
    const a = h.send("start").run;
    await h.until(() => h.status(a.id) === "running");

    await bus.team.ask({ botId: h.bot.id, runId: a.id }, { bot: "Bea", message: "1", wait: false });
    const bRun = await running(h, b.id, "peer");
    const second = await bus.team.ask(
      { botId: b.id, runId: bRun },
      { bot: "Cal", message: "2", wait: false },
    );
    expect(second.isError).toBe(false);
    const cRun = await running(h, c.id, "peer");

    const third = await bus.team.ask(
      { botId: c.id, runId: cRun },
      { bot: "Dot", message: "3", wait: false },
    );
    expect(third.isError).toBe(true);
    expect(third.text).toContain("at most 3");
    expect(h.store.teamMessages.listForBot(c.id, 10).filter((m) => m.fromBotId === c.id)).toEqual(
      [],
    );
  });

  test("with canAskTeam off, team_ask is refused before anything is queued", async () => {
    const { h, bus } = setup();
    const scout = h.newBot("Scout");
    h.runtime.bots.update({ id: h.bot.id, canAskTeam: false });
    const run = h.send("ask Scout").run;
    await h.until(() => h.status(run.id) === "running");

    const result = await bus.team.ask(
      { botId: h.bot.id, runId: run.id },
      { bot: "Scout", message: "Hi", wait: true },
    );
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Asking other bots is switched off for you");
    expect(h.store.teamMessages.listForBot(h.bot.id, 10)).toEqual([]);
    expect(runsOf(h, scout.id, "peer")).toEqual([]);
  });

  test("with wait false, A asks B and C at once and both replies arrive later", async () => {
    const { h, bus } = setup({ settings: { maxConcurrentRuns: 6 } });
    const b = h.newBot("Bea");
    const c = h.newBot("Cal");
    const run = h.send("split the work").run;
    await h.until(() => h.status(run.id) === "running");
    const caller = { botId: h.bot.id, runId: run.id };

    const one = await bus.team.ask(caller, { bot: "Bea", message: "Part 1", wait: false });
    const two = await bus.team.ask(caller, { bot: "Cal", message: "Part 2", wait: false });
    expect(one.text).toStartWith("Sent to Bea.");
    expect(two.text).toStartWith("Sent to Cal.");
    expect(h.status(run.id)).toBe("running");

    await running(h, b.id, "peer");
    await running(h, c.id, "peer");
    reply(sessionOf(h, b), "Part 1 done");
    reply(sessionOf(h, c), "Part 2 done");
    await h.until(() => runsOf(h, h.bot.id, "reply").length === 2, "two reply runs");
    const texts = runsOf(h, h.bot.id, "reply").map((r) => r.request);
    expect(texts.some((t) => t.includes("Part 1 done"))).toBe(true);
    expect(texts.some((t) => t.includes("Part 2 done"))).toBe(true);
  });

  test(`one run sends at most ${MAX_ASKS_PER_RUN} asks`, async () => {
    const { h, bus } = setup({ settings: { maxConcurrentRuns: 6 } });
    h.newBot("Bea");
    const run = h.send("go").run;
    await h.until(() => h.status(run.id) === "running");
    const caller = { botId: h.bot.id, runId: run.id };
    for (let i = 0; i < MAX_ASKS_PER_RUN; i++) {
      expect(
        (await bus.team.ask(caller, { bot: "Bea", message: `n${i}`, wait: false })).isError,
      ).toBe(false);
    }
    const sixth = await bus.team.ask(caller, { bot: "Bea", message: "n6", wait: false });
    expect(sixth.isError).toBe(true);
    expect(sixth.text).toContain("5 asks");
  });

  test("an unknown bot and the bot itself are refused", async () => {
    const { h, bus } = setup();
    const run = h.send("go").run;
    await h.until(() => h.status(run.id) === "running");
    const caller = { botId: h.bot.id, runId: run.id };
    expect(
      (await bus.team.ask(caller, { bot: "Nobody", message: "x", wait: true })).text,
    ).toContain("team_list");
    expect((await bus.team.ask(caller, { bot: "Kivo", message: "x", wait: true })).text).toBe(
      "That is you. Pick another bot.",
    );
  });

  test("team_list leaves out the bot itself and hidden bots", () => {
    const { h, bus } = setup();
    h.newBot("Scout");
    const hidden = h.newBot("Ghost");
    h.runtime.bots.update({ id: hidden.id, hidden: true, job: "secret" });
    expect(bus.team.list(h.bot.id).map((m) => m.name)).toEqual(["Scout"]);
  });
});

describe("team_create_bot", () => {
  function primary(h: Harness): Bot {
    return h.runtime.bots.create({
      name: "Lead",
      avatar,
      connectionId: "mock-a",
      isPrimary: true,
    });
  }

  test("a bot that is not primary is refused", async () => {
    const { h, bus } = setup();
    const run = h.send("go").run;
    await h.until(() => h.status(run.id) === "running");
    const result = await bus.team.createBot(
      { botId: h.bot.id, runId: run.id },
      { name: "Writer", job: "Writes drafts" },
    );
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Only the primary bot");
    expect(h.store.approvals.listByStatus(["pending"])).toEqual([]);
  });

  test("the primary bot raises a card, and nothing is created until it is allowed", async () => {
    const { h, bus } = setup();
    const lead = primary(h);
    const run = h.send("make a writer", { botId: lead.id }).run;
    await h.until(() => h.status(run.id) === "running");
    const count = h.store.bots.list().length;

    const created = bus.team.createBot(
      { botId: lead.id, runId: run.id },
      { name: "Writer", job: "Writes drafts" },
    );
    await h.until(() => h.store.approvals.listByStatus(["pending"]).length === 1, "a card");
    expect(h.status(run.id)).toBe("waiting_approval");
    expect(h.store.bots.list().length).toBe(count);
    const [card] = h.store.approvals.listByStatus(["pending"]);
    expect(card?.canAlwaysAllow).toBe(false);
    expect(card?.origin).toBe("save");

    await h.runtime.orchestrator.respondApproval(card?.id ?? "", "allow_once");
    const result = await created;
    expect(result.isError).toBe(false);
    expect(result.text).toStartWith("Created Writer.");
    const writer = h.store.bots.list().find((b) => b.name === "Writer");
    expect(writer).toMatchObject({
      job: "Writes drafts",
      connectionId: "mock-a",
      isPrimary: false,
    });
    const used = h.store.bots.list().filter((b) => b.id !== writer?.id);
    expect(used.some((b) => b.avatar.shape === writer?.avatar.shape)).toBe(false);
    expect(used.some((b) => b.avatar.color === writer?.avatar.color)).toBe(false);
    expect(notes(h, lead.id).map((n) => n.note)).toContain("bot_created");
  });

  test("a permission rule cannot answer the create card: it is always a card", async () => {
    const { h, bus } = setup();
    const lead = primary(h);
    h.store.permissionRules.insert({
      id: "r-all",
      botId: lead.id,
      effect: "allow",
      toolKind: "other",
      prefix: null,
      createdAt: new Date(h.clock.now()).toISOString(),
      scope: "bot",
      sessionId: null,
    });
    const run = h.send("make a writer", { botId: lead.id }).run;
    await h.until(() => h.status(run.id) === "running");
    const created = bus.team.createBot(
      { botId: lead.id, runId: run.id },
      { name: "Writer", job: "Writes drafts" },
    );
    await h.until(() => h.store.approvals.listByStatus(["pending"]).length === 1, "a card");
    expect(h.store.bots.list().some((b) => b.name === "Writer")).toBe(false);
    const [card] = h.store.approvals.listByStatus(["pending"]);
    await h.runtime.orchestrator.respondApproval(card?.id ?? "", "deny");
    expect((await created).text).toContain("said no");
    expect(h.store.bots.list().some((b) => b.name === "Writer")).toBe(false);
  });

  test("a late Allow still creates the bot and tells the primary bot in a reply run", async () => {
    const { h, bus } = setup();
    const lead = primary(h);
    const run = h.send("make a writer", { botId: lead.id }).run;
    await h.until(() => h.status(run.id) === "running");
    const created = bus.team.createBot(
      { botId: lead.id, runId: run.id },
      { name: "Writer", job: "Writes drafts" },
    );
    await h.until(() => h.store.approvals.listByStatus(["pending"]).length === 1, "a card");
    h.clock.advance(WAIT_LIMIT_MS);
    expect((await created).text).toContain("will come later");
    expect(h.status(run.id)).toBe("running");
    expect(h.store.bots.list().some((b) => b.name === "Writer")).toBe(false);

    const [card] = h.store.approvals.listByStatus(["pending"]);
    await h.runtime.orchestrator.respondApproval(card?.id ?? "", "allow_once");
    await h.until(() => runsOf(h, lead.id, "reply").length === 1, "a reply run");
    expect(h.store.bots.list().some((b) => b.name === "Writer")).toBe(true);
    expect(runsOf(h, lead.id, "reply")[0]?.request).toContain("The user allowed your new bot.");
  });
});

describe("ask_user and notify_user (master plan 4.7)", () => {
  test("an answer in time returns in the call", async () => {
    const { h, bus } = setup();
    const run = h.send("go").run;
    await h.until(() => h.status(run.id) === "running");
    const asked = bus.user.ask(
      { botId: h.bot.id, runId: run.id },
      { questions: [{ text: "Which city?", options: ["Paris", "Rome"], multi: false }] },
    );
    await h.until(() => h.store.questions.listByStatus(["pending"]).length === 1, "a card");
    expect(h.status(run.id)).toBe("waiting_user");
    const [card] = h.store.questions.listByStatus(["pending"]);
    await h.runtime.orchestrator.answerQuestion(card?.id ?? "", { q1: ["Rome"] });
    expect(await asked).toEqual({ text: "Question: Which city?\nAnswer: Rome", isError: false });
    expect(h.status(run.id)).toBe("running");
  });

  test("with a fake clock: the later note at 4 minutes, then one reply run with the question and answer", async () => {
    const { h, bus } = setup();
    const run = h.send("go").run;
    await h.until(() => h.status(run.id) === "running");
    const asked = bus.user.ask(
      { botId: h.bot.id, runId: run.id },
      { questions: [{ text: "Ship it today?", options: ["Yes", "No"], multi: false }] },
    );
    await h.until(() => h.store.questions.listByStatus(["pending"]).length === 1, "a card");
    h.clock.advance(WAIT_LIMIT_MS - 1);
    let done = false;
    void asked.then(() => {
      done = true;
    });
    await h.flush();
    expect(done).toBe(false);
    h.clock.advance(1);
    expect(await asked).toEqual({ text: laterNote("The user's answer"), isError: false });
    // The card stays open and the run goes on.
    expect(h.store.questions.listByStatus(["pending"]).length).toBe(1);
    expect(h.status(run.id)).toBe("running");

    const [card] = h.store.questions.listByStatus(["pending"]);
    await h.runtime.orchestrator.answerQuestion(card?.id ?? "", { q1: ["Yes"] });
    await h.until(() => runsOf(h, h.bot.id, "reply").length === 1, "a reply run");
    await h.flush();
    const replies = runsOf(h, h.bot.id, "reply");
    expect(replies.length).toBe(1);
    expect(replies[0]?.request).toContain("Question: Ship it today?");
    expect(replies[0]?.request).toContain("Answer: Yes");
    expect(replies[0]?.triggerRef).toBe(card?.id ?? "");
  });

  test("notify_user sends a notice, at most one per 30 seconds per bot", () => {
    const { h, bus } = setup();
    const first = bus.user.notify(h.bot.id, { title: "Done", text: "The report is ready." });
    expect(first.isError).toBe(false);
    expect(h.events.filter((e) => e.type === "notice").at(-1)).toEqual({
      type: "notice",
      level: "info",
      text: "Kivo: Done. The report is ready.",
    });
    const second = bus.user.notify(h.bot.id, { title: "Again", text: "x" });
    expect(second.isError).toBe(true);
    expect(second.text).toContain("30 seconds");
    h.clock.advance(30_000);
    expect(bus.user.notify(h.bot.id, { title: "Later", text: "y" }).isError).toBe(false);
  });
});

describe("review round 2: limits and recovery", () => {
  /** A team_messages row as the bus writes it, for state a restart left behind. */
  function waitingRow(
    h: Harness,
    from: Bot,
    to: Bot,
    fromRunId: string,
    toRunId: string,
    id = "tm-left",
    askedAt = new Date(h.clock.now()).toISOString(),
  ) {
    h.store.teamMessages.insert({
      id,
      fromBotId: from.id,
      toBotId: to.id,
      text: "What changed?",
      reply: null,
      status: "waiting",
      repliedLate: false,
      askedAt,
      answeredAt: null,
      fromRunId,
      toRunId,
      depth: 1,
    });
  }

  /** Kivo's asking run, ended as completed (or stopped, when `stop` is set). */
  async function askingRun(h: Harness, stop = false): Promise<string> {
    const run = h.send("ask Scout").run;
    await h.until(() => h.status(run.id) === "running");
    if (stop) h.runtime.orchestrator.stopRun(run.id);
    else reply(sessionOf(h, h.bot), "ok");
    await h.runtime.orchestrator.whenEnded(run.id);
    return run.id;
  }

  /** Scout's peer run, ended with this reply. */
  async function peerRun(h: Harness, scout: Bot, text: string): Promise<string> {
    const peer = h.runtime.orchestrator.startRun({
      botId: scout.id,
      trigger: "peer",
      request: "What changed?",
    });
    await h.until(() => h.status(peer.id) === "running");
    reply(sessionOf(h, scout), text);
    await h.runtime.orchestrator.whenEnded(peer.id);
    return peer.id;
  }

  test("the five-asks guard counts every ask of the run, however many exchanges came after", async () => {
    const { h, bus } = setup({ settings: { maxConcurrentRuns: 6 } });
    const scout = h.newBot("Bea");
    const run = h.send("go").run;
    await h.until(() => h.status(run.id) === "running");
    const caller = { botId: h.bot.id, runId: run.id };
    for (let i = 0; i < MAX_ASKS_PER_RUN; i++) {
      await bus.team.ask(caller, { bot: "Bea", message: `n${i}`, wait: false });
    }
    // 600 newer exchanges to Kivo push the run's asks out of any recent-first page.
    for (let i = 0; i < 600; i++) {
      h.store.teamMessages.insert({
        id: `in-${i}`,
        fromBotId: scout.id,
        toBotId: h.bot.id,
        text: "x",
        reply: "y",
        status: "answered",
        repliedLate: false,
        askedAt: new Date(Date.parse("2030-01-01T00:00:00Z") + i).toISOString(),
        answeredAt: null,
        fromRunId: null,
        toRunId: null,
        depth: 1,
      });
    }
    const sixth = await bus.team.ask(caller, { bot: "Bea", message: "n6", wait: false });
    expect(sixth.isError).toBe(true);
    expect(sixth.text).toContain("5 asks");
  });

  test("recovery: a peer run that ended before the restart still reaches the asker", async () => {
    const { h, bus } = setup();
    const scout = h.newBot("Scout");
    const from = await askingRun(h);
    const to = await peerRun(h, scout, "Two things changed.");
    waitingRow(h, h.bot, scout, from, to);

    bus.team.resume();
    const [late] = runsOf(h, h.bot.id, "reply");
    expect(late?.request).toContain("Two things changed.");
    expect(late?.triggerRef).toBe("tm-left");
    expect(h.store.teamMessages.get("tm-left")).toMatchObject({
      status: "answered",
      repliedLate: true,
    });
  });

  test("recovery: a peer run the restart cut off reaches the asker as a failure", async () => {
    const { h, bus } = setup();
    const scout = h.newBot("Scout");
    const from = await askingRun(h);
    const to = await peerRun(h, scout, "unused");
    const record = h.run(to);
    h.store.runs.update({ ...record, status: "interrupted" });
    waitingRow(h, h.bot, scout, from, to);

    bus.team.resume();
    const [late] = runsOf(h, h.bot.id, "reply");
    expect(late?.request).toContain(
      "Scout could not answer: their run was cut off when KivoBot restarted.",
    );
    expect(h.store.teamMessages.get("tm-left")?.status).toBe("failed");
  });

  test("recovery: when the user had stopped the asking run, the reply is a note and no run", async () => {
    const { h, bus } = setup();
    const scout = h.newBot("Scout");
    const from = await askingRun(h, true);
    const to = await peerRun(h, scout, "Done.");
    waitingRow(h, h.bot, scout, from, to);

    bus.team.resume();
    expect(runsOf(h, h.bot.id, "reply")).toEqual([]);
    expect(notes(h, h.bot.id).at(-1)?.text).toBe(
      "Scout replied after the run was stopped, so nothing new was started:\nDone.",
    );
  });

  test("recovery: a peer run still queued is watched again, and an old exchange is found", async () => {
    const { h, bus } = setup();
    const scout = h.newBot("Scout");
    const from = await askingRun(h);
    // Scout is busy, so the peer run waits in its queue.
    const busy = h.send("busy", { botId: scout.id }).run;
    await h.until(() => h.status(busy.id) === "running");
    const peer = h.runtime.orchestrator.startRun({
      botId: scout.id,
      trigger: "peer",
      request: "What changed?",
    });
    expect(h.status(peer.id)).toBe("queued");
    // The waiting row is older than 600 later exchanges of Kivo's.
    waitingRow(h, h.bot, scout, from, peer.id, "tm-old", "2020-01-01T00:00:00.000Z");
    for (let i = 0; i < 600; i++) {
      h.store.teamMessages.insert({
        id: `later-${i}`,
        fromBotId: scout.id,
        toBotId: h.bot.id,
        text: "x",
        reply: "y",
        status: "answered",
        repliedLate: false,
        askedAt: new Date(Date.parse("2030-01-01T00:00:00Z") + i).toISOString(),
        answeredAt: null,
        fromRunId: null,
        toRunId: null,
        depth: 1,
      });
    }

    bus.team.resume();
    expect(runsOf(h, h.bot.id, "reply")).toEqual([]);
    reply(sessionOf(h, scout), "first job done");
    await h.until(() => h.status(peer.id) === "running", "the peer run");
    reply(sessionOf(h, scout), "Nothing changed.");
    await h.until(() => runsOf(h, h.bot.id, "reply").length === 1, "a reply run");
    expect(runsOf(h, h.bot.id, "reply")[0]?.request).toContain("Nothing changed.");
    expect(h.store.teamMessages.get("tm-old")?.status).toBe("answered");
  });
});
