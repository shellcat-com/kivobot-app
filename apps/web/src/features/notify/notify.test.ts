import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Bot, Run, Settings } from "@kivobot/contracts";
import { defaultSettings } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { useAppStore } from "../../state/store";
import { type AppState, emptyState } from "../../state/types";
import { initialShell, useShell } from "../shell/store";
import {
  changesToNotify,
  hasNativeNotifier,
  type NotifyMessage,
  needsYouCount,
  notify,
  registerBadge,
  registerNotifier,
  requestPermission,
  setBadge,
} from ".";
import { resetNotifyForTests } from "./notify";

const now = Date.parse("2026-11-23T10:00:00.000Z");

function bot(patch: Partial<Bot["status"]> = {}, id = examples.bot.id): Bot {
  return { ...examples.bot, id, status: { ...examples.bot.status, ...patch } };
}

function run(patch: Partial<Run>): Run {
  return { ...examples.run, trigger: "user", helper: null, ...patch } as Run;
}

function state(patch: Partial<AppState>): AppState {
  return { ...emptyState(), ready: true, ...patch };
}

function withSettings(patch: Partial<Settings["notifications"]>): void {
  const settings = defaultSettings({ timeZone: "UTC", memoryGb: 16 });
  useAppStore.setState({
    settings: { ...settings, notifications: { ...settings.notifications, ...patch } },
  });
}

const sent: NotifyMessage[] = [];
const message: NotifyMessage = { kind: "finished", botId: "b1", title: "Kivo", body: "Done" };

beforeEach(() => {
  sent.length = 0;
  resetNotifyForTests();
  registerNotifier(async (n) => {
    sent.push(n);
    return true;
  });
  useShell.setState(initialShell);
});

afterEach(() => {
  resetNotifyForTests();
  useAppStore.setState({ settings: null });
});

describe("notify", () => {
  test("follows the three switches in Settings", async () => {
    withSettings({ finished: false, needsYou: true, failed: true });
    expect(await notify(message)).toBe(false);
    expect(await notify({ ...message, kind: "needs-you" })).toBe(true);
    expect(await notify({ ...message, kind: "failed" })).toBe(true);
    expect(sent.map((n) => n.kind)).toEqual(["needs-you", "failed"]);
    withSettings({ failed: false });
    expect(await notify({ ...message, kind: "failed" })).toBe(false);
  });

  test("sends nothing before settings load", async () => {
    useAppStore.setState({ settings: null });
    expect(await notify({ ...message, kind: "needs-you" })).toBe(false);
    expect(sent).toEqual([]);
  });

  test("a registered notifier replaces the browser's, and a throwing one counts as not shown", async () => {
    expect(hasNativeNotifier()).toBe(true);
    withSettings({ finished: true });
    registerNotifier(async () => {
      throw new Error("no");
    });
    expect(await notify(message)).toBe(false);
  });

  test("with a native notifier (the Mac app), the browser is never asked for permission", async () => {
    let asked = 0;
    const g = globalThis as Record<string, unknown>;
    const before = g.Notification;
    g.Notification = Object.assign(() => undefined, {
      permission: "default",
      requestPermission: async () => {
        asked += 1;
        return "granted";
      },
    });
    try {
      expect(hasNativeNotifier()).toBe(true);
      expect(await requestPermission()).toBe("default");
      expect(asked).toBe(0);
      resetNotifyForTests();
      expect(await requestPermission()).toBe("granted");
      expect(asked).toBe(1);
    } finally {
      g.Notification = before;
    }
  });

  test("the badge goes to the registered one, which gets the current count at once", () => {
    const seen: number[] = [];
    setBadge(3);
    registerBadge((n) => seen.push(n));
    setBadge(1);
    setBadge(-2);
    expect(seen).toEqual([3, 1, 0]);
  });

  test("the default badge prefixes the tab title", () => {
    const doc = { title: "KivoBot" };
    const original = globalThis.document;
    Object.defineProperty(globalThis, "document", {
      value: doc,
      configurable: true,
      writable: true,
    });
    try {
      resetNotifyForTests();
      setBadge(2);
      expect(doc.title).toBe("(2) KivoBot");
      setBadge(5);
      expect(doc.title).toBe("(5) KivoBot");
      setBadge(0);
      expect(doc.title).toBe("KivoBot");
    } finally {
      Object.defineProperty(globalThis, "document", {
        value: original,
        configurable: true,
        writable: true,
      });
    }
  });
});

describe("what to notify", () => {
  const b = bot();

  test("nothing for the first snapshot", () => {
    const prev = { ...emptyState(), ready: false };
    const next = state({ bots: { [b.id]: b }, runs: { r: run({ status: "completed" }) } });
    expect(changesToNotify(prev, next, now)).toEqual([]);
  });

  test("a run that finishes, and one that fails with its reason", () => {
    const running = run({ id: "r1", botId: b.id, status: "running", endedAt: null });
    const prev = state({
      bots: { [b.id]: bot({ preview: "All tests pass" }) },
      runs: { r1: running },
    });
    const done = { ...running, status: "completed" as const, endedAt: "2026-11-23T09:59:30.000Z" };
    const out = changesToNotify(prev, { ...prev, runs: { r1: done } }, now);
    expect(out).toEqual([{ kind: "finished", botId: b.id, title: b.name, body: "All tests pass" }]);
    const failed = {
      ...running,
      status: "failed" as const,
      endedAt: "2026-11-23T09:59:30.000Z",
      error: { code: "engine", message: "The program stopped." },
    };
    expect(changesToNotify(prev, { ...prev, runs: { r1: failed } }, now)[0]).toMatchObject({
      kind: "failed",
      body: "The run failed: The program stopped.",
    });
  });

  test("not for a helper's run, a stopped run, the same run twice, or an old one", () => {
    const prev = state({ bots: { [b.id]: b } });
    const at = "2026-11-23T09:59:30.000Z";
    const runs = {
      h: run({ id: "h", botId: b.id, status: "completed", endedAt: at, trigger: "helper" }),
      c: run({ id: "c", botId: b.id, status: "cancelled", endedAt: at }),
      o: run({ id: "o", botId: b.id, status: "completed", endedAt: "2026-11-23T09:00:00.000Z" }),
    };
    expect(changesToNotify(prev, { ...prev, runs }, now)).toEqual([]);
    const done = run({ id: "d", botId: b.id, status: "completed", endedAt: at });
    const before = { ...prev, runs: { d: done } };
    expect(changesToNotify(before, { ...before, runs: { d: { ...done } } }, now)).toEqual([]);
  });

  test("a bot that starts to need you, with what waits", () => {
    const prev = state({ bots: { [b.id]: b } });
    const next = state({
      bots: { [b.id]: bot({ needsYou: true }) },
      approvals: {
        a: { ...examples.approval, botId: b.id, status: "pending", title: "Run bun test" },
      },
    });
    expect(changesToNotify(prev, next, now)).toEqual([
      {
        kind: "needs-you",
        botId: b.id,
        title: b.name,
        body: "Waits for your approval: Run bun test",
      },
    ]);
    const asked = {
      ...next,
      questions: { q: { ...examples.question, botId: b.id, status: "pending" as const } },
    };
    expect(changesToNotify(prev, asked, now)[0]?.body).toBe("Has a question for you");
    // Still needing you is not news.
    expect(changesToNotify(next, { ...next, bots: { ...next.bots } }, now)).toEqual([]);
  });

  test("counts the bots that need you, leaving hidden bots out as the roster does", () => {
    const hidden = { ...bot({ needsYou: true }, "d"), hidden: true };
    expect(
      needsYouCount({
        bots: {
          a: bot({ needsYou: true }, "a"),
          b: bot({}, "b"),
          c: bot({ needsYou: true }, "c"),
          d: hidden,
        },
      }),
    ).toBe(2);
  });
});
