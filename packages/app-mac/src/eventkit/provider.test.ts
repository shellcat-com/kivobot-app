// Calendar and Reminders through the EventKit helper (T44), against a fake helper. No test
// here starts a real helper or reaches the user's calendars or reminders.

import { describe, expect, test } from "bun:test";
import { AppGatewayError } from "@kivobot/app-gateway";
import { calendar, reminders } from "../apps";
import { MacAppProvider } from "../provider";
import {
  type FakeAnswer,
  fakeEventKit,
  fakeRunner,
  grantedAnswer,
  printed,
  timedOut,
} from "../testing";
import type { HelperBuild } from "./build";
import { deniedMessage, EventKitAppProvider } from "./provider";

/** Delete one event, named by its id, calendar, and start. */
const DELETE_ONE = { id: "E1", calendar: "Home", occurrence: "2026-05-04T14:30" };

const EVENT = {
  id: "E1",
  calendar: "Home",
  title: "Dentist",
  start: "2026-05-04T14:30:00-05:00",
  end: "2026-05-04T15:30:00-05:00",
  allDay: false,
  location: null,
  repeats: false,
};

function setup(
  options: {
    answer?: FakeAnswer;
    build?: HelperBuild | (() => HelperBuild);
    app?: typeof calendar;
    platform?: string;
  } = {},
) {
  const fake = fakeEventKit({
    ...(options.answer ? { answer: options.answer } : {}),
    ...(options.build ? { build: options.build } : {}),
  });
  const osascript = fakeRunner(() => printed({ result: { calendars: 3, lists: 2 } }));
  const app = options.app ?? calendar;
  const fallback = new MacAppProvider(app, {
    runner: osascript,
    platform: options.platform ?? "darwin",
    appExists: () => true,
    responsibleApp: () => "Terminal",
  });
  const provider = new EventKitAppProvider(app, {
    helper: fake.helper,
    entity: app.id === "reminders" ? "reminder" : "event",
    fallback,
    platform: options.platform ?? "darwin",
  });
  let changes = 0;
  provider.onAccessChanged(() => {
    changes += 1;
  });
  return { fake, osascript, provider, changes: () => changes };
}

/** Answers status/request_access with `status`, and `reply` for everything else. */
function answering(
  status: string,
  reply: (op: string, input: Record<string, unknown>) => unknown = () => ({ result: {} }),
): FakeAnswer {
  return (call) =>
    call.op === "status" || call.op === "request_access"
      ? { result: { entity: call.input.entity, status } }
      : reply(call.op, call.input);
}

async function refusal(promise: Promise<unknown>): Promise<AppGatewayError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(AppGatewayError);
  return error as AppGatewayError;
}

describe("tools", () => {
  test("keep the AppleScript names, inputs, effects and always-ask rules", async () => {
    for (const app of [calendar, reminders]) {
      const { provider } = setup({ app });
      const helper = await provider.listTools();
      const applescript = await new MacAppProvider(app, { platform: "darwin" }).listTools();
      const shape = (t: (typeof helper)[number]) => [
        t.name,
        t.title,
        t.effect,
        t.alwaysAsk ?? false,
        t.inputSchema,
      ];
      expect(helper.map(shape)).toEqual(applescript.map(shape));
      for (const tool of helper) expect(tool.description).not.toContain("AppleScript");
    }
    const { provider } = setup();
    const always = (await provider.listTools()).filter((t) => t.alwaysAsk).map((t) => t.name);
    expect(always).toEqual(["change_event", "delete_event"]);
  });

  test("on the AppleScript path they are the AppleScript tools", async () => {
    const { provider } = setup({ build: { ok: false, fallback: "no_xcode", detail: "no Xcode" } });
    const tools = await provider.listTools();
    expect(tools[0]?.description).toContain("AppleScript");
  });
});

describe("Connect", () => {
  test("asks macOS through the helper and is ready when access is given", async () => {
    const { fake, provider, osascript } = setup();
    expect(await provider.status()).toEqual({ state: "ready" });
    expect(fake.ops()).toEqual(["request_access"]);
    expect(fake.calls[0]?.input).toEqual({ entity: "event" });
    expect(fake.calls[0]?.timeoutMs).toBe(60_000);
    expect(fake.source.builds).toBe(1);
    expect(osascript.requests).toHaveLength(0);
    expect(provider.access()).toEqual({ path: "eventkit", fallback: null, denied: false });
  });

  test("a refusal says where to turn it on and marks the access denied", async () => {
    const { provider, changes } = setup({ app: reminders, answer: answering("denied") });
    // As the gateway does when it lists the apps.
    expect(provider.access()).toEqual({ path: "eventkit", fallback: null, denied: false });
    const status = await provider.status();
    expect(status.state).toBe("needs_permission");
    const message = status.state === "needs_permission" ? status.message : "";
    // One sentence: the details show the steps and the button beside it.
    expect(message).toBe("macOS has not let KivoBot's Calendar helper use your reminders.");
    expect(provider.access()).toEqual({ path: "eventkit", fallback: null, denied: true });
    expect(changes()).toBe(1);
  });

  test("write-only access asks for full access", async () => {
    const { provider } = setup({ answer: answering("write_only") });
    const status = await provider.status();
    expect(status.state === "needs_permission" && status.message).toBe(
      "macOS lets KivoBot's Calendar helper add to your calendars but not read them.",
    );
    expect(provider.access().denied).toBe(true);
  });

  test("the tool message for write-only and restricted access", () => {
    expect(deniedMessage("Calendar", "event", "write_only")).toBe(
      "macOS lets KivoBot's Calendar helper add to your calendars but not read them. In System Settings, under Privacy & Security, then Calendars, give it full access. Apps, then Calendar, has a button that opens that page.",
    );
    expect(deniedMessage("Reminders", "reminder", "restricted")).toBe(
      "This Mac does not let apps use your reminders. A profile or Screen Time sets this.",
    );
  });

  test("a prompt left unanswered asks the user to answer it", async () => {
    const { provider } = setup({ answer: () => timedOut() });
    const status = await provider.status();
    expect(status.state === "needs_permission" && status.message).toContain("Choose Allow");
  });

  test("allowing it later clears the denied mark", async () => {
    let status = "denied";
    const { provider } = setup({
      answer: (call) => ({ result: { entity: call.input.entity, status } }),
    });
    await provider.status();
    expect(provider.access().denied).toBe(true);
    status = "granted";
    expect(await provider.status()).toEqual({ state: "ready" });
    expect(provider.access().denied).toBe(false);
  });
});

describe("the fallback", () => {
  test("without Xcode, Calendar uses AppleScript and says why", async () => {
    const { fake, provider, osascript, changes } = setup({
      build: { ok: false, fallback: "no_xcode", detail: "Xcode is not on this Mac." },
    });
    expect(provider.access()).toEqual({ path: "applescript", fallback: "no_xcode", denied: false });
    expect(await provider.status()).toEqual({ state: "ready" });
    expect(osascript.requests).toHaveLength(1);
    expect(fake.calls).toHaveLength(0);
    // The plan already said AppleScript, so the details had nothing new to show.
    expect(changes()).toBe(0);

    const result = await provider.callTool("list_events", {
      start: "2026-05-04",
      end: "2026-05-05",
    });
    expect(osascript.requests).toHaveLength(2);
    expect(result.isError).toBe(true); // the fake osascript answers the status shape
    expect(fake.calls).toHaveLength(0);
  });

  test("a helper that was built but does not answer falls back to AppleScript", async () => {
    const { provider, osascript } = setup({
      answer: () => ({
        stdout: "",
        stderr: "dyld: missing symbol",
        exitCode: 134,
        timedOut: false,
      }),
    });
    expect(await provider.status()).toEqual({ state: "ready" });
    expect(osascript.requests).toHaveLength(1);
    expect(provider.access()).toEqual({
      path: "applescript",
      fallback: "helper_failed",
      denied: false,
    });
  });

  test("Connect tries the build again", async () => {
    let builds = 0;
    const { provider } = setup({
      build: () =>
        ++builds === 1
          ? { ok: false, fallback: "helper_failed", detail: "swiftc ended with 1" }
          : { ok: true, binary: "/fake/kivobot-eventkit", built: true, ms: 9000 },
    });
    await provider.status();
    expect(provider.access().path).toBe("applescript");
    expect(await provider.status()).toEqual({ state: "ready" });
    expect(provider.access()).toEqual({ path: "eventkit", fallback: null, denied: false });
  });

  test("off macOS the AppleScript provider answers", async () => {
    const { fake, provider } = setup({ platform: "linux" });
    expect(await provider.status()).toEqual({
      state: "not_available",
      message: "Calendar on this Mac works only on macOS.",
    });
    expect(fake.calls).toHaveLength(0);
  });
});

describe("tool calls", () => {
  test("check access once, then send dates as milliseconds", async () => {
    const { fake, provider } = setup({
      answer: answering("granted", () => ({ result: { events: [EVENT], more: false } })),
    });
    const result = await provider.callTool("list_events", {
      start: "2026-05-04",
      end: "2026-05-05T12:00",
      calendar: "Home",
    });
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toEqual({ events: [EVENT], more: false });
    expect(fake.ops()).toEqual(["status", "list_events"]);
    expect(fake.calls[1]?.input).toEqual({
      start: new Date(2026, 4, 4).getTime(),
      end: new Date(2026, 4, 5, 12).getTime(),
      calendar: "Home",
      limit: 100,
    });
    expect(fake.calls[1]?.timeoutMs).toBe(15_000);
    await provider.callTool("list_events", { start: "2026-05-04", end: "2026-05-05" });
    expect(fake.ops()).toEqual(["status", "list_events", "list_events"]);
  });

  test("the first call shows the macOS prompt when macOS has not asked", async () => {
    let asked = false;
    const { fake, provider } = setup({
      answer: (call) => {
        if (call.op === "status")
          return { result: { status: asked ? "granted" : "not_determined" } };
        if (call.op === "request_access") {
          asked = true;
          return { result: { status: "granted" } };
        }
        return { result: { id: "R1", title: "Milk", list: "Shopping", due: null } };
      },
      app: reminders,
    });
    const result = await provider.callTool("add_reminder", { title: "Milk" });
    expect(result.isError).toBe(false);
    expect(fake.ops()).toEqual(["status", "request_access", "add_reminder"]);
    expect(fake.calls[1]?.timeoutMs).toBe(60_000);
    expect(fake.calls[2]?.input).toEqual({ title: "Milk", allDay: false });
  });

  test("a refusal on a call says so in words and marks the access denied", async () => {
    let denied = false;
    const { fake, provider } = setup({
      answer: answering("granted", () =>
        denied
          ? { denied: { entity: "event", status: "denied" } }
          : { result: { events: [], more: false } },
      ),
    });
    await provider.callTool("list_events", { start: "2026-05-04", end: "2026-05-05" });
    denied = true;
    const error = await refusal(
      provider.callTool("list_events", { start: "2026-05-04", end: "2026-05-05" }),
    );
    expect(error.code).toBe("refused");
    expect(error.message).toBe(
      "macOS has not let KivoBot's Calendar helper use your calendars. Turn it on in System Settings, under Privacy & Security, then Calendars. Apps, then Calendar, has a button that opens that page.",
    );
    expect(provider.access().denied).toBe(true);
    // The next call reads the access again.
    await refusal(provider.callTool("list_events", { start: "2026-05-04", end: "2026-05-05" }));
    expect(fake.ops()).toEqual(["status", "list_events", "list_events", "status", "list_events"]);
  });

  test("a refusal before the call never runs the tool", async () => {
    const { fake, provider } = setup({ answer: answering("denied") });
    const error = await refusal(provider.callTool("delete_event", DELETE_ONE));
    expect(error.code).toBe("refused");
    expect(fake.ops()).toEqual(["status"]);
  });

  test("a change that runs out of time may still happen", async () => {
    const { provider } = setup({ answer: answering("granted", () => timedOut()) });
    const error = await refusal(
      provider.callTool("add_event", {
        title: "Lunch",
        start: "2026-05-04T12:00",
        end: "2026-05-04T13:00",
      }),
    );
    expect(error.code).toBe("timeout");
    expect(error.message).toBe(
      "Calendar did not answer within 15 seconds. The change may still happen. Check Calendar before you try again.",
    );
  });

  test("bad input is refused before the helper runs", async () => {
    const { fake, provider } = setup();
    const error = await refusal(
      provider.callTool("list_events", { start: "2026-05-04", end: "2026-09-04" }),
    );
    expect(error.code).toBe("invalid");
    expect(error.message).toContain("at most 62 days");
    await refusal(provider.callTool("change_event", { id: "E1", calendar: "Home" }));
    await refusal(provider.callTool("delete_event", { ...DELETE_ONE, span: "some" }));
    await refusal(provider.callTool("list_events", { start: "soon", end: "later" }));
    expect(fake.calls).toHaveLength(0);
  });

  test("a problem, a failure, an odd shape, and too much output are error results", async () => {
    const replies: unknown[] = [
      { problem: "That calendar has no event with that id. List events again." },
      { failure: { message: "The operation couldn't be completed." } },
      { result: { events: "none" } },
      { stdout: "", stderr: "", exitCode: null, timedOut: false, tooLong: true },
      { stdout: "not json", stderr: "", exitCode: 0, timedOut: false },
    ];
    const { provider } = setup({ answer: answering("granted", () => replies.shift()) });
    const texts: string[] = [];
    for (let i = 0; i < 5; i++) {
      const result = await provider.callTool("delete_event", DELETE_ONE);
      expect(result.isError).toBe(true);
      texts.push(result.text);
    }
    expect(texts).toEqual([
      "That calendar has no event with that id. List events again.",
      "Calendar could not do that: The operation couldn't be completed.",
      "Calendar sent back data in a shape KivoBot did not expect.",
      "Calendar sent back more than KivoBot reads. Ask for fewer.",
      "Calendar sent back something KivoBot could not read.",
    ]);
  });

  test("a stopped call says it was stopped", async () => {
    const { provider } = setup({
      answer: answering("granted", () => new Promise(() => {})),
    });
    const controller = new AbortController();
    const pending = provider.callTool(
      "list_events",
      { start: "2026-05-04", end: "2026-05-05" },
      { signal: controller.signal },
    );
    await Bun.sleep(5);
    controller.abort();
    // The fake never answers, so the provider's own stop must end the call.
    const error = await Promise.race([refusal(pending), Bun.sleep(1000).then(() => null)]);
    expect(error?.message ?? "still waiting").toBe("The call to Calendar was stopped.");
  });

  test("an unknown tool is not found", async () => {
    const { provider } = setup();
    expect((await refusal(provider.callTool("list_calendars", {}))).code).toBe("not_found");
  });

  test("the helper is shared, so Calendar and Reminders build it once", async () => {
    const fake = fakeEventKit({ answer: grantedAnswer });
    const make = (app: typeof calendar, entity: "event" | "reminder") =>
      new EventKitAppProvider(app, {
        helper: fake.helper,
        entity,
        fallback: new MacAppProvider(app, { runner: fakeRunner(), platform: "darwin" }),
        platform: "darwin",
      });
    await Promise.all([make(calendar, "event").status(), make(reminders, "reminder").status()]);
    expect(fake.calls.map((c) => c.input.entity).sort()).toEqual(["event", "reminder"]);
  });
});
