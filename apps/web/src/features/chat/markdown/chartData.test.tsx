import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CAPTION_CHAR_PX,
  LABEL_GAP_PX,
  labelStep,
  parseChart,
  scaleFor,
  shortLabel,
} from "./chartData";
import { Markdown } from "./index";

const html = (node: React.ReactNode) => renderToStaticMarkup(node as React.ReactElement);
const fence = (lang: string, body: string) => `\`\`\`${lang}\n${body}\n\`\`\``;

const BAR = {
  type: "bar",
  title: "Orders by region",
  x: ["North", "South", "East", "West"],
  series: [
    { name: "2025", values: [12, 9, 15, 7] },
    { name: "2026", values: [14, 11, 13, 10] },
  ],
  unit: "orders",
};

describe("parseChart", () => {
  test("a valid bar chart", () => {
    const out = parseChart(JSON.stringify(BAR));
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.chart.type).toBe("bar");
      expect(out.chart.series).toHaveLength(2);
      expect(out.chart.unit).toBe("orders");
    }
  });

  test("each wrong shape gives its own reason", () => {
    const reason = (value: unknown) => {
      const out = parseChart(typeof value === "string" ? value : JSON.stringify(value));
      return out.ok ? null : out.reason;
    };
    expect(reason("{ not json")).toBe("the text is not valid JSON");
    expect(reason([1, 2])).toBe("it must be one JSON object");
    expect(reason({ ...BAR, type: "pie" })).toBe('type must be "bar" or "line"');
    expect(reason({ ...BAR, title: "t".repeat(81) })).toBe(
      "the title is longer than 80 characters",
    );
    expect(reason({ ...BAR, x: [] })).toBe("x needs 1 to 60 labels");
    expect(reason({ ...BAR, x: Array.from({ length: 61 }, (_, i) => `d${i}`) })).toBe(
      "x needs 1 to 60 labels",
    );
    expect(reason({ ...BAR, series: [] })).toBe("series needs 1 to 4 entries");
    const five = Array.from({ length: 5 }, (_, i) => ({ name: `s${i}`, values: [1, 2, 3, 4] }));
    expect(reason({ ...BAR, series: five })).toBe("series needs 1 to 4 entries");
    expect(reason({ ...BAR, series: [{ values: [1, 2, 3, 4] }] })).toBe(
      "series 1 needs a name of up to 40 characters",
    );
    expect(reason({ ...BAR, series: [{ name: "A", values: [1, 2] }] })).toBe(
      'series "A" needs 4 numbers, one for each label',
    );
    expect(reason({ ...BAR, series: [{ name: "A", values: [1, "2", 3, 4] }] })).toBe(
      'series "A" needs 4 numbers, one for each label',
    );
  });
});

describe("scaleFor", () => {
  test("holds zero and ends on round ticks", () => {
    const s = scaleFor([12, 9, 15, 7]);
    expect(s.min).toBe(0);
    expect(s.max).toBeGreaterThanOrEqual(15);
    expect(s.ticks[0]).toBe(0);
    expect(s.ticks.at(-1)).toBe(s.max);
  });

  test("negative values go below zero", () => {
    const s = scaleFor([-30, 10]);
    expect(s.min).toBeLessThanOrEqual(-30);
    expect(s.ticks).toContain(0);
  });

  test("a single value and all zeros still give an axis", () => {
    expect(scaleFor([42]).max).toBeGreaterThanOrEqual(42);
    const zero = scaleFor([0, 0]);
    expect(zero.max).toBeGreaterThan(zero.min);
  });
});

describe("labelStep", () => {
  test("60 labels on a 390 px screen thin out and never overlap", () => {
    const labels = Array.from({ length: 60 }, (_, i) => `Day ${i + 1}`);
    // 390 px window, minus page gutters and the chart's padding and axis.
    const plotWidth = 390 - 32 - 24 - 60;
    const step = labelStep(labels, plotWidth);
    expect(step).toBeGreaterThan(1);
    const slot = plotWidth / labels.length;
    const widest = Math.max(...labels.map((l) => shortLabel(l).length)) * CAPTION_CHAR_PX;
    // Two shown labels are centred `step` slots apart: more than one label and the gap.
    expect(step * slot).toBeGreaterThanOrEqual(widest + LABEL_GAP_PX);
  });

  test("every label shows when there is room", () => {
    expect(labelStep(["A", "B", "C"], 600)).toBe(1);
    expect(labelStep(["Only"], 50)).toBe(1);
  });

  test("a long label is cut on the axis", () => {
    expect(shortLabel("A very long label for one day")).toHaveLength(14);
    expect(shortLabel("Short")).toBe("Short");
  });
});

describe("chart blocks in Markdown", () => {
  test("a valid chart draws an SVG, a legend in words, a toggle, and a table for screen readers", () => {
    const out = html(<Markdown text={fence("chart", JSON.stringify(BAR))} />);
    expect(out).toContain('data-testid="chart"');
    expect(out).toContain('data-chart-type="bar"');
    expect(out).toContain('data-testid="chart-svg"');
    expect(out).toContain("var(--chart-1)");
    expect(out).toContain("var(--chart-2)");
    expect(out).toContain('data-testid="chart-legend"');
    expect(out).toContain("Show as table");
    expect(out).toContain('data-testid="chart-sr-table"');
    expect(out).toContain("2026 (orders)");
    expect(out).toContain("Values in orders");
    expect(out).not.toContain('data-testid="code-block"');
  });

  test("a line chart with a single value draws one marker", () => {
    const one = { type: "line", x: ["Today"], series: [{ name: "Visits", values: [5] }] };
    const out = html(<Markdown text={fence("chart", JSON.stringify(one))} />);
    expect(out).toContain('data-chart-type="line"');
    expect(out).toContain("<circle");
    expect(out).not.toContain("<polyline");
  });

  test("an invalid chart shows its code and one line with the reason", () => {
    const out = html(<Markdown text={fence("chart", '{"type": "pie"}')} />);
    expect(out).toContain('data-testid="code-block"');
    expect(out).toContain(
      "This chart could not be drawn: type must be &quot;bar&quot; or &quot;line&quot;.",
    );
    expect(out).not.toContain('data-testid="chart-svg"');
  });

  test("while a reply streams, an unfinished chart shows only its code", () => {
    const out = html(<Markdown text={fence("chart", '{"type": "bar", "x": [')} streaming />);
    expect(out).toContain('data-testid="code-block"');
    expect(out).not.toContain("could not be drawn");
  });

  test("a csv block draws a table with number columns on the right", () => {
    const out = html(<Markdown text={fence("csv", "Region,Orders\nNorth,12\nSouth,9")} />);
    expect(out).toContain('data-testid="csv-block"');
    expect(out).toContain("<th");
    expect(out).toContain("North");
    expect(out).toContain("text-right tabular-nums");
    expect(out).not.toContain('data-testid="csv-more"');
  });

  test("a csv block stops at 200 rows and 20 columns and says so", () => {
    const header = Array.from({ length: 25 }, (_, i) => `c${i}`).join(",");
    const rows = Array.from({ length: 250 }, (_, r) =>
      Array.from({ length: 25 }, (_, c) => r * c).join(","),
    );
    const out = html(<Markdown text={fence("csv", [header, ...rows].join("\n"))} />);
    expect(out).toContain("Showing 200 of 250 rows.");
    expect(out).toContain("Showing 20 of 25 columns.");
    expect(out).not.toContain(">c20<");
  });
});
