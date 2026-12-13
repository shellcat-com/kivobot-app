// Calendar and Reminders through the EventKit helper, in the daemon (T44). A fake helper
// answers, so nothing reaches the user's calendars or reminders, and `open` is a fake.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type FakeEventKit, fakeEventKit } from "@kivobot/app-mac/testing";
import type { AppEvent } from "@kivobot/contracts";
import { configFromEnv } from "./config";
import { type Daemon, startDaemon } from "./server";
import { signIn, TestClient } from "./testing/ws-client";

const silent = { info() {}, warn() {}, error() {} };
let dir: string;
let daemon: Daemon;
let cookie: string;
let c: TestClient;
let fake: FakeEventKit;
/** What the fake helper says macOS has given, per entity. */
const given: Record<string, string> = { event: "denied", reminder: "granted" };
const opened: string[][] = [];

beforeAll(async () => {
  fake = fakeEventKit({
    answer: (call) =>
      call.op === "status" || call.op === "request_access"
        ? { result: { entity: call.input.entity, status: given[String(call.input.entity)] } }
        : { result: {} },
  });
  dir = mkdtempSync(join(tmpdir(), "kivobotd-eventkit-"));
  daemon = await startDaemon(
    configFromEnv({
      KIVOBOT_DEV: "1",
      KIVOBOT_PORT: "0",
      KIVOBOT_DATA_DIR: dir,
      KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
      KIVOBOT_WEB_DIR: join(dir, "no-web"),
      KIVOBOT_MOCK_DELAY_SCALE: "0",
    }),
    {
      log: silent,
      connectionCatalog: [],
      eventKit: { source: fake.source, runner: fake.runner },
      open: async (args) => {
        opened.push(args);
        return 0;
      },
    },
  );
  cookie = await signIn(daemon.launchUrl());
  c = await TestClient.connect(daemon.origin, cookie);
  const snap = await c.request("app.snapshot", {});
  await c.request("app.subscribe", { sinceSeq: snap.lastSeq });
});

afterAll(async () => {
  c.close();
  await daemon.stop();
  rmSync(dir, { recursive: true, force: true });
});

function updates(id: string) {
  return c.events
    .map((f) => f.e)
    .filter((e): e is Extract<AppEvent, { type: "app.updated" }> => e.type === "app.updated")
    .filter((e) => e.app.id === id);
}

describe("Calendar and Reminders in the daemon", () => {
  test("the list says which path each one uses; other apps say nothing", async () => {
    const { apps } = await c.request("apps.list", {});
    const byId = new Map(apps.map((a) => [a.id, a]));
    expect(byId.get("calendar")?.access).toEqual({
      path: "eventkit",
      fallback: null,
      denied: false,
    });
    expect(byId.get("reminders")?.access).toEqual({
      path: "eventkit",
      fallback: null,
      denied: false,
    });
    expect(byId.get("notes")?.access).toBeUndefined();
    expect(byId.get("mail")?.access).toBeUndefined();
  });

  test("a refused Connect is an error with one sentence and access.denied", async () => {
    const { app } = await c.request("apps.connect", { appId: "calendar" });
    expect(app.state).toBe("error");
    expect(app.error).toBe("macOS has not let KivoBot's Calendar helper use your calendars.");
    expect(app.access).toEqual({ path: "eventkit", fallback: null, denied: true });
    expect(updates("calendar").at(-1)?.app.access?.denied).toBe(true);
    expect(fake.ops()).toContain("request_access");
  });

  test("allowing it in System Settings and connecting again clears it", async () => {
    given.event = "granted";
    const { app } = await c.request("apps.connect", { appId: "calendar" });
    expect(app.state).toBe("connected");
    expect(app.access?.denied).toBe(false);
  });

  test("Reminders connects when macOS has given access, and its tools keep their rules", async () => {
    const { app } = await c.request("apps.connect", { appId: "reminders" });
    expect(app.state).toBe("connected");
    const { tools } = await c.request("apps.tools", { appId: "reminders" });
    expect(tools.map((t) => [t.name, t.level, t.alwaysAsk])).toEqual([
      ["list_reminders", "always_allow", false],
      ["add_reminder", "ask_first", false],
      ["complete_reminder", "ask_first", false],
      ["delete_reminder", "ask_first", true],
    ]);
  });
});

describe("the System Settings button", () => {
  const post = (appId: string, headers: Record<string, string>) =>
    fetch(`${daemon.origin}/apps/${appId}/privacy-settings`, { method: "POST", headers });

  test("opens Privacy & Security at Calendars or Reminders", async () => {
    expect((await post("calendar", { cookie, origin: daemon.origin })).status).toBe(200);
    expect((await post("reminders", { cookie, origin: daemon.origin })).status).toBe(200);
    expect(opened).toEqual([
      ["x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars"],
      ["x-apple.systempreferences:com.apple.preference.security?Privacy_Reminders"],
    ]);
  });

  test("needs the session and the daemon's own origin, and only those two apps", async () => {
    const before = opened.length;
    expect((await post("calendar", { origin: daemon.origin })).status).toBe(401);
    expect((await post("calendar", { cookie, origin: "https://evil.example" })).status).toBe(401);
    expect((await post("calendar", { cookie })).status).toBe(401);
    expect((await post("notes", { cookie, origin: daemon.origin })).status).toBe(404);
    expect((await post("..%2Fx", { cookie, origin: daemon.origin })).status).toBe(404);
    // Names from Object's prototype find nothing.
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect((await post(name, { cookie, origin: daemon.origin })).status).toBe(404);
    }
    expect(opened.length).toBe(before);
  });
});
