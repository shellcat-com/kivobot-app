// One repeat or every repeat (T44 review): the span of a change or delete, what the approval
// card says, the AppleScript path's refusal, and the helper's other review fixes. A fake
// helper and a fake Calendar answer; nothing reaches the user's calendars.

import { describe, expect, test } from "bun:test";
import { AppGatewayError } from "@kivobot/app-gateway";
import { calendar } from "../apps";
import { MacAppProvider } from "../provider";
import type { ScriptRequest } from "../runner";
import { type FakeAnswer, fakeEventKit, fakeRunner, printed, timedOut } from "../testing";
import type { HelperBuild } from "./build";
import { cardDate, eventCardLine } from "./card";
import { EventKitAppProvider } from "./provider";

const OCCURRENCE = "2026-05-04T14:30";
const ONE = { id: "E1", calendar: "Home", occurrence: OCCURRENCE };
const AT = new Date(2026, 4, 4, 14, 30).getTime();

function setup(
  options: {
    answer?: FakeAnswer;
    build?: HelperBuild | (() => HelperBuild);
    intact?: (binary: string) => boolean;
    osascript?: (request: ScriptRequest) => ReturnType<typeof printed>;
  } = {},
) {
  const fake = fakeEventKit(options);
  const osascript = fakeRunner(options.osascript ?? (() => printed({ result: { calendars: 1 } })));
  const fallback = new MacAppProvider(calendar, {
    runner: osascript,
    platform: "darwin",
    appExists: () => true,
  });
  const provider = new EventKitAppProvider(calendar, {
    helper: fake.helper,
    entity: "event",
    fallback,
    platform: "darwin",
  });
  return { fake, osascript, provider };
}

/** Granted access; `reply` answers every other call. */
function granted(reply: (op: string, input: Record<string, unknown>) => unknown): FakeAnswer {
  return (call) =>
    call.op === "status" || call.op === "request_access"
      ? { result: { status: "granted" } }
      : reply(call.op, call.input);
}

const CHANGED = {
  id: "E1",
  calendar: "Home",
  title: "Dentist",
  start: "2026-05-04T15:30:00-05:00",
  end: "2026-05-04T16:30:00-05:00",
  allDay: false,
};

describe("span through the helper", () => {
  test('a change is "this" by default and names the repeat by its start', async () => {
    const { fake, provider } = setup({
      answer: granted(() => ({ result: { ...CHANGED, span: "this" } })),
    });
    const result = await provider.callTool("change_event", { ...ONE, start: "2026-05-04T15:30" });
    expect(result.isError).toBe(false);
    expect(fake.calls.at(-1)).toMatchObject({
      op: "change_event",
      input: { id: "E1", calendar: "Home", occurrence: AT, span: "this" },
    });
  });

  test('"all" is passed on, and the result says every repeat changed', async () => {
    const { fake, provider } = setup({
      answer: granted(() => ({ result: { ...CHANGED, span: "all" } })),
    });
    const result = await provider.callTool("change_event", {
      ...ONE,
      span: "all",
      title: "Dentist",
    });
    expect(result.structuredContent).toMatchObject({ span: "all" });
    expect(fake.calls.at(-1)?.input).toMatchObject({ span: "all", occurrence: AT });
  });

  test("a delete of one repeat, and of every repeat", async () => {
    const { fake, provider } = setup({
      answer: granted((_op, input) => ({
        result: {
          deleted: true,
          id: "E1",
          title: "Stand-up",
          span: input.span,
          occurrence: "2026-05-04T14:30:00-05:00",
        },
      })),
    });
    const one = await provider.callTool("delete_event", ONE);
    expect(one.structuredContent).toMatchObject({ span: "this" });
    const all = await provider.callTool("delete_event", { ...ONE, span: "all" });
    expect(all.structuredContent).toMatchObject({ span: "all" });
    expect(fake.ops().filter((op) => op === "delete_event")).toHaveLength(2);
  });

  test("the list says which events repeat", async () => {
    const listed = { ...CHANGED, location: null, repeats: true };
    const { provider } = setup({
      answer: granted(() => ({ result: { events: [listed], more: false } })),
    });
    const result = await provider.callTool("list_events", {
      start: "2026-05-04",
      end: "2026-05-05",
    });
    expect(result.isError).toBe(false);
    // Without `repeats`, the shape check refuses the result.
    const { provider: old } = setup({
      answer: granted(() => ({
        result: { events: [{ ...CHANGED, location: null }], more: false },
      })),
    });
    const refused = await old.callTool("list_events", { start: "2026-05-04", end: "2026-05-05" });
    expect(refused.isError).toBe(true);
  });

  test("the descriptions tell the bot to ask before every repeat", async () => {
    const { provider } = setup();
    const tools = await provider.listTools();
    const change = tools.find((t) => t.name === "change_event");
    const schema = change?.inputSchema as {
      properties: Record<string, { enum?: string[]; default?: string; description?: string }>;
      required: string[];
    };
    expect(schema.required).toEqual(["id", "calendar", "occurrence"]);
    expect(schema.properties.span).toMatchObject({ enum: ["this", "all"], default: "this" });
    expect(schema.properties.span?.description).toContain("Ask the user which one they mean");
    expect(change?.description).toContain("only the repeat");
    expect(tools.find((t) => t.name === "delete_event")?.description).toContain("every repeat");
  });
});

describe("the approval card", () => {
  test("names the real title and says only this one, with the date", async () => {
    const { fake, provider } = setup({
      answer: granted(() => ({ result: { title: "Dentist", repeats: true } })),
    });
    await provider.status();
    const line = await provider.describeCall("delete_event", ONE);
    expect(line).toBe(`Delete "Dentist" in "Home", only this one on ${cardDate(OCCURRENCE)}.`);
    expect(cardDate(OCCURRENCE)).toBe("Mon, May 4, 2026 at 2:30 PM");
    expect(fake.calls.at(-1)).toMatchObject({
      op: "describe_event",
      input: { id: "E1", calendar: "Home", occurrence: AT },
    });
  });

  test("says every repeat, and what a change sets", async () => {
    const { provider } = setup({
      answer: granted(() => ({ result: { title: "Stand-up", repeats: true } })),
    });
    await provider.status();
    expect(await provider.describeCall("delete_event", { ...ONE, span: "all" })).toBe(
      'Delete "Stand-up" in "Home", every repeat.',
    );
    expect(
      await provider.describeCall("change_event", {
        ...ONE,
        span: "all",
        start: "2026-05-04T15:00",
        location: "",
      }),
    ).toBe(
      'Change "Stand-up" in "Home", every repeat: new start Mon, May 4, 2026 at 3:00 PM, place removed.',
    );
  });

  test('"all" on an event that does not repeat says only this one', async () => {
    const { provider } = setup({
      answer: granted(() => ({ result: { title: "Lunch", repeats: false } })),
    });
    await provider.status();
    expect(await provider.describeCall("delete_event", { ...ONE, span: "all" })).toBe(
      `Delete "Lunch" in "Home", only this one on ${cardDate(OCCURRENCE)}.`,
    );
  });

  test("first card of a daemon run: reads the access without a prompt, then looks it up", async () => {
    const { fake, provider } = setup({
      answer: granted(() => ({ result: { title: "Dentist", repeats: false } })),
    });
    expect(await provider.describeCall("delete_event", ONE)).toContain('"Dentist"');
    expect(fake.ops()).toEqual(["status", "describe_event"]);
  });

  test("without access it never asks macOS and names the event by id", async () => {
    let status = "granted";
    const { fake, provider } = setup({
      answer: (call) =>
        call.op === "status" || call.op === "request_access"
          ? { result: { status } }
          : { denied: { entity: "event", status: "denied" } },
    });
    await provider.status();
    status = "denied";
    await provider.callTool("delete_event", ONE).catch(() => {});
    fake.calls.length = 0;
    const line = await provider.describeCall("delete_event", ONE);
    expect(line).toBe(
      `Delete the event with id "E1" in "Home", only this one on ${cardDate(OCCURRENCE)}.`,
    );
    expect(fake.ops()).toEqual(["status"]);
  });

  test("a failed lookup, bad input, and other tools", async () => {
    const { provider } = setup({ answer: granted(() => ({ problem: "No such event." })) });
    await provider.status();
    expect(await provider.describeCall("delete_event", ONE)).toContain('the event with id "E1"');
    expect(await provider.describeCall("delete_event", { id: "E1" })).toBeNull();
    expect(await provider.describeCall("add_event", {})).toBeNull();
    expect(await provider.describeCall("list_events", {})).toBeNull();
  });

  test("on the AppleScript path the lookup is a read-only script", async () => {
    const { osascript, provider } = setup({
      build: { ok: false, fallback: "no_xcode", detail: "no Xcode" },
      osascript: () => printed({ result: { title: "Dentist", repeats: true } }),
    });
    expect(await provider.describeCall("delete_event", { ...ONE, span: "all" })).toBe(
      'Delete "Dentist" in "Home", every repeat.',
    );
    expect(osascript.requests.at(-1)?.source).toContain("for an approval card. Reads only.");
  });

  test("a long title is cut, and line breaks become spaces", () => {
    const title = `Board\nmeeting ${"x".repeat(200)}`;
    const line = eventCardLine("delete_event", { ...ONE, span: "this" }, { title, repeats: false });
    expect(line).toContain('"Board meeting xxx');
    expect(line).toContain('…"');
    expect(line).not.toContain("\n");
  });
});

// ---- The AppleScript scripts against a fake Calendar ----

interface FakeEvent {
  uid: string;
  summary: string;
  start: Date;
  end: Date;
  recurrence: string | null;
  deleted?: boolean;
}

function scriptingCalendar(events: FakeEvent[]) {
  const asEvent = (e: FakeEvent) => {
    const object: Record<string, unknown> = {
      uid: () => e.uid,
      summary: () => e.summary,
      recurrence: () => e.recurrence,
      alldayEvent: () => false,
      delete: () => {
        e.deleted = true;
      },
    };
    for (const [key, field] of [
      ["startDate", "start"],
      ["endDate", "end"],
    ] as const) {
      Object.defineProperty(object, key, {
        get: () => () => e[field],
        set: (value: Date) => {
          e[field] = value;
        },
      });
    }
    Object.defineProperty(object, "summary", {
      get: () => () => e.summary,
      set: (value: string) => {
        e.summary = value;
      },
    });
    return object;
  };
  const home = {
    name: () => "Home",
    events: {
      whose: ({ uid }: { uid: string }) => {
        const found = events.filter((e) => e.uid === uid).map(asEvent);
        return Object.assign(found, {});
      },
    },
  };
  return {
    calendars: {
      whose: ({ name }: { name: string }) => (name === "Home" ? [home] : []),
    },
  };
}

function appleScriptProvider(events: FakeEvent[]) {
  const runner = fakeRunner((request) => {
    const app = scriptingCalendar(events);
    const run = new Function("Application", `${request.source}\nreturn run();`);
    return printed(JSON.parse(run(() => app) as string));
  });
  return new MacAppProvider(calendar, { runner, platform: "darwin", appExists: () => true });
}

describe("span through AppleScript", () => {
  const series = (): FakeEvent => ({
    uid: "E1",
    summary: "Stand-up",
    start: new Date(2026, 4, 1, 9, 30),
    end: new Date(2026, 4, 1, 9, 45),
    recurrence: "FREQ=DAILY",
  });

  test('refuses "this" for a repeating event and changes nothing', async () => {
    const event = series();
    const provider = appleScriptProvider([event]);
    const result = await provider.callTool("delete_event", ONE);
    expect(result.isError).toBe(true);
    expect(result.text).toBe(
      'This is a repeating event. Through AppleScript, KivoBot can only delete every repeat at once. Ask the user, then use span "all" to delete every repeat.',
    );
    expect(event.deleted).toBeUndefined();
    const change = await provider.callTool("change_event", { ...ONE, title: "X" });
    expect(change.text).toContain("can only change every repeat");
    expect(event.summary).toBe("Stand-up");
  });

  test('"all" deletes the series and says so', async () => {
    const event = series();
    const result = await appleScriptProvider([event]).callTool("delete_event", {
      ...ONE,
      span: "all",
    });
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toMatchObject({ deleted: true, span: "all" });
    expect(event.deleted).toBe(true);
  });

  test('"all" moves every repeat by the same amount as the named one', async () => {
    const event = series();
    // The repeat on May 4 at 9:30 moves to 10:00: the series moves by 30 minutes.
    const result = await appleScriptProvider([event]).callTool("change_event", {
      id: "E1",
      calendar: "Home",
      occurrence: "2026-05-04T09:30",
      span: "all",
      start: "2026-05-04T10:00",
    });
    expect(result.isError).toBe(false);
    expect(event.start).toEqual(new Date(2026, 4, 1, 10, 0));
    expect(event.end).toEqual(new Date(2026, 4, 1, 10, 15));
  });

  test("a single event is changed with span this, on its own day only", async () => {
    const single: FakeEvent = {
      uid: "E1",
      summary: "Dentist",
      start: new Date(2026, 4, 4, 14, 30),
      end: new Date(2026, 4, 4, 15, 30),
      recurrence: null,
    };
    const provider = appleScriptProvider([single]);
    const moved = await provider.callTool("change_event", { ...ONE, start: "2026-05-04T16:00" });
    expect(moved.structuredContent).toMatchObject({ span: "this" });
    // A new start alone keeps the length.
    expect(single.end).toEqual(new Date(2026, 4, 4, 17, 0));
    const wrongDay = await provider.callTool("delete_event", {
      ...ONE,
      occurrence: "2026-05-05T16:00",
    });
    expect(wrongDay.text).toBe(
      "That calendar has no event with that id on that day. List events again.",
    );
    expect(single.deleted).toBeUndefined();
  });
});

describe("other review fixes", () => {
  test("a binary that changed is built again before it runs", async () => {
    // The first build finds the binary on disk, which someone then changed. The second
    // build, before the start, puts back the one KivoBot builds.
    let builds = 0;
    const { fake, provider } = setup({
      intact: () => builds >= 2,
      build: () => {
        builds += 1;
        return { ok: true, binary: "/fake/kivobot-eventkit", built: builds >= 2, ms: 1 };
      },
    });
    expect(await provider.status()).toEqual({ state: "ready" });
    expect(fake.source.builds).toBe(2);
    expect(fake.ops()).toEqual(["request_access"]);
  });

  test("when it cannot be built again, nothing runs and AppleScript takes over", async () => {
    let builds = 0;
    const { fake, osascript, provider } = setup({
      intact: () => false,
      build: () =>
        ++builds === 1
          ? { ok: true, binary: "/fake/kivobot-eventkit", built: false, ms: 0 }
          : { ok: false, fallback: "helper_failed", detail: "swiftc ended with 1" },
    });
    await provider.callTool("list_events", { start: "2026-05-04", end: "2026-05-05" });
    expect(fake.calls).toHaveLength(0);
    expect(osascript.requests).toHaveLength(1);
    expect(provider.access()).toEqual({
      path: "applescript",
      fallback: "helper_failed",
      denied: false,
    });
  });

  test("a status read that runs out of time is not called a prompt", async () => {
    const { provider } = setup({ answer: (call) => (call.op === "status" ? timedOut() : {}) });
    const error = await provider
      .callTool("list_events", { start: "2026-05-04", end: "2026-05-05" })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(error).toBeInstanceOf(AppGatewayError);
    expect((error as AppGatewayError).message).toBe(
      "KivoBot Calendar helper did not answer within 15 seconds. Nothing was changed. Try again.",
    );
  });

  test("an unanswered prompt on the first call still says so", async () => {
    const { provider } = setup({
      answer: (call) =>
        call.op === "status" ? { result: { status: "not_determined" } } : timedOut(),
    });
    const error = await provider
      .callTool("list_events", { start: "2026-05-04", end: "2026-05-05" })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect((error as AppGatewayError).message).toContain("Ask the user to choose Allow");
  });
});
