import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configFromEnv } from "../config";
import { type Daemon, startDaemon } from "../server";
import { type RpcError_, signIn, TestClient } from "../testing/ws-client";

// The T07 handlers through the real daemon and socket, on the mock engine:
// bots, chat, approvals, questions, rules, runs, and app.stopAll.

const avatar = { shape: "kite", color: "sky" } as const;
const silent = { info() {}, warn() {}, error() {} };

let dir: string;
let daemon: Daemon;
let c: TestClient;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "kivobotd-t07-"));
  daemon = await startDaemon(
    configFromEnv({
      KIVOBOT_DEV: "1",
      KIVOBOT_PORT: "0",
      KIVOBOT_DATA_DIR: dir,
      KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
      KIVOBOT_WEB_DIR: join(dir, "no-web"),
      KIVOBOT_MOCK_DELAY_SCALE: "0.02",
    }),
    { log: silent, connectionCatalog: [] },
  );
  c = await TestClient.connect(daemon.origin, await signIn(daemon.launchUrl()));
  const snap = await c.request("app.snapshot", {});
  await c.request("app.subscribe", { sinceSeq: snap.lastSeq });
});

afterAll(async () => {
  c.close();
  await daemon.stop();
  rmSync(dir, { recursive: true, force: true });
});

const runStatus = (id: string) => daemon.store.runs.get(id)?.status;

describe("bots", () => {
  test("bots.create makes the workspace, the home folder, and a starter MEMORY.md; delete keeps the workspace", async () => {
    const bot = await c.request("bots.create", { name: "Writer", avatar, connectionId: "mock-a" });
    expect(bot).toMatchObject({ canAskTeam: true, helpersAllowed: true });
    const home = join(dir, "bots", bot.id);
    expect(existsSync(bot.workspacePath)).toBe(true);
    expect(readFileSync(join(home, "MEMORY.md"), "utf8")).toBe(
      "# Job\n\n# Rules\n\n# Preferences\n\n# Work log\n",
    );
    await c.request("bots.delete", { id: bot.id });
    expect(existsSync(home)).toBe(false);
    expect(existsSync(bot.workspacePath)).toBe(true);
  });

  test("bots.update refuses Full auto without the flag", async () => {
    const bot = await c.request("bots.create", { name: "Careful", avatar, connectionId: "mock-a" });
    const error = await c
      .request("bots.update", { id: bot.id, permissionMode: "full_auto" })
      .catch((e: RpcError_) => e.error);
    expect(error).toMatchObject({ code: "invalid" });
    const changed = await c.request("bots.update", { id: bot.id, permissionMode: "read_only" });
    expect(changed.permissionMode).toBe("read_only");
    await c.request("bots.delete", { id: bot.id });
  });
});

describe("chat, cards, rules, and runs", () => {
  test("an approval with Always allow saves a rule that rules.list shows and rules.delete removes", async () => {
    const bot = await c.request("bots.create", { name: "Builder", avatar, connectionId: "mock-a" });
    const { run } = await c.request("chat.send", {
      botId: bot.id,
      text: "/mock approval",
      clientId: "t07-approval",
    });
    await c.until(() => daemon.store.approvals.listForRun(run.id).length === 1);
    const card = daemon.store.approvals.listForRun(run.id)[0];
    const answered = await c.request("approvals.respond", {
      id: card?.id ?? "",
      decision: "allow_always",
      scope: "bot",
    });
    expect(answered.status).toBe("allowed");
    await daemon.runtime.orchestrator.whenEnded(run.id);
    expect(runStatus(run.id)).toBe("completed");

    const { rules } = await c.request("rules.list", { botId: bot.id });
    expect(rules).toMatchObject([{ effect: "allow", toolKind: "shell", prefix: "rm -rf build" }]);

    // The second time, the rule answers and no card is shown.
    const again = await c.request("chat.send", {
      botId: bot.id,
      text: "/mock approval",
      clientId: "t07-approval-2",
    });
    await daemon.runtime.orchestrator.whenEnded(again.run.id);
    expect(daemon.store.approvals.listForRun(again.run.id)).toEqual([]);
    expect(runStatus(again.run.id)).toBe("completed");

    await c.request("rules.delete", { id: rules[0]?.id ?? "" });
    expect((await c.request("rules.list", { botId: bot.id })).rules).toEqual([]);
  });

  test("questions.answer records the user as the answerer", async () => {
    const bot = await c.request("bots.create", { name: "Asker", avatar, connectionId: "mock-a" });
    const { run } = await c.request("chat.send", {
      botId: bot.id,
      text: "/mock question",
      clientId: "t07-question",
    });
    await c.until(() => daemon.store.questions.listForRun(run.id).length === 1);
    const card = daemon.store.questions.listForRun(run.id)[0];
    const answered = await c.request("questions.answer", {
      id: card?.id ?? "",
      answers: { color: ["Teal"], sizes: ["Small"] },
    });
    expect(answered).toMatchObject({ status: "answered", answeredBy: "user" });
    await daemon.runtime.orchestrator.whenEnded(run.id);
  });

  test("runs.list places runs in their columns, runs.get returns items, runs.stop stops one run", async () => {
    const bot = await c.request("bots.create", { name: "Runner", avatar, connectionId: "mock-b" });
    const long = await c.request("chat.send", {
      botId: bot.id,
      text: "/mock long",
      clientId: "t07-long",
    });
    await c.until(() => runStatus(long.run.id) === "running");
    const queued = await c.request("chat.send", {
      botId: bot.id,
      text: "after that",
      clientId: "t07-after",
    });
    const { runs } = await c.request("runs.list", { limit: 100 });
    const column = (id: string) => runs.find((s) => s.run.id === id)?.column;
    expect(column(long.run.id)).toBe("working");
    expect(column(queued.run.id)).toBe("waiting");
    expect(runs.find((s) => s.run.id === long.run.id)?.title).toBe("/mock long");

    await c.request("runs.stop", { id: long.run.id });
    await daemon.runtime.orchestrator.whenEnded(long.run.id);
    expect(runStatus(long.run.id)).toBe("cancelled");
    const got = await c.request("runs.get", { id: long.run.id });
    expect(got.run.id).toBe(long.run.id);
    expect(got.items.some((i) => i.kind === "note" && i.note === "run_stopped")).toBe(true);
    expect(got.helperRuns).toEqual([]);
    await daemon.runtime.orchestrator.whenEnded(queued.run.id);
    const done = await c.request("runs.list", { limit: 100 });
    expect(done.runs.find((s) => s.run.id === queued.run.id)?.column).toBe("done");
    const missing = await c.request("runs.stop", { id: "nope" }).catch((e: RpcError_) => e.error);
    expect(missing).toMatchObject({ code: "not_found" });
  });

  test("chat.send with sendNow stops the active run first", async () => {
    const bot = await c.request("bots.create", { name: "Hasty", avatar, connectionId: "mock-a" });
    const long = await c.request("chat.send", {
      botId: bot.id,
      text: "/mock long",
      clientId: "t07-hasty-long",
    });
    await c.until(() => runStatus(long.run.id) === "running");
    const now = await c.request("chat.send", {
      botId: bot.id,
      text: "/mock hello",
      clientId: "t07-hasty-now",
      sendNow: true,
    });
    await daemon.runtime.orchestrator.whenEnded(now.run.id);
    expect(runStatus(long.run.id)).toBe("cancelled");
    expect(runStatus(now.run.id)).toBe("completed");
  });

  test("app.stopAll stops every active run and returns the count", async () => {
    const a = await c.request("bots.create", { name: "Alpha", avatar, connectionId: "mock-a" });
    const b = await c.request("bots.create", { name: "Beta", avatar, connectionId: "mock-b" });
    const ra = await c.request("chat.send", {
      botId: a.id,
      text: "/mock long",
      clientId: "t07-sa",
    });
    const rb = await c.request("chat.send", {
      botId: b.id,
      text: "/mock long",
      clientId: "t07-sb",
    });
    await c.until(() => runStatus(ra.run.id) === "running" && runStatus(rb.run.id) === "running");
    const { stopped } = await c.request("app.stopAll", {});
    expect(stopped).toBe(2);
    await daemon.runtime.orchestrator.whenEnded(ra.run.id);
    await daemon.runtime.orchestrator.whenEnded(rb.run.id);
    expect(runStatus(ra.run.id)).toBe("cancelled");
    expect(runStatus(rb.run.id)).toBe("cancelled");
  });

  test("runs.runAgain queues the same request once more", async () => {
    const bot = await c.request("bots.create", { name: "Again", avatar, connectionId: "mock-a" });
    const first = await c.request("chat.send", {
      botId: bot.id,
      text: "/mock hello",
      clientId: "t07-again",
    });
    await daemon.runtime.orchestrator.whenEnded(first.run.id);
    const again = await c.request("runs.runAgain", { id: first.run.id });
    expect(again.id).not.toBe(first.run.id);
    await daemon.runtime.orchestrator.whenEnded(again.id);
    expect(runStatus(again.id)).toBe("completed");
  });
});
