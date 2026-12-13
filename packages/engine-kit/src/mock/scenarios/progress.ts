import type { McpToolResult } from "../mcp-client";
import type { Scenario, ScenarioContext } from "../scenario";

// `/mock progress [nocount|wait]` (M2, T52): reports its steps through KivoBot's real
// `progress_update` tool, as an engine would, then replies. `nocount` sends text without a
// step count. `wait` stops at step 2 of 4 and waits a minute, so a test can stop the run and
// see "Stopped at step 2 of 4".

const STEPS = [
  "Reading the sales file",
  "Adding up each region",
  "Comparing with last month",
  "Writing the summary",
];

function textOf(result: McpToolResult): string {
  return result.content
    .map((c) => (typeof c.text === "string" ? c.text : ""))
    .join("\n")
    .trim();
}

/** Calls progress_update as a tool call the chat shows. */
async function update(
  ctx: ScenarioContext,
  args: { text: string; step?: number; total?: number },
): Promise<boolean> {
  const callId = ctx.callId();
  ctx.emit({
    type: "tool_start",
    callId,
    toolKind: "mcp",
    title: "KivoBot: progress_update",
    input: { tool: "progress_update", ...args },
  });
  try {
    const result = await ctx.mcp.callTool("progress_update", args);
    ctx.emit({
      type: "tool_end",
      callId,
      status: result.isError ? "failed" : "completed",
      output: textOf(result),
    });
    return !result.isError;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    ctx.emit({ type: "tool_end", callId, status: "failed", output: reason });
    return false;
  }
}

export const progress: Scenario = {
  name: "progress",
  summary: "Reports four steps through progress_update, then replies (nocount, wait).",
  async run(ctx) {
    const mode = ctx.args[0] ?? "";
    // progress_update keeps at most one update a second, so each step waits a little longer.
    const pause = 1200;
    let ok = true;
    if (mode === "nocount") {
      for (const text of STEPS.slice(0, 2)) {
        ok = (await update(ctx, { text })) && ok;
        await ctx.sleep(pause);
      }
    } else {
      const last = mode === "wait" ? 2 : STEPS.length;
      for (let i = 0; i < last; i++) {
        ok =
          (await update(ctx, { text: STEPS[i] as string, step: i + 1, total: STEPS.length })) && ok;
        await ctx.sleep(pause);
      }
      if (mode === "wait") await ctx.sleep(60_000);
    }
    await ctx.say(
      ok
        ? "Sales are up 4 percent on last month. The East region grew most."
        : "I could not report my progress, but the work is done.",
    );
  },
};
