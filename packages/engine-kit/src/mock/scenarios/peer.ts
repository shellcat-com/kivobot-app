import type { McpToolResult } from "../mcp-client";
import type { Scenario } from "../scenario";

function textOf(result: McpToolResult): string {
  return result.content
    .map((c) => (typeof c.text === "string" ? c.text : ""))
    .join("\n")
    .trim();
}

/**
 * Asks another bot through KivoBot's `team_ask` tool, over MCP, as a real engine would.
 * `/mock peer Researcher what is new?` asks Researcher. Without a name it asks the first
 * bot that `team_list` returns. The input is `team_ask`'s schema from
 * `packages/bot-tools/src/tools/team.ts`: `bot`, `message`, and `wait` (true when left out).
 */
export const peer: Scenario = {
  name: "peer",
  summary: "Asks another bot a question through the team_ask tool.",
  async run(ctx) {
    let target = ctx.args[0] ?? null;
    const message = ctx.args.slice(1).join(" ") || "What are you working on?";

    if (target === null) {
      const listCall = ctx.callId();
      ctx.emit({
        type: "tool_start",
        callId: listCall,
        toolKind: "mcp",
        title: "List teammates",
        input: { tool: "team_list" },
      });
      try {
        const listed = await ctx.mcp.callTool("team_list", {});
        const text = textOf(listed);
        ctx.emit({
          type: "tool_end",
          callId: listCall,
          status: listed.isError ? "failed" : "completed",
          output: text,
        });
        target = /"name"\s*:\s*"([^"]+)"/.exec(text)?.[1] ?? null;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        ctx.emit({ type: "tool_end", callId: listCall, status: "failed", output: reason });
        await ctx.say(`I could not reach the team tools. ${reason}`);
        return;
      }
      if (target === null) {
        await ctx.say("I have no teammates to ask yet.");
        return;
      }
    }

    const callId = ctx.callId();
    ctx.emit({
      type: "tool_start",
      callId,
      toolKind: "mcp",
      title: `Ask ${target}`,
      input: { tool: "team_ask", bot: target, message },
    });
    try {
      const result = await ctx.mcp.callTool("team_ask", { bot: target, message });
      const text = textOf(result);
      ctx.emit({
        type: "tool_end",
        callId,
        status: result.isError ? "failed" : "completed",
        output: text,
      });
      await ctx.say(
        result.isError ? `${target} could not answer. ${text}` : `${target} says: ${text}`,
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      ctx.emit({ type: "tool_end", callId, status: "failed", output: reason });
      await ctx.say(`I could not reach the team tools. ${reason}`);
    }
  },
};
