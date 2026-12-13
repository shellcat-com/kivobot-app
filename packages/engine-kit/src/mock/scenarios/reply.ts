import type { Scenario, ScenarioContext } from "../scenario";

// Fixed replies of each shape, for the reply layouts (T49): `/mock reply short|long|table|
// note|checklist|code|stream-long`. Each reports a cost of $0.04, which the footer shows only
// for a provider billed per token.

const SHORT = [
  "Yes, the tests pass on main.",
  "I ran them twice to be sure.",
  "Nothing else needs your attention.",
].join("\n");

const LONG = `The launch plan is ready. The short version: ship on Tuesday, after one more test day.

## What is done

- The sign-up form saves drafts.
- Emails go out from the new sender.
- The help pages are up to date.

## What is left

1. Check the price page on a phone.
2. Ask two customers to try the new form.
3. Write the release note.

### Risks

The new sender has no history yet, so the first emails may land in spam. Sending to a small group first lowers the risk.

## Next step

Shall I write the release note now?`;

const TABLE = `Here is how the three plans compare.

| Plan | Seats | Price per month | Storage (GB) |
|---|---|---|---|
| Starter | 3 | $12.00 | 10 |
| Team | 10 | $49.00 | 100 |
| Business | 50 | $199.00 | 1,000 |

Team fits a group of ten best.`;

const NOTES = `Four kinds of note box.

> **Note** The daemon keeps every chat in one file.

> [!TIP]
> Press Cmd K to open the command palette.

> **Important:** Back up the data folder before you move it.

> [!WARNING]
> Deleting a bot also deletes its memory.

> A plain quote stays a quiet line at the side.`;

const CHECKLIST = `Here is where the move stands.

- [x] Copy the files
- [x] Update the links
- [ ] Tell the team
- [ ] Remove the old folder`;

const CODE = `Run this to start the app:

\`\`\`
bun install
bun run dev
\`\`\``;

/** Plain paragraphs: the first half (5 lines) is a bubble; the whole (13 lines) is not. */
const STREAM_FIRST = [
  "I am checking each step of the import now.",
  "",
  "Step one reads the file.",
  "Step two checks the columns.",
  "Step three drops empty rows.",
  "Step four fixes the dates.",
].join("\n");

const STREAM_SECOND = [
  "",
  "Step five merges the duplicates.",
  "Step six sums the totals.",
  "Step seven writes the report.",
  "Step eight checks the totals again.",
  "Step nine saves a copy.",
  "Step ten sends you the link.",
  "",
  "All ten steps ran without errors.",
  "The report is in your folder.",
].join("\n");

const SHAPES: Record<string, string> = {
  short: SHORT,
  long: LONG,
  table: TABLE,
  note: NOTES,
  checklist: CHECKLIST,
  code: CODE,
};

async function readTwoFiles(ctx: ScenarioContext): Promise<void> {
  for (const path of ["plan.md", "notes.md"]) {
    const callId = ctx.callId();
    ctx.emit({
      type: "tool_start",
      callId,
      toolKind: "file_read",
      title: `Read ${path}`,
      input: { path },
    });
    await ctx.sleep(100);
    ctx.emit({ type: "tool_end", callId, status: "completed", output: "" });
  }
}

export const reply: Scenario = {
  name: "reply",
  summary: "A fixed reply of one shape: short, long, table, note, checklist, code, stream-long.",
  async run(ctx) {
    const shape = ctx.args[0] ?? "short";
    if (shape === "stream-long") {
      // Streams the first half, waits, then the rest, so a test sees the bubble switch once.
      const pieces = (text: string) => text.split(/(?<=\s)/);
      for (const word of pieces(STREAM_FIRST)) {
        ctx.emit({ type: "text_delta", text: word });
        await ctx.sleep(20);
      }
      await ctx.sleep(3_000);
      for (const word of pieces(STREAM_SECOND)) {
        ctx.emit({ type: "text_delta", text: word });
        await ctx.sleep(20);
      }
      await ctx.sleep(1_500);
      ctx.emit({ type: "text_done", text: STREAM_FIRST + STREAM_SECOND });
    } else {
      if (shape === "long") await readTwoFiles(ctx);
      await ctx.say(SHAPES[shape] ?? SHORT, { chunk: 6, delayMs: 20 });
    }
    ctx.emit({ type: "usage", inputTokens: 500, outputTokens: 200, costUsd: 0.04 });
  },
};
