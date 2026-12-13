import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import type { McpToolResult } from "../mcp-client";
import type { Scenario, ScenarioContext } from "../scenario";

// `/mock page md|html|csv|pdf|image|update|missing|big|outside` (M2, T50): writes a fixture
// file to the bot's folder and shares it through the real `page_share` tool, as an engine
// would. `update` changes the Markdown page without sharing it again, so the end of the run
// saves the new version; `missing` deletes it. `file <path>` shares a file a test put in the
// bot's folder, such as a hostile HTML page.

const PLAN_MD = `# Launch plan

A short plan for the spring launch. Each part says who does what and when.

## Goals

- Reach 500 people who build things on their own.
- Keep the first week calm: no outage, no lost data.
- Learn which two features people use most.

## Timeline

### Week 1

Write the landing page and the first guide. Ask five people to read them.

### Week 2

Open the waiting list. Answer every message within a day.

### Week 3

Invite the first 100 people. Watch the logs each morning.

## Owners

| Part | Owner | Due |
| --- | --- | --- |
| Landing page | Kivo | 3 March |
| First guide | Scout | 5 March |
| Waiting list | Kivo | 10 March |

## Risks

> **Note** The launch moves if the guide is not ready.

1. The guide takes longer than planned.
2. Too many people sign up on the first day.

## Next step

Pick the launch day.
`;

const UPDATE_MD = `
## Update

Added in a second run: the launch day is 17 March.
`;

const COUNTER_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Counter</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; margin: 24px; color: #1f2328; background: #fbfaf7; }
  h1 { font-size: 22px; margin: 0 0 12px; }
  h2 { font-size: 16px; margin: 24px 0 8px; }
  button { font: inherit; padding: 6px 14px; border-radius: 6px; border: 1px solid #b9b4aa; background: #fff; }
  output { display: inline-block; min-width: 3ch; font-weight: 600; font-variant-numeric: tabular-nums; }
  li { font-family: ui-monospace, monospace; font-size: 13px; }
</style>
</head>
<body>
<h1>Counter</h1>
<p><button id="add" type="button">Add one</button> Count: <output id="count">0</output></p>
<p><button id="leave" type="button">Go to another address</button></p>
<h2>What this page tried</h2>
<ul id="log"></ul>
<script>
  const list = document.getElementById("log");
  function log(name, result) {
    const li = document.createElement("li");
    li.dataset.check = name;
    li.textContent = name + ": " + result;
    list.append(li);
    console.log("[page] " + name + ": " + result);
  }
  document.addEventListener("securitypolicyviolation", (e) => {
    log("csp", "blocked " + e.violatedDirective + " " + e.blockedURI);
  });
  let n = 0;
  document.getElementById("add").addEventListener("click", () => {
    n += 1;
    document.getElementById("count").textContent = String(n);
  });
  document.getElementById("leave").addEventListener("click", () => {
    location.href = "https://example.com/?from=page";
  });
  try {
    log("cookie", "read " + JSON.stringify(document.cookie));
  } catch (e) {
    log("cookie", "blocked (" + e.name + ")");
  }
  fetch("https://example.com/").then(
    () => log("fetch", "allowed"),
    (e) => log("fetch", "blocked (" + e.name + ")"),
  );
  try {
    const w = window.open("https://example.com/?from=popup");
    log("popup", w ? "opened" : "blocked (null)");
  } catch (e) {
    log("popup", "blocked (" + e.name + ")");
  }
  setTimeout(() => {
    try {
      top.location.href = "https://example.com/?from=top";
      log("top", "no error");
    } catch (e) {
      log("top", "blocked (" + e.name + ")");
    }
  }, 200);
</script>
</body>
</html>
`;

function csvFixture(rows: number): string {
  const regions = ["North", "South", "East", "West"];
  const out = ["Week,Region,Orders,Revenue,Note"];
  out.push('1,North,12,340.50,"Slow start, then steady"');
  out.push('1,South,9,210.00,"Said ""soon"" twice"');
  out.push('1,East,15,402.25,"Two lines:\nfirst and second"');
  for (let i = 3; i < rows; i++) {
    const week = Math.floor(i / 4) + 1;
    out.push(`${week},${regions[i % 4]},${(i * 7) % 50},${((i * 37) % 900).toFixed(2)},`);
  }
  return `${out.join("\r\n")}\r\n`;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** A 480 by 300 PNG: soft bands of colour and a folded corner. */
export function pngFixture(width = 480, height = 300): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const at = row + 1 + x * 3;
      const fold = x > width - 90 && y < 90 && x - (width - 90) > y;
      raw[at] = fold ? 40 : 60 + Math.round((x / width) * 120);
      raw[at + 1] = fold ? 120 : 140 + Math.round((y / height) * 70);
      raw[at + 2] = fold ? 110 : 170 - Math.round((x / width) * 60);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array()),
  ]);
}

/** A one-page PDF with a title and two lines, with a correct cross-reference table. */
export function pdfFixture(): Buffer {
  const text = [
    "BT /F1 24 Tf 72 720 Td (Quarterly report) Tj ET",
    "BT /F1 12 Tf 72 690 Td (Orders rose 4 percent. Revenue rose 6 percent.) Tj ET",
    "BT /F1 12 Tf 72 672 Td (Shared by the bot as a page.) Tj ET",
  ].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) out += `${String(at).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

function textOf(result: McpToolResult): string {
  return result.content
    .map((c) => (typeof c.text === "string" ? c.text : ""))
    .join("\n")
    .trim();
}

async function share(
  ctx: ScenarioContext,
  args: { path: string; title: string; summary: string },
): Promise<{ text: string; ok: boolean }> {
  const callId = ctx.callId();
  ctx.emit({
    type: "tool_start",
    callId,
    toolKind: "other",
    title: `Share ${args.path}`,
    input: { tool: "page_share", ...args },
  });
  try {
    const result = await ctx.mcp.callTool("page_share", args);
    const text = textOf(result);
    ctx.emit({
      type: "tool_end",
      callId,
      status: result.isError ? "failed" : "completed",
      output: text,
    });
    return { text, ok: !result.isError };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    ctx.emit({ type: "tool_end", callId, status: "failed", output: reason });
    return { text: reason, ok: false };
  }
}

const PLAN = {
  path: "pages/plan.md",
  title: "Plan &rarr; launch &amp; grow",
  summary: "The goals, the three weeks, who owns each part, and the risks.",
};

const FIXTURES: Record<
  string,
  { path: string; title: string; summary: string; data: () => string | Buffer }
> = {
  md: { ...PLAN, data: () => PLAN_MD },
  html: {
    path: "pages/counter.html",
    title: "Counter",
    summary: "A small page with a button that counts. It also tries to reach the internet.",
    data: () => COUNTER_HTML,
  },
  csv: {
    path: "pages/orders.csv",
    title: "Orders by week",
    summary: "1,500 rows of orders and revenue by region.",
    data: () => csvFixture(1500),
  },
  pdf: {
    path: "pages/report.pdf",
    title: "Quarterly report",
    summary: "One page with the quarter's numbers.",
    data: () => pdfFixture(),
  },
  image: {
    path: "pages/cover.png",
    title: "Cover image",
    summary: "The cover for the launch post.",
    data: () => pngFixture(),
  },
};

export const pages: Scenario = {
  name: "page",
  summary:
    "Shares a fixture file as a page through page_share (md, html, csv, pdf, image, update, missing, big, outside).",
  async run(ctx) {
    const root = resolve(ctx.session.cwd);
    const write = (path: string, data: string | Buffer) => {
      const full = join(root, path);
      mkdirSync(join(full, ".."), { recursive: true });
      writeFileSync(full, data);
    };
    const which = ctx.args[0] ?? "md";
    const fixture = FIXTURES[which];
    if (fixture) {
      write(fixture.path, fixture.data());
      const out = await share(ctx, fixture);
      await ctx.say(out.ok ? "I shared it as a page." : `I could not share it. ${out.text}`);
      return;
    }
    switch (which) {
      case "update": {
        const full = join(root, PLAN.path);
        if (!existsSync(full)) {
          write(PLAN.path, PLAN_MD);
          await share(ctx, PLAN);
        }
        writeFileSync(full, `${readFileSync(full, "utf8")}${UPDATE_MD}`);
        await ctx.say("I updated the plan.");
        return;
      }
      case "missing":
        rmSync(join(root, PLAN.path), { force: true });
        await ctx.say("I deleted the plan file.");
        return;
      case "big": {
        write(
          "pages/big.md",
          `# Big\n\n${"A long line of words for a big page.\n".repeat(170_000)}`,
        );
        const out = await share(ctx, { path: "pages/big.md", title: "Big", summary: "Too big." });
        await ctx.say(out.ok ? "I shared it." : `I could not share it. ${out.text}`);
        return;
      }
      case "file": {
        const path = ctx.args[1] ?? "";
        const out = await share(ctx, {
          path,
          title: path.split("/").at(-1) || "File",
          summary: "A file from my folder.",
        });
        await ctx.say(out.ok ? "I shared it as a page." : `I could not share it. ${out.text}`);
        return;
      }
      case "outside": {
        const out = await share(ctx, {
          path: "../outside.md",
          title: "Outside",
          summary: "Not mine.",
        });
        await ctx.say(out.ok ? "I shared it." : `I could not share it. ${out.text}`);
        return;
      }
      default:
        await ctx.say(
          "Which page? Write /mock page md, html, csv, pdf, image, update, missing, big, or outside.",
        );
    }
  },
};
