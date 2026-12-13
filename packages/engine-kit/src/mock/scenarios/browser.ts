import type { McpToolResult } from "../mcp-client";
import type { Scenario, ScenarioContext } from "../scenario";

function textOf(result: McpToolResult): string {
  return result.content
    .map((c) => (typeof c.text === "string" ? c.text : ""))
    .join("\n")
    .trim();
}

/** Calls one KivoBot tool as a tool call the chat shows. */
async function use(
  ctx: ScenarioContext,
  tool: string,
  title: string,
  args: Record<string, unknown>,
): Promise<{ text: string; ok: boolean }> {
  const callId = ctx.callId();
  ctx.emit({ type: "tool_start", callId, toolKind: "browser", title, input: { tool, ...args } });
  try {
    const result = await ctx.mcp.callTool(tool, args);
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

/**
 * Uses the bot's own browser through KivoBot's browser tools (M2, T42), as a real engine would.
 * `/mock browser <url>` opens the page and reads it. `/mock browser <url> password <text>`
 * also types the text into the page's first password field, which always shows a card.
 */
export const browser: Scenario = {
  name: "browser",
  summary: "Opens a page in the bot's browser and reads it, through the browser tools.",
  async run(ctx) {
    const url = ctx.args[0];
    if (!url) {
      await ctx.say("Which page should I open? Write /mock browser <address>.");
      return;
    }
    const opened = await use(ctx, "browser_open", `Open ${url}`, { url });
    if (!opened.ok || !opened.text.startsWith("Opened")) {
      await ctx.say(`I could not open ${url}. ${opened.text}`);
      return;
    }
    const read = await use(ctx, "browser_snapshot", "Read the page", {});
    const heading = /heading "([^"]+)"/.exec(read.text)?.[1] ?? null;
    if (ctx.args[1] === "password") {
      const ref = /textbox "[^"]*[Pp]assword[^"]*" \[ref=([^\]]+)\]/.exec(read.text)?.[1];
      if (ref) {
        const typed = await use(ctx, "browser_type", "Type the password", {
          ref,
          text: ctx.args.slice(2).join(" ") || "secret",
        });
        await ctx.say(typed.ok ? "I typed the password." : `I did not type it. ${typed.text}`);
        return;
      }
    }
    await ctx.say(heading ? `The page says: ${heading}` : "The page has no heading.");
  },
};
