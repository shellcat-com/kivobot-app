import { describe, expect, test } from "bun:test";
import type { Item } from "@kivobot/contracts";
import { makeItem } from "../runs";
import { type Harness, harness } from "../runs/test-harness";
import { sharesOf } from "../shares";
import {
  CHAT_READ_CHARS,
  chatReadPage,
  exportChat,
  HANDOFF_PART_CHARS,
  HANDOFF_REQUEST_CHARS,
  handoffOf,
  handoffPart,
} from ".";

// Hand-off (master plan 4.18) on the scripted engine and a fake clock.

function setup() {
  const h = harness();
  const shares = sharesOf(h.runtime);
  const handoff = handoffOf(h.runtime);
  shares.start();
  handoff.start();
  const researcher = h.newBot("Researcher");
  return {
    h,
    researcher,
    service: handoff.service,
    stop() {
      handoff.stop();
      shares.stop();
    },
  };
}

/** One finished exchange in Kivo's chat. */
async function exchange(h: Harness, ask: string, answer: string): Promise<void> {
  const { run } = h.send(ask);
  await h.until(() => h.status(run.id) === "running");
  const session = h.engine.last();
  session.emit({
    type: "tool_start",
    callId: `c-${ask}`,
    toolKind: "search",
    title: "Search the web",
    input: {},
  });
  session.emit({ type: "tool_end", callId: `c-${ask}`, status: "completed", output: "ok" });
  session.emit({ type: "text_done", text: answer });
  session.end();
  await h.until(() => h.status(run.id) === "completed");
}

function notesOf(h: Harness, botId: string, kind: string) {
  return h
    .chat(botId)
    .filter((i): i is Extract<Item, { kind: "note" }> => i.kind === "note" && i.note === kind);
}

describe("chat.handOff (master plan 4.18)", () => {
  test("queues one run on the target with the note and the included part, and marks both chats", async () => {
    const { h, researcher, service, stop } = setup();
    await exchange(h, "Find papers on sleep", "Here are three papers.");
    await exchange(h, "Summarise the second", "It says naps help.");

    const run = service.handOff({
      fromBotId: h.bot.id,
      toBotId: researcher.id,
      note: "Dig deeper into this\nand check the sources",
      include: "last_task",
    });
    expect(run).toMatchObject({ botId: researcher.id, trigger: "handoff" });
    const handoffRuns = h.store.runs
      .listRecent({ limit: 50 })
      .filter((r) => r.botId === researcher.id);
    expect(handoffRuns.map((r) => r.id)).toEqual([run.id]);

    const stored = h.run(run.id);
    expect(stored.request.split("\n")[0]).toBe("Handed over from Kivo: Dig deeper into this");
    expect(stored.request).toContain(
      "The user's note:\nDig deeper into this\nand check the sources",
    );
    expect(stored.request).toContain("From Kivo's chat (the last task):");
    expect(stored.request).toContain("User: Summarise the second");
    expect(stored.request).toContain("Kivo: It says naps help.");
    expect(stored.request).not.toContain("Find papers on sleep");
    expect(stored.request).toContain('chat_read (bot "Kivo")');

    // The target may read the source's chat now.
    expect(sharesOf(h.runtime).service.canRead(researcher.id, h.bot.id)).toBe(true);
    expect(sharesOf(h.runtime).service.list(researcher.id)[0]?.reason).toBe("handoff");

    const [incoming] = notesOf(h, researcher.id, "handoff_in");
    expect(incoming).toMatchObject({
      ref: h.bot.id,
      text: "Handed over from Kivo.\n> Dig deeper into this\n> and check the sources",
    });
    const [out] = notesOf(h, h.bot.id, "handoff_out");
    expect(out?.ref).toBe(researcher.id);
    expect(stored.triggerRef).toBe(out?.id ?? "missing");

    // The source's note follows the target's run.
    const session = h.engineB.last();
    await h.until(() => session.turns.length === 1, "the target's turn");
    expect(session.turns[0]?.text).toBe(stored.request);
    expect(notesOf(h, h.bot.id, "handoff_out")[0]?.text).toBe(
      "Handed to Researcher.\n> Dig deeper into this\n> and check the sources\nWorking on it.",
    );
    session.emit({
      type: "approval_request",
      requestId: "a1",
      callId: null,
      toolKind: "shell",
      title: "Run",
      detail: "ls",
      canAlwaysAllow: false,
    });
    await h.until(() => h.status(run.id) === "waiting_approval");
    expect(notesOf(h, h.bot.id, "handoff_out")[0]?.text.endsWith("\nNeeds you.")).toBe(true);
    const card = h.store.approvals.listByStatus(["pending"])[0];
    await h.runtime.orchestrator.respondApproval(card?.id ?? "", "allow_once");
    session.emit({
      type: "text_done",
      text: "Found two more sources.\nBoth agree.\n\nDetails follow.\nLine four.\nLine five.",
    });
    session.end();
    await h.until(() => h.status(run.id) === "completed");
    expect(notesOf(h, h.bot.id, "handoff_out")[0]?.text).toBe(
      "Handed to Researcher.\n> Dig deeper into this\n> and check the sources\nDone.\n\nFound two more sources.\nBoth agree.\nDetails follow.\nLine four.",
    );
    expect(h.events.some((e) => e.type === "item.updated" && e.item.id === out?.id)).toBe(true);
    stop();
  });

  test("a failed or stopped target run shows in the source's note", async () => {
    const { h, researcher, service, stop } = setup();
    const run = service.handOff({ fromBotId: h.bot.id, toBotId: researcher.id, include: "all" });
    await h.until(() => h.status(run.id) === "running");
    h.engineB.last().end("failed", "boom");
    await h.until(() => h.status(run.id) === "failed");
    expect(notesOf(h, h.bot.id, "handoff_out")[0]?.text).toBe(
      "Handed to Researcher.\nFailed: The turn failed: boom.",
    );
    stop();
  });

  test("a hand-off to the same bot or a missing bot is refused, and nothing is stored", () => {
    const { h, service, stop } = setup();
    expect(() =>
      service.handOff({ fromBotId: h.bot.id, toBotId: h.bot.id, include: "all" }),
    ).toThrow("Pick another bot");
    expect(() =>
      service.handOff({ fromBotId: h.bot.id, toBotId: "missing", include: "all" }),
    ).toThrow("was not found");
    expect(h.store.shareGrants.listForBot(h.bot.id)).toEqual([]);
    expect(notesOf(h, h.bot.id, "handoff_out")).toEqual([]);
    stop();
  });

  test("an empty chat hands off the note alone", async () => {
    const { h, researcher, service, stop } = setup();
    const run = service.handOff({
      fromBotId: h.bot.id,
      toBotId: researcher.id,
      note: "Start fresh",
      include: "last_answer",
    });
    expect(h.run(run.id).request).toContain("Kivo's chat has nothing to include yet.");
    stop();
  });
});

describe("the included part and the transcripts", () => {
  function fill(h: Harness, count: number, size: number): void {
    let at = h.clock.now();
    for (let i = 0; i < count; i++) {
      for (const kind of ["user_message", "bot_message"] as const) {
        at += 1_000;
        const text = `${kind === "user_message" ? "ask" : "answer"} ${i} ${"x".repeat(size)}`;
        const item =
          kind === "user_message"
            ? makeItem(
                kind,
                { botId: h.bot.id, runId: null, sessionId: null },
                { text, queued: false },
                at,
              )
            : makeItem(
                kind,
                { botId: h.bot.id, runId: null, sessionId: null },
                { text, streaming: false },
                at,
              );
        h.store.items.insert(item);
      }
    }
  }

  test("each choice is cut to 6,000 characters: the whole chat keeps its end, the last answer its start", () => {
    const h = harness();
    fill(h, 40, 300);
    const bot = h.bot;
    const all = handoffPart(h.store, bot, "all");
    expect(all.length).toBeLessThanOrEqual(HANDOFF_PART_CHARS);
    expect(all.startsWith("[The start of the chat is left out.]")).toBe(true);
    expect(all).toContain("answer 39");
    expect(all).not.toContain("ask 0 ");

    const task = handoffPart(h.store, bot, "last_task");
    expect(task.startsWith("User: ask 39")).toBe(true);
    expect(task).toContain("Kivo: answer 39");

    h.clock.advance(3_600_000);
    fill(h, 1, 9_000);
    const answer = handoffPart(h.store, bot, "last_answer");
    expect(answer.length).toBe(HANDOFF_PART_CHARS);
    expect(answer.startsWith("answer 0 xxx")).toBe(true);
    expect(answer.endsWith("[The rest is left out.]")).toBe(true);
  });

  test("the whole request holds at most 6,000 characters: the note is kept and the part gets the rest", () => {
    const h = harness();
    const handoff = handoffOf(h.runtime);
    const researcher = h.newBot("Researcher");
    fill(h, 40, 300);
    const request = (note: string, include: "all" | "last_answer") =>
      h.run(
        handoff.service.handOff({ fromBotId: h.bot.id, toBotId: researcher.id, note, include }).id,
      ).request;

    const note = `Check this\n${"n".repeat(3_000)}`;
    const whole = request(note, "all");
    expect(whole.length).toBeLessThanOrEqual(HANDOFF_REQUEST_CHARS);
    expect(whole.length).toBeGreaterThan(HANDOFF_REQUEST_CHARS - 10);
    expect(whole).toContain(`The user's note:\n${note}\n`);
    expect(whole).toContain("[The start of the chat is left out.]");
    expect(whole).toContain("answer 39");
    expect(whole).toContain('chat_read (bot "Kivo")');

    // A note that is too long alone is cut, with a marker, and the part is left out.
    const long = request(`Check this ${"n".repeat(9_000)}`, "last_answer");
    expect(long.length).toBeLessThanOrEqual(HANDOFF_REQUEST_CHARS);
    expect(long.split("\n")[0]?.length).toBeLessThan(160);
    expect(long).toContain("[The rest of the note is left out.]");
    expect(long).toContain("[Left out: the note took the room.]");
    expect(long).toContain('chat_read (bot "Kivo")');
    handoff.stop();
  });

  test("chat_read's page holds at most 8,000 characters, newest kept, and says where to go on", () => {
    const h = harness();
    fill(h, 30, 400);
    const page = chatReadPage(h.store, h.bot, { count: 200 }, "UTC");
    expect(page.text.length).toBeLessThanOrEqual(CHAT_READ_CHARS);
    expect(page.text).toContain("answer 29");
    expect(page.hasMore).toBe(true);
    expect(page.text).toContain(`before "${page.oldestId}"`);

    const older = chatReadPage(h.store, h.bot, { count: 4, before: page.oldestId ?? "" }, "UTC");
    expect(older.count).toBe(4);
    expect(older.text).not.toContain("answer 29");

    const scout = h.newBot("Scout");
    expect(() =>
      chatReadPage(h.store, scout, { count: 5, before: page.oldestId ?? "" }, "UTC"),
    ).toThrow("That point is not in Scout's chat.");
  });

  test("attached files appear by name only, also on a message with no text (T38)", () => {
    const h = harness();
    const owner = { botId: h.bot.id, runId: null, sessionId: null };
    const file = {
      id: "01KATTACH00000000000000009",
      name: "plan.pdf",
      kind: "file" as const,
      mime: "application/pdf",
      bytes: 10,
      path: `attachments/${h.bot.id}/01KATTACH00000000000000009.pdf`,
    };
    const at = h.clock.now();
    h.store.items.insert(
      makeItem(
        "user_message",
        owner,
        { text: "Read this", queued: false, attachments: [file] },
        at,
      ),
    );
    h.store.items.insert(
      makeItem(
        "user_message",
        owner,
        { text: "", queued: false, attachments: [{ ...file, name: "photo.png" }] },
        at + 1,
      ),
    );
    const part = handoffPart(h.store, h.bot, "all");
    expect(part).toBe("User: Read this [Attached: plan.pdf]\n\nUser: [Attached: photo.png]");
    expect(part).not.toContain("attachments/");
    const page = chatReadPage(h.store, h.bot, { count: 10 }, "UTC");
    expect(page.text).toContain("User: [Attached: photo.png]");
    const md = exportChat(h.store, h.bot.id, "all", "UTC");
    expect(md).toContain("Read this\n\n- Attached: plan.pdf\n");
    expect(md).toContain("- Attached: photo.png");
  });

  test("chat.export gives the whole chat or the last answer as Markdown", async () => {
    const h = harness();
    await exchange(h, "Plan my week", "**Monday**: gym.");
    const md = exportChat(h.store, h.bot.id, "all", "UTC");
    expect(md).toBe(
      [
        "# Chat with Kivo",
        "",
        "**You** · 2026-11-23 09:00",
        "",
        "Plan my week",
        "",
        "- Tool: Search the web (completed)",
        "",
        "**Kivo** · 2026-11-23 09:00",
        "",
        "**Monday**: gym.",
        "",
      ].join("\n"),
    );
    expect(exportChat(h.store, h.bot.id, "last_answer", "UTC")).toBe("**Monday**: gym.\n");
    const scout = h.newBot("Scout");
    expect(() => exportChat(h.store, scout.id, "last_answer", "UTC")).toThrow(
      "Scout has not answered yet.",
    );
    expect(exportChat(h.store, scout.id, "all", "UTC")).toContain("_No messages yet._");
  });
});
