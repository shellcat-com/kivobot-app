import { beforeEach, describe, expect, test } from "bun:test";
import { NOTE_KINDS } from "@kivobot/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatHostContext } from "../host";
import { NoteRow } from "../notes/NoteRow";
import { registerNoteRenderer } from "../registry";
import { context, note, seed } from "./fixtures";

const html = (node: React.ReactNode) => renderToStaticMarkup(node);

describe("NoteRow", () => {
  beforeEach(() => seed({}));

  test("every note kind renders its text and its kind", () => {
    for (const kind of NOTE_KINDS) {
      const out = html(<NoteRow item={note(kind)} context={context} />);
      expect(out, kind).toContain(`data-note="${kind}"`);
      if (kind !== "rate_limited") expect(out, kind).toContain(`Note ${kind}`);
    }
  });

  test("a note is named for a screen reader: what it is and when, then its text", () => {
    const out = html(<NoteRow item={note("run_stopped")} context={context} />);
    expect(out).toMatch(/<span class="sr-only">Note, \d{1,2}:\d{2}[^<]*: <\/span>Note run_stopped/);
    expect(out).not.toContain(">, ");
  });

  test("a team reply renders its Markdown: a web link is a link, anything else is text", () => {
    const text =
      "Researcher replied: see [NASA](https://nasa.gov/moon), [mail](mailto:a@b.c), " +
      "[bad](javascript:alert(1)) and <b onclick=x>raw</b>";
    const out = html(<NoteRow item={note("peer_reply", { text })} context={context} />);
    expect(out).toContain('<a href="https://nasa.gov/moon"');
    expect(out).toContain(">NASA</a>");
    expect(out).not.toContain("[NASA]");
    expect(out).not.toContain("mailto:");
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("<b");
    // The daemon's own notes stay plain text.
    const plain = html(
      <NoteRow
        item={note("run_stopped", { text: "[x](https://example.com)" })}
        context={context}
      />,
    );
    expect(plain).toContain("[x](https://example.com)");
  });

  test("a new conversation is a divider", () => {
    const out = html(<NoteRow item={note("conversation_reset", { text: "" })} context={context} />);
    expect(out).toContain("New conversation");
    expect(out).toContain("bg-border");
  });

  test("card_expired offers Run again", () => {
    expect(html(<NoteRow item={note("card_expired")} context={context} />)).toContain(
      ">Run again<",
    );
  });

  test("run_failed offers Try again on the failed run", () => {
    expect(html(<NoteRow item={note("run_failed")} context={context} />)).toContain(">Try again<");
  });

  test("rate_limited names the provider, the reset time, and offers Switch provider", () => {
    const resets = new Date(Date.now() + 20 * 60_000).toISOString();
    const item = note("rate_limited", { ref: resets });
    const withHost = html(
      <ChatHostContext.Provider value={{ onSwitchProvider: () => {} }}>
        <NoteRow item={item} context={context} />
      </ChatHostContext.Provider>,
    );
    expect(withHost).toContain("Claude Code reached its usage limit. It resets in 20 minutes.");
    expect(withHost).toContain(">Switch provider<");
    const noReset = html(<NoteRow item={note("rate_limited", { ref: null })} context={context} />);
    expect(noReset).toContain("Claude Code reached its usage limit.");
    expect(noReset).not.toContain("Switch provider");
  });

  test("a registered renderer replaces the built-in row for its kind", () => {
    const off = registerNoteRenderer("app_connect", ({ item }) => <p>Custom {item.text}</p>);
    expect(html(<NoteRow item={note("app_connect")} context={context} />)).toContain(
      "Custom Note app_connect",
    );
    off();
    expect(html(<NoteRow item={note("app_connect")} context={context} />)).not.toContain("Custom");
  });
});
