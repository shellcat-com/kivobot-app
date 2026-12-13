import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { calloutFromLabel, calloutFromMarker, isNumberCell, numericColumns } from "./blocks";
import { extractHeadings, headingId, Markdown } from "./index";

const html = (node: React.ReactNode) => renderToStaticMarkup(node as React.ReactElement);

describe("headingId", () => {
  test("lower case, one dash per run, trimmed, prefixed", () => {
    expect(headingId("What is left?", new Map())).toBe("h-what-is-left");
    expect(headingId("  --Step 2: the data--  ", new Map())).toBe("h-step-2-the-data");
    expect(headingId("", new Map())).toBe("h-section");
    expect(headingId("!!!", new Map())).toBe("h-section");
  });

  test("cut to 60 characters", () => {
    expect(headingId("a".repeat(80), new Map())).toBe(`h-${"a".repeat(60)}`);
  });

  test("a repeat gets -2, -3", () => {
    const seen = new Map<string, number>();
    expect(headingId("Plan", seen)).toBe("h-plan");
    expect(headingId("Plan", seen)).toBe("h-plan-2");
    expect(headingId("plan!", seen)).toBe("h-plan-3");
  });
});

describe("extractHeadings", () => {
  test("ATX headings h1 to h4 outside code, in order, with shared ids", () => {
    const text = [
      "# Trip",
      "Intro",
      "## Day 1",
      "```",
      "## not a heading",
      "```",
      "### **Food**",
      "#### Day 1",
      "##### Too deep",
      "## Day 1 ##",
    ].join("\n");
    expect(extractHeadings(text)).toEqual([
      { id: "h-trip", text: "Trip", level: 1 },
      { id: "h-day-1", text: "Day 1", level: 2 },
      { id: "h-food", text: "Food", level: 3 },
      { id: "h-day-1-2", text: "Day 1", level: 4 },
      { id: "h-day-1-3", text: "Day 1", level: 2 },
    ]);
  });

  test("the document layout gives headings the same ids", () => {
    const text = "# Trip\n\n## Day 1\n\n### **Food**\n\n#### Day 1\n\n## Day 1";
    const out = html(<Markdown text={text} variant="document" />);
    for (const h of extractHeadings(text)) expect(out).toContain(`id="${h.id}"`);
    // A bubble has no ids.
    expect(html(<Markdown text={text} />)).not.toContain('id="h-');
  });

  test("setext headings count, as the renderer reads them", () => {
    const text = [
      "Trip plan",
      "=========",
      "",
      "Intro line.",
      "",
      "Day 1",
      "-----",
      "",
      "Two lines",
      "of title",
      "---",
      "",
      "## Day 1",
      "",
      "Text, then a line across the page.",
      "",
      "---",
      "",
      "- A list item",
      "---",
      "",
      "> A quote",
      "===",
      "",
      "```",
      "Not a heading",
      "===",
      "```",
      "",
      "    Code, not a heading",
      "===",
      "",
      "**Last**",
      "===",
    ].join("\n");
    const found = extractHeadings(text);
    expect(found).toEqual([
      { id: "h-trip-plan", text: "Trip plan", level: 1 },
      { id: "h-day-1", text: "Day 1", level: 2 },
      { id: "h-two-lines-of-title", text: "Two lines of title", level: 2 },
      { id: "h-day-1-2", text: "Day 1", level: 2 },
      { id: "h-last", text: "Last", level: 1 },
    ]);
    // The renderer gives the same headings the same ids, and no others.
    const out = html(<Markdown text={text} variant="document" />);
    const rendered = [...out.matchAll(/ id="(h-[^"]*)"/g)].map((m) => m[1]);
    expect(rendered).toEqual(found.map((h) => h.id));
  });

  test("in chat each message's heading ids start with its own id", () => {
    const text = "## Plan\n\nText\n\n## Plan";
    const one = html(<Markdown text={text} variant="document" idPrefix="01MSGA" />);
    const two = html(<Markdown text={text} variant="document" idPrefix="01MSGB" />);
    expect(one).toContain('id="01MSGA-h-plan"');
    expect(one).toContain('id="01MSGA-h-plan-2"');
    expect(two).toContain('id="01MSGB-h-plan"');
    expect(one).not.toContain('id="h-plan"');
    // Two replies with the same headings share no id.
    const ids = (out: string) => [...out.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]);
    expect(ids(one).filter((id) => ids(two).includes(id))).toEqual([]);
  });
});

describe("note boxes", () => {
  test("labels and markers", () => {
    expect(calloutFromLabel("Note")).toBe("note");
    expect(calloutFromLabel("Tip:")).toBe("tip");
    expect(calloutFromLabel("important")).toBe("important");
    expect(calloutFromLabel("Warning")).toBe("warning");
    expect(calloutFromLabel("Careful")).toBeNull();
    expect(calloutFromMarker("[!NOTE]\nText")?.kind).toBe("note");
    expect(calloutFromMarker("[!warning] Text")?.kind).toBe("warning");
    expect(calloutFromMarker("[!DANGER] Text")).toBeNull();
    expect(calloutFromMarker("Text [!NOTE]")).toBeNull();
  });

  test("the four kinds render as boxes with their label; a plain quote stays a quote", () => {
    const out = html(
      <Markdown
        text={[
          "> **Note** One",
          "> [!TIP]\n> Two",
          "> **Important:** Three",
          "> [!WARNING]\n> Four",
          "> Plain",
        ].join("\n\n")}
      />,
    );
    for (const kind of ["note", "tip", "important", "warning"])
      expect(out).toContain(`data-callout="${kind}"`);
    expect(out).toContain(">Important</p>");
    expect(out).not.toContain("[!TIP]");
    expect(out).not.toContain("Important:");
    expect(out).toContain("text-warning");
    expect(out).toContain("<blockquote");
    expect(out).toContain("Plain");
  });
});

describe("tables", () => {
  test("number cells", () => {
    for (const n of ["42", "-3.5", "1,200", "$4.50", "12%", "€9", "1.5k"])
      expect(isNumberCell(n)).toBe(true);
    for (const n of ["", "abc", "12 apples", "v1.2", "N/A"]) expect(isNumberCell(n)).toBe(false);
  });

  test("a column is numeric only when every body cell is a number", () => {
    expect([
      ...numericColumns([
        ["a", "1", "x"],
        ["b", "2", "3"],
      ]),
    ]).toEqual([1]);
    expect(numericColumns([]).size).toBe(0);
  });

  test("numeric columns align right with tabular numerals; the table scrolls in its box", () => {
    const out = html(<Markdown text={"| Plan | Price |\n|---|---|\n| A | $1 |\n| B | 20 |"} />);
    expect(out).toContain('aria-label="Table"');
    expect(out).toContain("overflow-x-auto");
    expect(out).toMatch(/<th[^>]*text-right tabular-nums[^>]*>Price/);
    expect(out).toMatch(/<td[^>]*text-right tabular-nums[^>]*>\$1/);
    expect(out).toMatch(/<td(?![^>]*text-right)[^>]*>A</);
  });
});

describe("checklists and code", () => {
  test("a checklist draws read-only boxes that say done or not done", () => {
    const out = html(<Markdown text={"- [x] Copy\n- [ ] Tell"} />);
    expect(out).not.toContain("<input");
    expect(out).toContain('data-checked="true"');
    expect(out).toContain('data-checked="false"');
    expect(out).toContain("Done:");
    expect(out).toContain("Not done:");
  });

  test("a code block without a language is labelled Code", () => {
    const out = html(<Markdown text={"```\nbun run dev\n```"} />);
    expect(out).toContain("<span>Code</span>");
  });
});
