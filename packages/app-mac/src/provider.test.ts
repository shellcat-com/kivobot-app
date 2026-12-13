// The provider's handling of time limits, permission errors, failures, and status, all with
// the fake runner.

import { describe, expect, test } from "bun:test";
import { AppGatewayError } from "@kivobot/app-gateway";
import { calendar, mail, messages, notes, reminders } from "./apps";
import { appNameIn, errorNumberIn, failureKind, permissionMessage } from "./errors";
import { defaultRunner, MacAppProvider, type MacProviderOptions, prepareInput } from "./provider";
import type { ScriptOutput } from "./runner";
import type { MacApp } from "./spec";
import { fakeRunner, osascriptError, printed, timedOut } from "./testing";

function provider(
  app: MacApp,
  answer: () => ScriptOutput | Promise<ScriptOutput>,
  extra: MacProviderOptions = {},
) {
  const runner = fakeRunner(answer);
  const p = new MacAppProvider(app, {
    runner,
    platform: "darwin",
    appExists: () => true,
    responsibleApp: () => "Terminal",
    ...extra,
  });
  return { p, runner };
}

const PERMISSION_TEXT =
  "macOS did not let KivoBot use Notes. Open System Settings, then Privacy & Security, then Automation. Under Terminal, turn on Notes. Then try again.";

describe("time limit", () => {
  test("a call that reaches 20 seconds fails with a clear timeout error", async () => {
    const { p } = provider(notes, timedOut);
    const error = await p.callTool("search_notes", { query: "x" }).catch((e) => e);
    expect(error).toBeInstanceOf(AppGatewayError);
    expect(error.code).toBe("timeout");
    expect(error.message).toBe("Notes did not answer within 20 seconds.");
  });

  test("a change that times out says it may still happen", async () => {
    const { p } = provider(reminders, timedOut);
    const error = await p.callTool("add_reminder", { title: "x" }).catch((e) => e);
    expect(error.code).toBe("timeout");
    expect(error.message).toBe(
      "Reminders did not answer within 20 seconds. Reminders can be slow with many reminders. The change may still happen. Check Reminders before you try again.",
    );
  });

  test("an Apple event timeout inside the script is the same timeout error", async () => {
    const { p } = provider(calendar, () =>
      printed({ failure: { number: -1712, message: "AppleEvent timed out." } }),
    );
    const error = await p
      .callTool("list_events", { start: "2026-11-24", end: "2026-11-25" })
      .catch((e) => e);
    expect(error.code).toBe("timeout");
    expect(error.message).toStartWith("Calendar did not answer within 60 seconds.");
  });

  test("Mail and Calendar calls get 60 seconds; the other apps keep 20", async () => {
    const limits: Record<string, number | undefined> = {};
    for (const [app, tool, args] of [
      [mail, "search_mail", { query: "x" }],
      [calendar, "list_events", { start: "2026-11-24", end: "2026-11-25" }],
      [notes, "search_notes", { query: "x" }],
      [reminders, "list_reminders", {}],
    ] as const) {
      const { p, runner } = provider(app, () => printed({ result: {} }));
      await p.callTool(tool, args);
      limits[app.id] = runner.requests[0]?.timeoutMs;
    }
    expect(limits).toEqual({ mail: 60_000, calendar: 60_000, notes: 20_000, reminders: 20_000 });
  });

  test("a Mail call that reaches its limit says 60 seconds", async () => {
    const { p } = provider(mail, timedOut);
    const error = await p.callTool("search_mail", { query: "x" }).catch((e) => e);
    expect(error.code).toBe("timeout");
    expect(error.message).toBe(
      "Mail did not answer within 60 seconds. Mail can be slow with a large mailbox.",
    );
  });

  test("the runner gets the time limit", async () => {
    const { p, runner } = provider(notes, () => printed({ result: { notes: [], more: false } }), {
      callTimeoutMs: 1_234,
    });
    await p.callTool("search_notes", { query: "x" });
    expect(runner.requests[0]?.timeoutMs).toBe(1_234);
  });
});

describe("permission errors", () => {
  test("a refused Apple event caught by the script names the program and the setting", async () => {
    const { p } = provider(notes, () =>
      printed({
        failure: { number: -1743, message: "Not authorized to send Apple events to Notes." },
      }),
    );
    const error = await p.callTool("search_notes", { query: "x" }).catch((e) => e);
    expect(error).toBeInstanceOf(AppGatewayError);
    expect(error.code).toBe("refused");
    expect(error.message).toBe(PERMISSION_TEXT);
  });

  test("the same error printed by osascript gives the same message", async () => {
    const { p } = provider(notes, () =>
      osascriptError("Not authorized to send Apple events to Notes.", -1743),
    );
    const error = await p.callTool("read_note", { id: "n1" }).catch((e) => e);
    expect(error.message).toBe(PERMISSION_TEXT);
  });

  test("when no app started KivoBot, the message says so in plain words", async () => {
    const { p } = provider(
      messages,
      () => printed({ failure: { number: -1744, message: "consent required" } }),
      { responsibleApp: () => null },
    );
    const error = await p.callTool("send_message", { to: "+15550100", text: "hi" }).catch((e) => e);
    expect(error.message).toBe(
      "macOS did not let KivoBot use Messages. Open System Settings, then Privacy & Security, then Automation. Under the program that started KivoBot, turn on Messages. Then try again.",
    );
  });

  test("the message never holds the tool's arguments", async () => {
    const { p } = provider(mail, () =>
      osascriptError("Not authorized to send Apple events to Mail.", -1743),
    );
    const error = await p
      .callTool("send_mail", {
        to: ["secret-person@example.com"],
        subject: "Secret plan",
        body: "x",
      })
      .catch((e) => e);
    expect(error.message).not.toContain("secret");
    expect(error.message).not.toContain("Secret");
  });
});

describe("other script outcomes", () => {
  test("a problem the script explains is an error result for the bot", async () => {
    const { p } = provider(notes, () => printed({ problem: "That note is locked." }));
    const result = await p.callTool("read_note", { id: "n1" });
    expect(result.isError).toBe(true);
    expect(result.text).toBe("That note is locked.");
  });

  test("a missing item is a plain error result", async () => {
    const { p } = provider(reminders, () =>
      printed({ failure: { number: -1728, message: "Can't get object." } }),
    );
    const result = await p.callTool("complete_reminder", { id: "r1" });
    expect(result).toMatchObject({
      isError: true,
      text: "Reminders could not find that item. It may have been deleted.",
    });
  });

  test("an unexpected failure gives its first line, short", async () => {
    const { p } = provider(notes, () => ({
      stdout: "",
      stderr: "123:456: execution error: Error: Something odd happened. (-2700)\nmore\n",
      exitCode: 1,
      timedOut: false,
    }));
    const result = await p.callTool("search_notes", { query: "x" });
    expect(result.text).toBe("Notes could not do that: Something odd happened. (-2700)");
  });

  test("output that is not JSON is an error result", async () => {
    const { p } = provider(notes, () => ({
      stdout: "hello",
      stderr: "",
      exitCode: 0,
      timedOut: false,
    }));
    const result = await p.callTool("search_notes", { query: "x" });
    expect(result).toMatchObject({
      isError: true,
      text: "Notes sent back something KivoBot could not read.",
    });
  });

  test("an unknown tool is not found", async () => {
    const { p } = provider(notes, () => printed({ result: {} }));
    const error = await p.callTool("format_disk", {}).catch((e) => e);
    expect(error.code).toBe("not_found");
  });

  test("a Mac without the app refuses the call before any script runs", async () => {
    const { p, runner } = provider(notes, () => printed({ result: {} }), {
      appExists: () => false,
    });
    const error = await p.callTool("search_notes", { query: "x" }).catch((e) => e);
    expect(error.code).toBe("not_available");
    expect(runner.requests).toHaveLength(0);
  });

  test("close() stops a running script, and the provider works again afterwards", async () => {
    let calls = 0;
    const { p } = provider(notes, () => printed({ result: { notes: [], more: false } }));
    const slow = new MacAppProvider(notes, {
      platform: "darwin",
      appExists: () => true,
      runner: {
        run: (request) =>
          new Promise((_resolve, reject) => {
            calls++;
            request.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      },
    });
    const pending = slow.callTool("search_notes", { query: "x" }).catch((e) => e);
    await Bun.sleep(5);
    await slow.close();
    const error = await pending;
    expect(error).toBeInstanceOf(AppGatewayError);
    expect(error.message).toBe("The call to Notes was stopped.");
    expect(calls).toBe(1);
    expect((await p.callTool("search_notes", { query: "x" })).isError).toBe(false);
  });

  test("a caller's abort signal stops the script", async () => {
    const controller = new AbortController();
    const p = new MacAppProvider(notes, {
      platform: "darwin",
      appExists: () => true,
      runner: {
        run: (request) =>
          new Promise((_resolve, reject) => {
            request.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      },
    });
    const pending = p
      .callTool("search_notes", { query: "x" }, { signal: controller.signal })
      .catch((e) => e);
    controller.abort();
    expect((await pending).message).toBe("The call to Notes was stopped.");
  });
});

describe("status()", () => {
  test("ready when the status script answers", async () => {
    const { p, runner } = provider(notes, () => printed({ result: { accounts: 1 } }));
    expect(await p.status()).toEqual({ state: "ready" });
    expect(runner.requests[0]?.source).toContain('Application("Notes").accounts.length');
    expect(runner.requests[0]?.timeoutMs).toBe(60_000);
  });

  test("needs permission when macOS refuses, with the plain message", async () => {
    const { p } = provider(notes, () =>
      osascriptError("Not authorized to send Apple events to Notes.", -1743),
    );
    expect(await p.status()).toEqual({ state: "needs_permission", message: PERMISSION_TEXT });
  });

  test("needs permission when the app does not answer, which is what an open prompt looks like", async () => {
    const { p } = provider(notes, timedOut);
    expect(await p.status()).toEqual({
      state: "needs_permission",
      message:
        "Notes did not answer. If macOS shows a prompt about controlling Notes, choose Allow, then press Connect again.",
    });
  });

  test("not available when the app is missing or the system is not macOS", async () => {
    const missing = provider(notes, () => printed({ result: {} }), { appExists: () => false });
    expect(await missing.p.status()).toEqual({
      state: "not_available",
      message: "Notes is not on this Mac.",
    });
    expect(missing.runner.requests).toHaveLength(0);
    const linux = provider(notes, () => printed({ result: {} }), { platform: "linux" });
    expect(await linux.p.status()).toEqual({
      state: "not_available",
      message: "Notes on this Mac works only on macOS.",
    });
  });

  test("not available when Mail has no account or Messages has no account on", async () => {
    const m = provider(mail, () => printed({ result: { accounts: 0 } }));
    expect(await m.p.status()).toEqual({
      state: "not_available",
      message: "Mail has no account. Add one in Mail first.",
    });
    const s = provider(messages, () => printed({ result: { accounts: 0 } }));
    expect((await s.p.status()).state).toBe("not_available");
    const ok = provider(messages, () => printed({ result: { accounts: 2 } }));
    expect(await ok.p.status()).toEqual({ state: "ready" });
  });

  test("not available, with the reason, when the script fails another way", async () => {
    const { p } = provider(notes, () => osascriptError("Application isn't running.", -600));
    expect(await p.status()).toEqual({
      state: "not_available",
      message: "KivoBot could not reach Notes: Application isn't running. (-600)",
    });
  });
});

describe("input rules", () => {
  test("a bare date means local midnight", () => {
    const tool = calendar.tools.find((t) => t.name === "list_events");
    if (!tool) throw new Error("missing");
    expect(prepareInput(tool, { start: "2026-11-24", end: "2026-11-25" })).toEqual({
      start: "2026-11-24T00:00:00",
      end: "2026-11-25T00:00:00",
      limit: 100,
    });
  });

  test("Calendar refuses a range that ends first or is longer than 62 days", () => {
    const tool = calendar.tools.find((t) => t.name === "list_events");
    if (!tool) throw new Error("missing");
    expect(() => prepareInput(tool, { start: "2026-11-25", end: "2026-11-24" })).toThrow(
      "end must be after start.",
    );
    expect(() => prepareInput(tool, { start: "2026-01-01", end: "2026-06-01" })).toThrow(
      "at most 62 days",
    );
  });

  test("Change an event needs at least one field to change", () => {
    const tool = calendar.tools.find((t) => t.name === "change_event");
    if (!tool) throw new Error("missing");
    expect(() =>
      prepareInput(tool, { id: "E1", calendar: "Home", occurrence: "2026-11-26" }),
    ).toThrow("give at least one field to change.");
    // The event the bot means is named by its start, and span is "this" unless it says "all".
    expect(() => prepareInput(tool, { id: "E1", calendar: "Home", title: "X" })).toThrow(
      "occurrence",
    );
    expect(() =>
      prepareInput(tool, {
        id: "E1",
        calendar: "Home",
        occurrence: "2026-11-26",
        span: "some",
        title: "X",
      }),
    ).toThrow("span");
    expect(
      prepareInput(tool, { id: "E1", calendar: "Home", occurrence: "2026-11-26", title: "X" }).span,
    ).toBe("this");
  });

  test("a date that is not a date is refused without quoting it", () => {
    const tool = reminders.tools.find((t) => t.name === "add_reminder");
    if (!tool) throw new Error("missing");
    let message = "";
    try {
      prepareInput(tool, { title: "x", due: "next tuesday-ish" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toStartWith("Add a reminder: due must be a date");
    expect(message).not.toContain("tuesday");
  });

  test("mail addresses must look like addresses", () => {
    const tool = mail.tools.find((t) => t.name === "send_mail");
    if (!tool) throw new Error("missing");
    expect(() => prepareInput(tool, { to: ["not an address"], subject: "", body: "" })).toThrow(
      "to[0] must be an email address.",
    );
    expect(() => prepareInput(tool, { to: [], subject: "", body: "" })).toThrow(
      "to must have at least 1 item.",
    );
  });
});

describe("helpers", () => {
  test("failure kinds", () => {
    expect(failureKind(-1743, "")).toBe("permission");
    expect(
      failureKind(null, "execution error: Not authorized to send Apple events to Mail. (-1743)"),
    ).toBe("permission");
    expect(failureKind(-1712, "")).toBe("timeout");
    expect(failureKind(-600, "")).toBe("not_running");
    expect(failureKind(-1728, "")).toBe("not_found");
    expect(failureKind(-2700, "")).toBe("other");
    expect(errorNumberIn("x (-1719)")).toBe(-1719);
  });

  test("the app name comes from the outermost bundle in the path", () => {
    expect(appNameIn("/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal")).toBe(
      "Terminal",
    );
    expect(
      appNameIn(
        "/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)",
      ),
    ).toBe("Visual Studio Code");
    expect(appNameIn("/opt/homebrew/bin/bun")).toBeNull();
  });

  test("permissionMessage", () => {
    expect(permissionMessage("Notes", "Terminal")).toBe(PERMISSION_TEXT);
  });

  test("under bun test the default runner never starts osascript", async () => {
    if (process.env.KIVO_LIVE_MAC === "1") return;
    const output = await defaultRunner().run({ source: "", timeoutMs: 1_000 });
    expect(output).toEqual({
      stdout: "",
      stderr: "KivoBot does not run Mac app scripts during tests.",
      exitCode: 1,
      timedOut: false,
    });
  });
});
