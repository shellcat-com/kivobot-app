import { describe, expect, test } from "bun:test";
import type { Bot, Item, ShareGrant } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { useMenusUi } from "../menus/ui";
import { NoteAndInclude, TargetRow } from "./HandOffDialog";
import { HandOffInView, HandOffOutView, parseHandOffNote } from "./HandOffNote";
import { botIdFromHash, botLink, sameSite, takeBotLinks } from "./link";
import { MentionChip, MentionPicker } from "./MentionPicker";
import { quoteText } from "./MessageActions";
import {
  afterSend,
  hasToken,
  insertAt,
  insertMention,
  keepMentioned,
  mentionCandidates,
  mentionQuery,
  removeToken,
} from "./mentions";
import { handOffTargets, handoffPart, previewOf } from "./preview";
import { grantsFor } from "./ShareGrantList";
import { oneAtATime, ownDialogOpen, quoteForNote, useHandOff } from "./store";

function bot(id: string, over: Partial<Bot> = {}): Bot {
  return {
    ...examples.bot,
    id,
    name: id[0]?.toUpperCase() + id.slice(1),
    isPrimary: false,
    job: null,
    ...over,
    status: { ...examples.bot.status, state: "idle", unread: 0, needsYou: false },
  };
}

const kivo = bot("kivo", { isPrimary: true, lastActivityAt: "2026-11-23T10:00:00.000Z" });
const researcher = bot("researcher", {
  job: "Finds sources",
  lastActivityAt: "2026-11-23T12:00:00.000Z",
});
const writer = bot("writer", { job: "Drafts posts", lastActivityAt: "2026-11-23T11:00:00.000Z" });
const all = [kivo, researcher, writer];

let n = 0;
function item(kind: "user_message" | "bot_message", text: string, over: object = {}): Item {
  n++;
  const base = kind === "user_message" ? examples.items.user_message : examples.items.bot_message;
  return { ...base, id: `i${String(n).padStart(4, "0")}`, botId: "kivo", text, ...over } as Item;
}

describe("hand-off dialog (master plan 4.18 and 8.10)", () => {
  test("lists every other bot, most recent first, and searches name and job", () => {
    expect(handOffTargets(all, "kivo", "").map((b) => b.id)).toEqual(["researcher", "writer"]);
    expect(handOffTargets(all, "kivo", "draft").map((b) => b.id)).toEqual(["writer"]);
    expect(handOffTargets(all, "kivo", "zzz")).toEqual([]);
    expect(handOffTargets([kivo], "kivo", "")).toEqual([]);
  });

  test("the preview follows the daemon's rules for each choice", () => {
    const items = [
      item("user_message", "Find three sources on paper folding."),
      item("bot_message", "Here are three sources."),
      item("user_message", "Now summarise the second."),
      item("bot_message", "The second says folds hold shape."),
      item("bot_message", "Still typing", { streaming: true }),
    ];
    expect(handoffPart(items, kivo, "last_answer")).toBe("The second says folds hold shape.");
    expect(handoffPart(items, kivo, "last_task")).toBe(
      "User: Now summarise the second.\n\nKivo: The second says folds hold shape.",
    );
    expect(handoffPart(items, kivo, "all").split("\n\n")).toHaveLength(4);
    expect(previewOf("").empty).toBe(true);
    const long = previewOf("x".repeat(7000));
    expect(long.cut).toBe(true);
    expect(long.more).toBe(6000 - 420);
    expect(long.shown.endsWith("…")).toBe(true);
  });

  test("a row shows avatar, name, job, and state", () => {
    const html = renderToStaticMarkup(
      <TargetRow
        id="row"
        bot={researcher}
        selected
        active
        onPick={() => {}}
        onConfirm={() => {}}
      />,
    );
    expect(html).toContain('role="option"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain("Researcher");
    expect(html).toContain("Finds sources");
    expect(html).toContain("Idle");
  });

  test("the note, the include choice, and the preview", () => {
    const html = renderToStaticMarkup(
      <NoteAndInclude
        id="note"
        from={kivo}
        targetName="Researcher"
        note={quoteForNote("Here are three sources.")}
        onNote={() => {}}
        include="last_task"
        onInclude={() => {}}
        onEnter={() => {}}
      />,
    );
    expect(html).toContain("&gt; Here are three sources.");
    expect(html).toContain("Last answer");
    expect(html).toContain("Last task");
    expect(html).toContain("Whole chat");
    expect(html).toMatch(/checked="" value="last_task"/);
    expect(html).toContain("What Researcher gets");
  });

  test("a second Enter before the call returns does not send a second hand-off", async () => {
    const send = oneAtATime();
    let calls = 0;
    let finish = () => {};
    const work = () => {
      calls++;
      return new Promise<void>((done) => {
        finish = done;
      });
    };
    const first = send(work);
    expect(await send(work)).toBe(false);
    expect(calls).toBe(1);
    finish();
    expect(await first).toBe(true);
    // Once it has returned, Retry may send again, and a failure does not lock the dialog.
    await send(async () => {
      calls++;
      throw new Error("offline");
    }).catch(() => {});
    expect(await send(async () => void calls++)).toBe(true);
    expect(calls).toBe(3);
  });

  test("the feature's shortcuts wait while one of its own dialogs is open", () => {
    const closed = { sheetBotId: null, renameBotId: null, avatarBotId: null };
    useMenusUi.setState({ ...closed, customSnoozeBotId: null });
    useHandOff.setState({ fromBotId: null });
    expect(ownDialogOpen()).toBe(false);
    // The hand-off dialog itself: mod+Shift+H must not open it again and lose the note.
    useHandOff.setState({ fromBotId: "kivo" });
    expect(ownDialogOpen()).toBe(true);
    useHandOff.setState({ fromBotId: null });
    for (const open of [
      { sheetBotId: "kivo" },
      { renameBotId: "kivo" },
      { avatarBotId: "kivo" },
      { customSnoozeBotId: "kivo" },
    ]) {
      useMenusUi.setState(open);
      expect(ownDialogOpen()).toBe(true);
      useMenusUi.setState({ ...closed, customSnoozeBotId: null });
    }
    expect(ownDialogOpen()).toBe(false);
  });

  test("Hand off from here quotes the message, cut short", () => {
    expect(quoteForNote("One\n\nTwo")).toBe("> One\n>\n> Two\n\n");
    const long = quoteForNote("a".repeat(400));
    expect(long.length).toBeLessThan(300);
    expect(long).toContain("…");
    expect(quoteText("Hi\nthere")).toBe("> Hi\n> there\n\n");
  });
});

describe("hand-off notes in both chats", () => {
  const out = (text: string): Item =>
    ({
      ...examples.items.note,
      note: "handoff_out",
      text,
      ref: "researcher",
      botId: "kivo",
    }) as Item;

  test("the source note reads the note, the state, and the result", () => {
    expect(
      parseHandOffNote("Handed to Researcher.\n> Check this\n> please\nWorking on it."),
    ).toEqual({
      header: "Handed to Researcher.",
      note: "Check this\nplease",
      stateLine: "Working on it.",
      state: "working",
      result: "",
    });
    const done = parseHandOffNote("Handed to Researcher.\nDone.\n\nThree sources found.");
    expect(done.state).toBe("done");
    expect(done.note).toBe("");
    expect(done.result).toBe("Three sources found.");
    expect(parseHandOffNote("Handed to R.\nFailed: no engine").state).toBe("failed");
  });

  test("the source row shows the target's avatar, the state, the result, and Open", () => {
    const html = renderToStaticMarkup(
      <HandOffOutView
        item={out("Handed to Researcher.\n> Check this\nDone.\n\nThree sources found.") as never}
        target={researcher}
      />,
    );
    expect(html).toContain("Handed to");
    expect(html).toContain("Researcher");
    expect(html).toContain("Check this");
    expect(html).toContain('data-state="done"');
    expect(html).toContain("Three sources found.");
    expect(html).toContain("Open Researcher");
  });

  test("the target row says where the work came from, with a link back", () => {
    const html = renderToStaticMarkup(
      <HandOffInView
        item={
          {
            ...out("Handed over from Kivo.\n> Check this"),
            note: "handoff_in",
            ref: "kivo",
          } as never
        }
        source={kivo}
      />,
    );
    expect(html).toContain("Handed over from");
    expect(html).toContain("Kivo");
    expect(html).toContain("Open Kivo");
  });
});

describe("mentions (master plan 4.18)", () => {
  test("@ opens the list only at the start of a word", () => {
    expect(mentionQuery("Ask @res", 8)).toEqual({ start: 4, query: "res" });
    expect(mentionQuery("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionQuery("mail@res", 8)).toBeNull();
    expect(mentionQuery("Ask @res now", 12)).toBeNull();
  });

  test("the list leaves out the bot being written to, and names match first", () => {
    expect(mentionCandidates(all, "", "kivo").map((b) => b.id)).toEqual(["researcher", "writer"]);
    expect(mentionCandidates(all, "wr", "kivo").map((b) => b.id)).toEqual(["writer"]);
    expect(mentionCandidates(all, "sources", "kivo").map((b) => b.id)).toEqual(["researcher"]);
  });

  test("a choice writes @Name, and removing the chip takes it out again", () => {
    const query = { start: 4, query: "res" };
    const next = insertMention("Ask @res about it", query, 8, "Researcher");
    expect(next.text).toBe("Ask @Researcher about it");
    expect(next.caret).toBe(16);
    expect(removeToken(next.text, "Researcher")).toBe("Ask about it");
    const name = (id: string) => (id === "researcher" ? "Researcher" : "Writer");
    expect(keepMentioned(["researcher", "writer"], next.text, name)).toEqual(["researcher"]);
  });

  test("a pasted bot link becomes the same mention", () => {
    const link = botLink("researcher", "http://127.0.0.1:47340");
    expect(link).toBe("http://127.0.0.1:47340/#bot=researcher");
    expect(botIdFromHash("#bot=researcher")).toBe("researcher");
    const known = (id: string) => id === "researcher";
    const here = "http://127.0.0.1:47340";
    expect(takeBotLinks(`See ${link} please`, known, here)).toEqual({
      ids: ["researcher"],
      text: "See please",
    });
    expect(takeBotLinks("http://127.0.0.1:47340/#bot=ghost", known, here)).toEqual({
      ids: [],
      text: "http://127.0.0.1:47340/#bot=ghost",
    });
    expect(insertAt("Ask", 3, "@Researcher ")).toEqual({ text: "Ask @Researcher ", caret: 16 });
  });

  test("only a link to this page becomes a mention", () => {
    const known = (id: string) => id === "researcher";
    const here = "http://127.0.0.1:47340";
    const taken = (link: string) => takeBotLinks(link, known, here).ids;
    // localhost and 127.0.0.1 on the same port are the same page.
    expect(taken("http://localhost:47340/#bot=researcher")).toEqual(["researcher"]);
    expect(sameSite("http://localhost:47340/", here)).toBe(true);
    // Another site, another port, or another scheme stays as text.
    for (const link of [
      "https://example.com/#bot=researcher",
      "http://127.0.0.1:9999/#bot=researcher",
      "http://localhost:9999/#bot=researcher",
      "https://127.0.0.1:47340/#bot=researcher",
      "http://127.0.0.1.example.com:47340/#bot=researcher",
    ]) {
      expect(takeBotLinks(link, known, here)).toEqual({ ids: [], text: link });
    }
    // With no page address (no browser), nothing counts.
    expect(takeBotLinks("http://127.0.0.1:47340/#bot=researcher", known, "").ids).toEqual([]);
  });

  test("a name must end where the mention ends: Research is not Researcher", () => {
    expect(hasToken("Ask @Researcher now", "Research")).toBe(false);
    expect(hasToken("Ask @Researcher now", "Researcher")).toBe(true);
    expect(hasToken("Ask @Research, then @Researcher", "Research")).toBe(true);
    expect(hasToken("Ask @Research", "Research")).toBe(true);
    expect(hasToken("Ask @Research_2", "Research")).toBe(false);
    // Removing Research leaves Researcher alone, wherever each stands.
    expect(removeToken("@Researcher and @Research go", "Research")).toBe("@Researcher and go");
    expect(removeToken("Ask @Researcher", "Research")).toBe("Ask @Researcher");
    const name = (id: string) => (id === "research" ? "Research" : "Researcher");
    expect(keepMentioned(["research", "researcher"], "Ask @Researcher", name)).toEqual([
      "researcher",
    ]);
  });

  test("after a send only the chips that were sent leave", () => {
    const name = (id: string) => ({ researcher: "Researcher", writer: "Writer" })[id] ?? null;
    // Message A went with Researcher. Writer was added for draft B while A was on its way.
    expect(afterSend(["researcher", "writer"], ["researcher"], "Then @Writer", name)).toEqual([
      "writer",
    ]);
    // A retry of A after draft B was typed: B's chip stays.
    expect(afterSend(["writer"], ["researcher"], "Then @Writer", name)).toEqual(["writer"]);
    // The new draft mentions the same bot again: its chip stays too.
    expect(afterSend(["researcher"], ["researcher"], "And @Researcher again", name)).toEqual([
      "researcher",
    ]);
    // The plain case: the box is empty and every chip was sent.
    expect(afterSend(["researcher", "writer"], ["researcher", "writer"], "", name)).toEqual([]);
  });

  test("the picker and the chip", () => {
    const list = renderToStaticMarkup(
      <MentionPicker
        id="m"
        bots={[researcher, writer]}
        active={1}
        onPick={() => {}}
        onHover={() => {}}
      />,
    );
    expect(list).toContain('role="listbox"');
    expect(list.match(/role="option"/g)).toHaveLength(2);
    expect(list).toMatch(/id="m-1"[^>]*aria-selected="true"/);
    const chip = renderToStaticMarkup(<MentionChip bot={researcher} onRemove={() => {}} />);
    expect(chip).toContain("@Researcher");
    expect(chip).toContain('aria-label="Remove Researcher"');
    expect(chip).toContain("var(--bot-");
  });
});

describe("Shared with", () => {
  test("live grants that involve the bot, soonest to end first", () => {
    const grant = (id: string, over: Partial<ShareGrant>): ShareGrant => ({
      id,
      readerBotId: "kivo",
      sourceBotId: "researcher",
      reason: "mention",
      expiresAt: "2026-11-24T10:00:00.000Z",
      ...over,
    });
    const now = Date.parse("2026-11-23T12:00:00.000Z");
    const list = [
      grant("late", { expiresAt: "2026-11-24T11:00:00.000Z" }),
      grant("early", { readerBotId: "researcher", sourceBotId: "kivo", reason: "handoff" }),
      grant("gone", { expiresAt: "2026-11-23T11:00:00.000Z" }),
      grant("other", { readerBotId: "writer", sourceBotId: "researcher" }),
    ];
    expect(grantsFor(list, "kivo", now).map((g) => g.id)).toEqual(["early", "late"]);
  });
});
