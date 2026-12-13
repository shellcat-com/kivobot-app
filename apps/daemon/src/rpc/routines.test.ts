import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppEvent, Bot } from "@kivobot/contracts";
import { routinesOf } from "@kivobot/core/scheduler";
import { configFromEnv } from "../config";
import { type Daemon, startDaemon } from "../server";
import { RpcError_, signIn, TestClient } from "../testing/ws-client";

// routines.* over the socket (master plan 6.2): the Routines tab's calls, with the scheduler
// started the way the daemon starts it, on the mock engine.

const silent = { info() {}, warn() {}, error() {} };

let dir: string;
let daemon: Daemon;
let ws: TestClient;
let kivo: Bot;

async function until(check: () => boolean, label: string, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await Bun.sleep(10);
  }
}

function events<T extends AppEvent["type"]>(type: T): Array<Extract<AppEvent, { type: T }>> {
  return ws.events
    .map((f) => f.e)
    .filter((e): e is Extract<AppEvent, { type: T }> => e.type === type);
}

async function failure(call: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await call;
  } catch (error) {
    if (error instanceof RpcError_) return error.error;
    throw error;
  }
  throw new Error("the call did not fail");
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "kivobotd-routines-"));
  daemon = await startDaemon(
    configFromEnv({
      KIVOBOT_DEV: "1",
      KIVOBOT_PORT: "0",
      KIVOBOT_DATA_DIR: dir,
      KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
      KIVOBOT_WEB_DIR: join(dir, "no-web"),
      KIVOBOT_MOCK_DELAY_SCALE: "0",
    }),
    { log: silent },
  );
  routinesOf(daemon.runtime).start();
  ws = await TestClient.connect(daemon.origin, await signIn(daemon.launchUrl()));
  const snap = await ws.request("app.snapshot", {});
  await ws.request("app.subscribe", { sinceSeq: snap.lastSeq });
  kivo = await ws.request("bots.create", {
    name: "Kivo",
    avatar: { shape: "crane", color: "teal" },
    connectionId: "mock-a",
    isPrimary: true,
  });
});

afterAll(async () => {
  routinesOf(daemon.runtime).stop();
  ws?.close();
  await daemon?.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("routines.*", () => {
  let routineId = "";

  test("create saves a routine, says its schedule in words, and adds a note to the chat", async () => {
    const routine = await ws.request("routines.create", {
      botId: kivo.id,
      name: "Morning brief",
      instruction: "Say good morning.",
      schedule: { kind: "cron", expr: "0 9 * * 1-5", tz: "America/Chicago" },
    });
    routineId = routine.id;
    expect(routine).toMatchObject({
      scheduleText: "At 09:00 AM, Monday through Friday",
      enabled: true,
      missedPolicy: "skip",
      lastRunAt: null,
    });
    expect(Date.parse(routine.nextRunAt ?? "")).toBeGreaterThan(Date.now());
    await until(() => events("routine.updated").length > 0, "routine.updated");
    expect(events("routine.updated").at(-1)?.routine.id).toBe(routineId);
    const items = (await ws.request("chat.history", { botId: kivo.id, limit: 50 })).items;
    expect(items.some((i) => i.kind === "note" && i.note === "routine_saved")).toBe(true);
    expect((await ws.request("routines.list", { botId: kivo.id })).routines).toHaveLength(1);
  });

  test("a schedule that fires too often is refused with a message the bot can act on", async () => {
    const error = await failure(
      ws.request("routines.create", {
        botId: kivo.id,
        name: "Too busy",
        instruction: "x",
        schedule: { kind: "cron", expr: "*/2 * * * *", tz: "UTC" },
      }),
    );
    expect(error.code).toBe("invalid");
    expect(error.message).toContain("at most once every 5 minutes");
  });

  test("update moves the next run and switches it off", async () => {
    const before = (await ws.request("routines.list", { botId: kivo.id })).routines[0];
    const edited = await ws.request("routines.update", {
      id: routineId,
      schedule: { kind: "cron", expr: "30 18 * * *", tz: "UTC" },
    });
    expect(edited.nextRunAt).not.toBe(before?.nextRunAt);
    expect(edited.scheduleText).toBe("At 06:30 PM");
    const off = await ws.request("routines.update", { id: routineId, enabled: false });
    expect(off).toMatchObject({ enabled: false, nextRunAt: null });
  });

  test("Run now starts one run, and its result reaches the history", async () => {
    const result = await ws.request("routines.runNow", { id: routineId });
    expect(result).toEqual({ ok: true });
  });

  test("history shows the run as completed, with a routine_run note", async () => {
    await until(
      () => daemon.store.routineRuns.list(routineId, 10)[0]?.status === "completed",
      "the routine run to complete",
    );
    const { runs } = await ws.request("routines.history", { routineId });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: "completed", note: "Started with Run now." });
    expect(runs[0]?.runId).not.toBeNull();
    const routine = (await ws.request("routines.list", { botId: kivo.id })).routines[0];
    expect(routine?.lastRunStatus).toBe("completed");
    const items = (await ws.request("chat.history", { botId: kivo.id, limit: 50 })).items;
    expect(
      items.some(
        (i) => i.kind === "note" && i.note === "routine_run" && i.text.includes("Morning brief"),
      ),
    ).toBe(true);
  });

  test("an unknown routine is not_found", async () => {
    expect((await failure(ws.request("routines.runNow", { id: "nope" }))).code).toBe("not_found");
    expect((await failure(ws.request("routines.delete", { id: "nope" }))).code).toBe("not_found");
    expect((await failure(ws.request("routines.history", { routineId: "nope" }))).code).toBe(
      "not_found",
    );
  });

  test("delete removes it and emits routine.deleted", async () => {
    expect(await ws.request("routines.delete", { id: routineId })).toEqual({ ok: true });
    await until(() => events("routine.deleted").length > 0, "routine.deleted");
    expect(events("routine.deleted").at(-1)?.routineId).toBe(routineId);
    expect((await ws.request("routines.list", { botId: kivo.id })).routines).toEqual([]);
  });
});
