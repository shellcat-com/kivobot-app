import { describe, expect, test } from "bun:test";
import type { PageItem } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { extractHeadings, headingId } from "../chat/markdown";
import { context, seed } from "../chat/testing/fixtures";
import { pageFileUrl } from "./api";
import { numericColumns, parseCsv, parseCsvRows } from "./csv";
import { columnsLine, frameLoads, previewLines, rowsLine } from "./logic";
import { PageCard } from "./PageCard";
import { refusedFrame } from "./PageFrame";

// Pages in the web app (M2, T50): the CSV reader, the heading ids of the Markdown seam, the
// card's preview lines, the frame's load rule, and the card itself.

const html = (node: React.ReactNode) => renderToStaticMarkup(node as React.ReactElement);
const page = examples.items.page as PageItem;

describe("CSV", () => {
  test("RFC 4180: quotes, doubled quotes, commas and line breaks inside quotes, CRLF", () => {
    const { rows, total, widest } = parseCsvRows(
      'a,b,c\r\n1,"two, three","say ""hi"""\r\n2,"line\none",\n3',
    );
    expect(rows).toEqual([
      ["a", "b", "c"],
      ["1", "two, three", 'say "hi"'],
      ["2", "line\none", ""],
      ["3"],
    ]);
    expect(total).toBe(4);
    expect(widest).toBe(3);
  });

  test("a byte order mark goes, a last line break makes no empty row, a stray quote stays", () => {
    expect(parseCsvRows("﻿x,y\n1,2\n").rows).toEqual([
      ["x", "y"],
      ["1", "2"],
    ]);
    expect(parseCsvRows('a"b,c').rows).toEqual([['a"b', "c"]]);
    expect(parseCsvRows("").rows).toEqual([]);
  });

  test("the table keeps 1,000 rows and 50 columns and counts the rest", () => {
    const wide = Array.from({ length: 60 }, (_, i) => `c${i}`).join(",");
    const text = [wide, ...Array.from({ length: 1200 }, (_, i) => `${i},x`)].join("\n");
    const table = parseCsv(text, 1000, 50);
    expect(table.header).toHaveLength(50);
    expect(table.rows).toHaveLength(1000);
    expect(table.totalRows).toBe(1200);
    expect(table.totalColumns).toBe(60);
    expect(rowsLine(1000, 52_310)).toBe("Showing 1,000 of 52,310 rows");
    expect(rowsLine(10, 10)).toBeNull();
    expect(columnsLine(50, 60)).toBe("Showing 50 of 60 columns");
  });

  test("a column of numbers lines up on the right", () => {
    const table = parseCsv('n,name,pct\n1,a,5%\n-2.5,b,\n"1,000",c,7%', 10, 10);
    expect(numericColumns(table)).toEqual([true, false, true]);
    expect(numericColumns(parseCsv("x\n-\n", 10, 10))).toEqual([false]);
  });
});

describe("headings (the T49 seam)", () => {
  test("headingId: lower case, letters and digits, one dash per run, prefix, repeats", () => {
    const seen = new Map<string, number>();
    expect(headingId("Next step", seen)).toBe("h-next-step");
    expect(headingId("  Next   step!! ", seen)).toBe("h-next-step-2");
    expect(headingId("Café & crème", seen)).toBe("h-café-crème");
    expect(headingId("***", seen)).toBe("h-section");
    expect(headingId("", seen)).toBe("h-section-2");
    expect(headingId("x".repeat(80), seen)).toBe(`h-${"x".repeat(60)}`);
  });

  test("extractHeadings: ATX headings h1 to h4 outside fenced code, without their marks", () => {
    const md = [
      "# Plan",
      "## Goals ##",
      "```",
      "## not a heading",
      "```",
      "### Week **one** and [a link](https://x.test)",
      "##### too deep",
      "#nospace",
      "~~~md",
      "# also code",
      "~~~",
      "## Goals",
    ].join("\n");
    expect(extractHeadings(md)).toEqual([
      { id: "h-plan", text: "Plan", level: 1 },
      { id: "h-goals", text: "Goals", level: 2 },
      { id: "h-week-one-and-a-link", text: "Week one and a link", level: 3 },
      { id: "h-goals-2", text: "Goals", level: 2 },
    ]);
  });
});

describe("the card", () => {
  test("preview lines are plain text without Markdown marks", () => {
    const lines = previewLines(
      "# Launch plan\n\n> **Note** read this\n\n- [x] Done *now*\n1. `code` and [link](u)\n| a | b |\n| --- | --- |\nmore",
      6,
    );
    expect(lines).toEqual([
      "Launch plan",
      "Note read this",
      "Done now",
      "code and link",
      "a · b",
      "more",
    ]);
  });

  test("shows the title and summary as text, never as HTML", () => {
    seed({});
    const out = html(
      <PageCard
        item={{ ...page, title: "<b>Plan</b> → launch & grow", pageKind: "html" }}
        context={context}
      />,
    );
    expect(out).toContain("&lt;b&gt;Plan&lt;/b&gt; → launch &amp; grow");
    expect(out).not.toContain("<b>Plan</b>");
    expect(out).toContain("HTML page. Open it to see the page.");
    expect(out).toContain("Version 2 · Updated");
    expect(out).toContain(">Open<");
    expect(out).toContain("Open in browser");
    expect(out).toContain("Show in Finder");
    expect(out).toContain(">Copy<");
  });

  test("a missing file says so, and a page from a helper's work is one line", () => {
    seed({});
    const missing = html(<PageCard item={{ ...page, status: "missing" }} context={context} />);
    expect(missing).toContain("The file was moved or deleted. Earlier versions are still here.");
    const nested = html(<PageCard item={page} context={{ ...context, nested: true }} />);
    expect(nested).toContain("Shared a page: Launch plan");
    expect(nested).not.toContain("Open in browser");
  });

  test("an image shows from the app's own origin", () => {
    seed({});
    const out = html(<PageCard item={{ ...page, pageKind: "image" }} context={context} />);
    expect(out).toContain(`src="${pageFileUrl(page, 2)}"`);
  });

  test("on a phone, the buttons that act on the Mac's screen are not there", () => {
    seed({});
    const real = Object.getOwnPropertyDescriptor(globalThis, "window");
    // The phone listener is the only one served over HTTPS.
    Object.defineProperty(globalThis, "window", {
      value: { location: { protocol: "https:" } },
      configurable: true,
    });
    let out: string;
    try {
      out = html(<PageCard item={page} context={context} />);
    } finally {
      if (real) Object.defineProperty(globalThis, "window", real);
      else Reflect.deleteProperty(globalThis, "window");
    }
    expect(out).toContain(">Open<");
    expect(out).toContain(">Copy<");
    expect(out).not.toContain("Open in browser");
    expect(out).not.toContain("Show in Finder");
  });
});

describe("the frame", () => {
  test("a refused address: the page's own origin is a stale window, anything else a navigation", () => {
    const url = "http://localhost:50123/v/AAAAAAAAAAAAAAAAAAAAAA/counter.html";
    expect(refusedFrame(url, "http://localhost:50123")).toBe("stale");
    expect(refusedFrame(url, "http://localhost:50123/v/x/y.html")).toBe("stale");
    expect(refusedFrame(url, "http://localhost:501234")).toBe("navigated");
    expect(refusedFrame(url, "http://127.0.0.1:9/leak?d=x")).toBe("navigated");
    expect(refusedFrame(url, "https://example.test")).toBe("navigated");
    expect(refusedFrame("not a url", "http://localhost:50123")).toBe("navigated");
  });

  test("the first load is the page; a second means it went to another address", () => {
    const loads = frameLoads();
    expect(loads.onLoad()).toBe("first");
    expect(loads.onLoad()).toBe("navigated");
    expect(loads.onLoad()).toBe("navigated");
  });
});
