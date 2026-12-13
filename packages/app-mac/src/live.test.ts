// Live check on this Mac's real apps. Off unless KIVO_LIVE_MAC=1, because macOS shows a
// permission prompt the first time, and nobody is there to answer it during the build.
// It only reads: it counts notes and lists today's events. It never creates, changes, or
// sends anything, and it never touches Messages. Mail is searched only with KIVO_LIVE_MAIL=1.
//
//   KIVO_LIVE_MAC=1 bun test packages/app-mac/src/live.test.ts
//   KIVO_LIVE_MAC=1 KIVO_LIVE_MAIL=1 bun test packages/app-mac/src/live.test.ts -t mail

import { describe, expect, test } from "bun:test";
import { calendar, mail, notes } from "./apps";
import { MacAppProvider, scriptSource } from "./provider";
import { osascriptRunner } from "./runner";

const live = process.env.KIVO_LIVE_MAC === "1" && process.platform === "darwin";

describe.skipIf(!live)("live: this Mac", () => {
  const runner = osascriptRunner();

  test("counts notes", async () => {
    const status = await new MacAppProvider(notes, { runner }).status();
    console.log("Notes status:", status.state);
    expect(status.state).toBe("ready");
    const output = await runner.run({
      source: scriptSource("live/count_notes.js"),
      timeoutMs: 20_000,
    });
    const reply = JSON.parse(output.stdout);
    console.log("Notes count:", reply.result?.notes);
    expect(typeof reply.result?.notes).toBe("number");
  }, 90_000);

  test("lists today's events", async () => {
    const provider = new MacAppProvider(calendar, { runner });
    const today = new Date();
    const day = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const tomorrow = new Date(today.getTime() + 86_400_000);
    const result = await provider.callTool("list_events", {
      start: day(today),
      end: day(tomorrow),
    });
    const events = Array.isArray(result.structuredContent?.events)
      ? result.structuredContent.events.length
      : null;
    console.log("Calendar:", result.isError ? result.text : `${events} events today`);
    expect(result.isError).toBe(false);
  }, 90_000);
});

const liveMail = live && process.env.KIVO_LIVE_MAIL === "1";

describe.skipIf(!liveMail)("live: this Mac's Mail", () => {
  // Read only. Prints counts and timings, never a subject or an address.
  for (const query of ["the", "kivobot-no-such-words-7f3a"]) {
    test(`mail search for "${query}" answers inside the time limit`, async () => {
      const provider = new MacAppProvider(mail, { runner: osascriptRunner() });
      const started = Date.now();
      const result = await provider.callTool("search_mail", { query });
      const ms = Date.now() - started;
      const found = result.structuredContent as
        | { messages: unknown[]; more: boolean; complete: boolean; note: string | null }
        | undefined;
      console.log(
        `Mail search "${query}": ${ms} ms,`,
        result.isError
          ? `error: ${result.text}`
          : `${found?.messages.length} shown, more ${found?.more}, complete ${found?.complete}, note ${found?.note}`,
      );
      expect(result.isError).toBe(false);
      expect(ms).toBeLessThan(60_000);
    }, 90_000);
  }

  test("mail read of the newest match answers inside the time limit", async () => {
    const provider = new MacAppProvider(mail, { runner: osascriptRunner() });
    const search = await provider.callTool("search_mail", { query: "the", limit: 1 });
    const first = (search.structuredContent as { messages: Record<string, unknown>[] }).messages[0];
    if (!first) return;
    const started = Date.now();
    const result = await provider.callTool("read_mail", {
      id: first.id,
      account: first.account,
      mailbox: first.mailbox,
    });
    const ms = Date.now() - started;
    const length = String(result.structuredContent?.text ?? "").length;
    const note = result.structuredContent?.note ?? null;
    console.log(
      `Mail read: ${ms} ms,`,
      result.isError ? `error: ${result.text}` : `${length} chars, note ${note}`,
    );
    expect(result.isError).toBe(false);
    expect(ms).toBeLessThan(60_000);
  }, 150_000);

  test("mail read of each kind of message: content, raw message only, headers only", async () => {
    const runner = osascriptRunner();
    const output = await runner.run({
      source: scriptSource("live/mail_samples.js"),
      timeoutMs: 120_000,
    });
    const samples = (JSON.parse(output.stdout).result?.samples ?? {}) as Record<
      string,
      { id: number; account: string; mailbox: string }
    >;
    const provider = new MacAppProvider(mail, { runner });
    for (const kind of ["content", "source", "headers"]) {
      const sample = samples[kind];
      if (!sample) {
        console.log(`Mail read (${kind}): no such message on this Mac`);
        continue;
      }
      const started = Date.now();
      const result = await provider.callTool("read_mail", sample);
      const ms = Date.now() - started;
      const read = result.structuredContent as
        | { text: string; truncated: boolean; note: string | null }
        | undefined;
      console.log(
        `Mail read (${kind}): ${ms} ms,`,
        result.isError
          ? `error: ${result.text}`
          : `${read?.text.length} chars, truncated ${read?.truncated}, note ${read?.note}`,
      );
      expect(result.isError).toBe(false);
      // Never empty without a reason: text, or a note that says why there is none.
      expect((read?.text.trim().length ?? 0) > 0 || (read?.note ?? null) !== null).toBe(true);
      if (kind === "content") expect(read?.text.trim().length).toBeGreaterThan(0);
      if (kind === "headers") expect(read?.note).not.toBeNull();
    }
  }, 300_000);
});
