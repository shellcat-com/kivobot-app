import type { Scenario } from "../scenario";

// `/mock chart [invalid|single|many|csv]` (M2, T52): replies with fenced `chart` blocks, for
// the chart drawing in replies and pages.
// - default: a bar chart with two series and a line chart,
// - invalid: one chart whose values do not match its labels, so it shows the code and why,
// - single: a bar chart with one value,
// - many: a line chart with 60 labels, for a narrow window,
// - csv: a `csv` block.

const fence = (lang: string, body: unknown) =>
  `\`\`\`${lang}\n${typeof body === "string" ? body : JSON.stringify(body, null, 2)}\n\`\`\``;

const BAR = {
  type: "bar",
  title: "Orders by region",
  x: ["North", "South", "East", "West"],
  series: [
    { name: "October", values: [120, 95, 150, 70] },
    { name: "November", values: [140, 110, 135, 98] },
  ],
  unit: "orders",
};

const LINE = {
  type: "line",
  title: "Visitors this week",
  x: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  series: [{ name: "Visitors", values: [320, 410, 380, 460, 520, 300, 280] }],
};

const INVALID = {
  type: "bar",
  title: "Orders by region",
  x: ["North", "South", "East", "West"],
  series: [{ name: "October", values: [120, 95] }],
};

const SINGLE = {
  type: "bar",
  title: "Sign-ups today",
  x: ["Today"],
  series: [{ name: "Sign-ups", values: [42] }],
};

const MANY = {
  type: "line",
  title: "Daily orders, last 60 days",
  x: Array.from({ length: 60 }, (_, i) => `Day ${i + 1}`),
  series: [
    {
      name: "Orders",
      values: Array.from({ length: 60 }, (_, i) => 40 + Math.round(20 * Math.sin(i / 5)) + i),
    },
  ],
};

const CSV = [
  "Region,October,November,Change",
  "North,120,140,17%",
  "South,95,110,16%",
  "East,150,135,-10%",
  "West,70,98,40%",
].join("\n");

export const chart: Scenario = {
  name: "chart",
  summary: "Replies with charts drawn from chart blocks (invalid, single, many, csv).",
  async run(ctx) {
    switch (ctx.args[0]) {
      case "invalid":
        await ctx.say(`Here are the orders.\n\n${fence("chart", INVALID)}`);
        return;
      case "single":
        await ctx.say(`One number so far.\n\n${fence("chart", SINGLE)}`);
        return;
      case "many":
        await ctx.say(`Orders over the last 60 days.\n\n${fence("chart", MANY)}`);
        return;
      case "csv":
        await ctx.say(`Orders by region.\n\n${fence("csv", CSV)}`);
        return;
      default:
        await ctx.say(
          [
            "November was busier than October in three of four regions.",
            "",
            fence("chart", BAR),
            "",
            "Visitors peaked on Friday.",
            "",
            fence("chart", LINE),
          ].join("\n"),
        );
    }
  },
};
