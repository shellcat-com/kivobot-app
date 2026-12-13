import { beforeEach, describe, expect, test } from "bun:test";
import type { Item, ToolCallItem } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { ActivityGroup } from "../activity/ActivityGroup";
import { DiffView } from "../activity/DiffView";
import { PlanCard } from "../activity/PlanCard";
import { ToolCard } from "../activity/ToolCard";
import { draftAfterRetry, placeholderFor } from "../composer/Composer";
import { Markdown } from "../markdown/Markdown";
import { BotMessage } from "../messages/BotMessage";
import { MessageActionButton } from "../messages/MessageActions";
import { UserMessage } from "../messages/UserMessage";
import { registerItemRenderer, registerMessageAction } from "../registry";
import { ItemList, renderItem } from "../renderItem";
import { bot, context, seed } from "./fixtures";

const html = (node: React.ReactNode) => renderToStaticMarkup(node as React.ReactElement);

function QuoteAction() {
  return (
    <MessageActionButton label="Quote in reply" onClick={() => {}}>
      Q
    </MessageActionButton>
  );
}
const items = examples.items;

function tool(id: string, patch: Partial<ToolCallItem> = {}): ToolCallItem {
  return { ...items.tool_call, id, ...patch };
}

describe("Markdown", () => {
  test("a script tag renders as inert text", () => {
    const out = html(<Markdown text={"Before <script>alert(1)</script> after"} />);
    expect(out).not.toContain("<script");
    expect(out).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  test("a javascript: link renders as plain text, with no href", () => {
    const out = html(
      <Markdown text={"[click me](javascript:alert(1)) and [ok](https://example.com)"} />,
    );
    expect(out).not.toContain("javascript:");
    expect(out).toContain('<span data-inert-link="">click me</span>');
    expect(out).toContain('href="https://example.com"');
    expect(out).toContain('rel="noreferrer noopener"');
  });

  test("raw HTML attributes never become live", () => {
    const out = html(
      <Markdown text={'<img src=x onerror="alert(1)"> <a href="javascript:x">y</a>'} />,
    );
    expect(out).not.toMatch(/<img/);
    expect(out).not.toMatch(/<a /);
  });

  test("images are not loaded; they become a link", () => {
    const out = html(<Markdown text={"![a chart](https://example.com/c.png)"} />);
    expect(out).not.toContain("<img");
    expect(out).toContain(">a chart</a>");
  });

  test("a code block has its language, a copy button, and the code font", () => {
    const out = html(<Markdown text={"```ts\nconst a = 1;\n```"} />);
    expect(out).toContain('data-testid="code-block"');
    expect(out).toContain(">ts<");
    expect(out).toContain("Copy code");
    expect(out).toContain("font-code");
    expect(out).toContain("const a = 1;");
  });

  test("half-finished Markdown while streaming still renders", () => {
    const out = html(<Markdown text={"**bold and `code"} streaming />);
    expect(out).toContain("bold and");
  });
});

describe("messages", () => {
  beforeEach(() => seed({}));

  test("a bot message is tinted with the bot's soft colour and marks streaming", () => {
    const out = html(
      <BotMessage item={{ ...items.bot_message, streaming: true }} context={context} />,
    );
    expect(out).toContain("background-color:var(--bot-teal-soft)");
    expect(out).toContain('data-streaming="true"');
    expect(out).toContain('aria-busy="true"');
  });

  test("a finished message has the actions bar with Copy", () => {
    const out = html(<BotMessage item={items.bot_message} context={context} />);
    expect(out).toContain('role="toolbar"');
    expect(out).toContain('aria-label="Copy"');
  });

  test("a registered message action joins the bar", () => {
    const off = registerMessageAction({
      id: "quote",
      order: 10,
      appliesTo: (m) => m.kind === "bot_message",
      Component: QuoteAction,
    });
    expect(html(<BotMessage item={items.bot_message} context={context} />)).toContain(
      "Quote in reply",
    );
    expect(html(<UserMessage item={items.user_message} context={context} />)).not.toContain(
      "Quote in reply",
    );
    off();
  });
});

describe("activity", () => {
  test("the activity line counts commands and edits", () => {
    const out = html(
      <ActivityGroup
        tools={[
          tool("1"),
          tool("2", { toolKind: "file_edit", title: "Edit a.ts" }),
          tool("3", { status: "failed" }),
        ]}
      />,
    );
    expect(out).toContain("Ran 2 commands, edited 1 file");
    expect(out).toContain(", 1 failed");
    expect(out).toContain('aria-expanded="false"');
  });

  test("a running tool shows its live output, opened", () => {
    const out = html(<ToolCard item={tool("r", { status: "running", output: "bun test v1\n" })} />);
    expect(out).toContain('aria-expanded="true"');
    expect(out).toContain("bun test v1");
    expect(out).toContain("Running");
  });

  test("a file edit opens to its diff, with signs as well as colour", () => {
    const diff = "--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-old\n+new";
    const out = html(
      <ToolCard item={tool("e", { toolKind: "file_edit", diff, input: { path: "x.ts" } })} />,
    );
    expect(out).toContain('data-testid="diff-view"');
    expect(out).toContain("1 added, 1 removed");
    expect(html(<DiffView diff={diff} />)).toContain("−");
  });

  test("a screen reader hears the diff lines, with Added and Removed in words", () => {
    const out = html(<DiffView diff={"--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-old\n+new"} />);
    expect(out).not.toMatch(/aria-hidden="true"[^>]*data-line|data-line[^>]*aria-hidden/);
    expect(out).not.toContain('font-code text-code" aria-hidden');
    expect(out).toContain('<span class="sr-only">Added: </span>');
    expect(out).toContain('<span class="sr-only">Removed: </span>');
  });

  test("the plan lists each step with its state in words", () => {
    const out = html(<PlanCard item={items.plan} />);
    expect(out).toContain("1 of 2 done");
    expect(out).toContain("Done: ");
    expect(out).toContain("Now: ");
  });
});

describe("renderItem", () => {
  beforeEach(() => seed({ approvals: { [examples.approval.id]: examples.approval } }));

  test("draws every item kind", () => {
    for (const item of Object.values(items) as Item[]) {
      expect(() => html(renderItem(item, context)), item.kind).not.toThrow();
    }
    expect(html(renderItem(items.helper, context))).toContain(
      "Helper on gpt-6.2-sol: Check the parser",
    );
  });

  test("a registered item renderer wins", () => {
    const off = registerItemRenderer("helper", ({ item }) => <p>Rich {item.title}</p>);
    expect(html(renderItem(items.helper, context))).toContain("Rich Check the parser");
    off();
  });

  test("nested cards show no buttons", () => {
    expect(html(renderItem(items.approval, { ...context, nested: true }))).not.toContain(
      "Allow once",
    );
  });

  test("ItemList groups tool calls the way the chat does", () => {
    const out = html(
      <ItemList items={[items.bot_message, tool("a"), tool("b")]} context={context} />,
    );
    expect(out).toContain("Ran 2 commands");
  });
});

describe("message box", () => {
  test("placeholder follows the open card", () => {
    expect(placeholderFor(bot, null)).toBe(`Message ${bot.name}`);
    expect(placeholderFor(bot, "question")).toBe("Type your answer, or talk about something else");
    expect(placeholderFor(bot, "approval")).toBe("Waiting for your answer");
  });

  test("Retry on a failed message keeps a draft typed since, and empties a copy of it", () => {
    expect(draftAfterRetry("Run the tests", "Run the tests")).toBe("");
    expect(draftAfterRetry("Run the tests  ", "Run the tests")).toBe("");
    expect(draftAfterRetry("And then deploy", "Run the tests")).toBe("And then deploy");
    expect(draftAfterRetry("", "Run the tests")).toBe("");
  });
});
