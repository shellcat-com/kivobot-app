import type { McpToolResult } from "../mcp-client";
import type { Scenario, ScenarioContext } from "../scenario";

// Helpers on other providers (master plan 4.20), through KivoBot's helper tools over MCP, the
// way a real engine calls them. The bot:
//   1. calls helpers_models,
//   2. starts a `do` helper on Mock B that may change files,
//   3. tries a `review` helper on Mock C, which is not installed, and gets the refusal,
//   4. starts a `review` helper on Mock A,
//   5. ends with a message, built from what the tools returned, that says which model did what.
// When the listing says helpers are switched off for the bot, it starts none and says so.
//
// Variants:
//   /mock helpers approval        the first helper asks the user for an approval
//   /mock helpers question        the first helper asks a question; the bot answers the first option
//   /mock helpers question user   the bot passes that question to the user
//
// A helper's brief carries `/mock helpers work ...` or `/mock helpers check`, so the helper's
// own mock session plays the helper's side of this file.

interface ToolOutcome {
  text: string;
  isError: boolean;
}

function textOf(result: McpToolResult): string {
  return result.content
    .map((c) => (typeof c.text === "string" ? c.text : ""))
    .join("\n")
    .trim();
}

/** Calls one tool as a tool item in the chat. A transport failure comes back as an error. */
async function call(
  ctx: ScenarioContext,
  name: string,
  args: Record<string, unknown>,
  title: string,
): Promise<ToolOutcome> {
  const callId = ctx.callId();
  ctx.emit({ type: "tool_start", callId, toolKind: "mcp", title, input: { tool: name, ...args } });
  try {
    const result = await ctx.mcp.callTool(name, args);
    const text = textOf(result);
    const isError = result.isError === true;
    ctx.emit({ type: "tool_end", callId, status: isError ? "failed" : "completed", output: text });
    return { text, isError };
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    ctx.emit({ type: "tool_end", callId, status: "failed", output: text });
    return { text, isError: true };
  }
}

/** The default model of a ready provider in the `helpers_models` listing. */
function defaultModel(listing: string, connectionId: string): string | null {
  try {
    const view = JSON.parse(listing) as {
      providers?: Array<{
        connectionId: string;
        state: string;
        models: Array<{ id: string; isDefault: boolean }>;
      }>;
    };
    const provider = view.providers?.find((p) => p.connectionId === connectionId);
    if (provider?.state !== "ready") return null;
    return (provider.models.find((m) => m.isDefault) ?? provider.models[0])?.id ?? null;
  } catch {
    return null;
  }
}

/** The `helpers_models` listing says helpers are switched off for this bot. */
function helpersOff(listing: string): boolean {
  try {
    return (JSON.parse(listing) as { helpersAllowed?: boolean }).helpersAllowed === false;
  } catch {
    return false;
  }
}

interface AskedQuestion {
  helperId: string;
  questions: Array<{ id: string; options: string[] }>;
}

/** The question a helper asked, from the JSON line a helper tool returns with it. */
function questionOf(text: string): AskedQuestion | null {
  const line = /^\{"helperId".*\}$/m.exec(text)?.[0];
  if (!line) return null;
  try {
    return JSON.parse(line) as AskedQuestion;
  } catch {
    return null;
  }
}

/** Who did a part, and what they said or why they could not, from a tool's text. */
function partOf(
  outcome: ToolOutcome,
  provider: string,
): { who: string; said: string; ok: boolean } {
  const block =
    /<helper-result helper="[^"]*" provider="([^"]*)" model="([^"]*)">\n[^\n]*\n\n([\s\S]*?)\n<\/helper-result>/.exec(
      outcome.text,
    );
  if (block) {
    const said = (block[3] ?? "").split("\n").find((l) => l.trim().length > 0) ?? "";
    return { who: `${block[1]} · ${block[2]}`, said: said.trim(), ok: true };
  }
  const refused = /Reason: [a-z_]+\. ([^.]*\.)/.exec(outcome.text);
  if (refused) return { who: provider, said: refused[1] ?? "", ok: false };
  const failed =
    /^Helper \S+ \("[^"]*"\) on (.+?) (failed|was stopped|was cut off[^:.]*|ended[^:.]*)(?::\s*([^\n]*))?/m.exec(
      outcome.text,
    );
  if (failed) {
    return {
      who: failed[1] ?? provider,
      said: `it ${failed[2]}${failed[3] ? `: ${failed[3]}` : ""}`,
      ok: false,
    };
  }
  if (/will come later/.test(outcome.text)) {
    return {
      who: provider,
      said: "it is still working, and its result will come later.",
      ok: false,
    };
  }
  return { who: provider, said: outcome.text.split("\n")[0] ?? "", ok: !outcome.isError };
}

async function botSide(ctx: ScenarioContext): Promise<void> {
  const variant = ctx.args[0];
  const passToUser = ctx.args[1] === "user";
  await ctx.say("I will get helpers on other models for this.");

  const listed = await call(ctx, "helpers_models", {}, "List helper models");
  if (listed.isError) {
    await ctx.say(`I could not list the helper models. ${listed.text}`);
    return;
  }
  if (helpersOff(listed.text)) {
    await ctx.say(
      "Helpers are switched off for this bot, so I did not start any. You can switch them on in this bot's details.",
    );
    return;
  }
  const modelB = defaultModel(listed.text, "mock-b");
  const modelA = defaultModel(listed.text, "mock-a");

  const work = variant === "approval" || variant === "question" ? variant : "plain";
  let done = await call(
    ctx,
    "helper_run",
    {
      brief: `Add the line "Checked by a helper." to notes.md in the folder. Say what you changed.\n/mock helpers work ${work}`,
      title: "Update notes.md",
      connectionId: "mock-b",
      ...(modelB ? { model: modelB } : {}),
      role: "do",
      mayChangeFiles: true,
      wait: true,
      requestId: "mock-helpers-do",
    },
    "Start a helper on Mock B",
  );
  const asked = questionOf(done.text);
  if (asked) {
    done = passToUser
      ? await call(
          ctx,
          "helper_answer",
          { helperId: asked.helperId, askUser: true, wait: true },
          "Pass the helper's question to the user",
        )
      : await call(
          ctx,
          "helper_answer",
          {
            helperId: asked.helperId,
            answers: Object.fromEntries(asked.questions.map((q) => [q.id, q.options[0] ?? "Yes"])),
            wait: true,
          },
          "Answer the helper's question",
        );
  }

  const review = (connectionId: string, model: string | null) =>
    call(
      ctx,
      "helper_run",
      {
        brief: `Check the change to notes.md in the folder: one line, "Checked by a helper.", was added. List real problems.\n/mock helpers check`,
        title: "Check notes.md",
        connectionId,
        ...(model ? { model } : {}),
        role: "review",
        wait: true,
      },
      `Start a review helper on ${connectionId === "mock-c" ? "Mock C" : "Mock A"}`,
    );
  const missing = await review("mock-c", null);
  const checked = await review("mock-a", modelA);

  const doer = partOf(done, "Mock B");
  const absent = partOf(missing, "Mock C");
  const checker = partOf(checked, "Mock A");
  await ctx.say(
    [
      "Here is which model did what:",
      doer.ok
        ? `- ${doer.who} did the work: ${doer.said}`
        : `- The helper on ${doer.who} did not finish: ${doer.said}`,
      absent.ok
        ? `- ${absent.who} reviewed it: ${absent.said}`
        : `- ${absent.who} could not review it: ${absent.said}`,
      checker.ok
        ? `- ${checker.who} reviewed it: ${checker.said}`
        : `- ${checker.who} could not review it: ${checker.said}`,
    ].join("\n"),
  );
}

/** A `do` helper's side: it edits notes.md, after an approval or a question when asked to. */
async function helperWork(ctx: ScenarioContext, variant: string | undefined): Promise<void> {
  const callId = ctx.callId();
  ctx.emit({
    type: "tool_start",
    callId,
    toolKind: "file_edit",
    title: "Edit notes.md",
    input: { path: "notes.md" },
  });
  let tone: string | null = null;
  if (variant === "approval") {
    const answer = await ctx.requestApproval({
      callId,
      toolKind: "file_edit",
      title: "Edit notes.md",
      detail: `${ctx.session.cwd}/notes.md`,
      canAlwaysAllow: true,
    });
    if (answer.decision === "deny") {
      ctx.emit({ type: "tool_end", callId, status: "denied" });
      await ctx.say(
        "I did not change notes.md: the user said no. Still open: the line is missing.",
      );
      return;
    }
  }
  if (variant === "question") {
    const answers = await ctx.ask([
      {
        id: "q1",
        text: "Should the new line be formal or casual?",
        options: ["Formal", "Casual"],
        multi: false,
      },
    ]);
    tone = answers.q1?.[0] ?? null;
  }
  ctx.emit({ type: "tool_end", callId, status: "completed", output: "notes.md: 1 line added\n" });
  ctx.emit({ type: "usage", inputTokens: 200, outputTokens: 60 });
  await ctx.say(
    `Done. I added "Checked by a helper." to notes.md${tone ? ` in a ${tone.toLowerCase()} tone` : ""}. Files: notes.md. Nothing is open.`,
  );
}

/** A `review` helper's side. */
async function helperCheck(ctx: ScenarioContext): Promise<void> {
  ctx.emit({ type: "usage", inputTokens: 150, outputTokens: 30 });
  await ctx.say("No real problems found. The new line in notes.md is correct. Nothing is open.");
}

export const helpers: Scenario = {
  name: "helpers",
  summary:
    "Starts helpers on Mock B and Mock A, is refused on Mock C, and says which model did what. Add approval, question, or question user.",
  async run(ctx) {
    const role = ctx.args[0];
    if (role === "work") return helperWork(ctx, ctx.args[1]);
    if (role === "check") return helperCheck(ctx);
    return botSide(ctx);
  },
};
