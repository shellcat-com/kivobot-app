import type { McpToolResult } from "../mcp-client";
import type { Scenario, ScenarioContext } from "../scenario";

// `/mock choices [several]` (M2, T52): asks through KivoBot's real `ask_user` tool with
// options as objects, each with a detail line and one marked recommended, as an engine would.
// When the tool only takes plain strings, it asks again with the labels alone. `several` asks
// two questions, the second with more than one answer allowed.

interface Option {
  label: string;
  detail?: string;
  recommended?: boolean;
}

interface Ask {
  question: string;
  options: Option[];
  multi?: boolean;
}

const PLAN: Ask = {
  question: "Which plan should I write?",
  options: [
    { label: "Quick list", detail: "Five lines you can act on today" },
    { label: "Full plan", detail: "Goals, steps, owners, and dates", recommended: true },
    { label: "Just the dates" },
  ],
};

const PARTS: Ask = {
  question: "Which parts should it cover?",
  multi: true,
  options: [
    { label: "Budget", detail: "What it costs, by month" },
    { label: "Team", detail: "Who does what" },
    { label: "Risks" },
  ],
};

function textOf(result: McpToolResult): string {
  return result.content
    .map((c) => (typeof c.text === "string" ? c.text : ""))
    .join("\n")
    .trim();
}

async function askUser(
  ctx: ScenarioContext,
  questions: Ask[],
): Promise<{ text: string; ok: boolean }> {
  const callId = ctx.callId();
  ctx.emit({
    type: "tool_start",
    callId,
    toolKind: "mcp",
    title: "KivoBot: ask_user",
    input: { tool: "ask_user", questions },
  });
  try {
    let result = await ctx.mcp.callTool("ask_user", { questions });
    // An ask_user that takes only strings refuses the objects before it shows a card.
    if (result.isError && /string|invalid|option/i.test(textOf(result))) {
      const plain = questions.map((q) => ({ ...q, options: q.options.map((o) => o.label) }));
      result = await ctx.mcp.callTool("ask_user", { questions: plain });
    }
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

export const choices: Scenario = {
  name: "choices",
  summary: "Asks through ask_user with details and a recommended option (several).",
  async run(ctx) {
    const questions = ctx.args[0] === "several" ? [PLAN, PARTS] : [PLAN];
    const answer = await askUser(ctx, questions);
    await ctx.say(answer.ok ? `Thanks. ${answer.text}` : `I could not ask you. ${answer.text}`);
  },
};
