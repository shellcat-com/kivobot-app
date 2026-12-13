import type { PlanStep } from "@kivobot/contracts";
import type { Scenario } from "../scenario";

const STEPS = ["Read the code", "Write the test", "Run the tests"];

function steps(done: number): PlanStep[] {
  return STEPS.map((text, i) => ({
    text,
    status: i < done ? "done" : i === done ? "active" : "pending",
  }));
}

export const plan: Scenario = {
  name: "plan",
  summary: "Shows a three-step plan and works through it.",
  async run(ctx) {
    ctx.emit({ type: "plan", steps: steps(0) });
    await ctx.say("Here is my plan. Starting with the code.");
    await ctx.sleep(300);

    ctx.emit({ type: "plan", steps: steps(1) });
    const write = ctx.callId();
    ctx.emit({
      type: "tool_start",
      callId: write,
      toolKind: "file_write",
      title: "Write src/parser.test.ts",
      input: { path: "src/parser.test.ts" },
    });
    await ctx.sleep(300);
    ctx.emit({ type: "tool_end", callId: write, status: "completed" });

    ctx.emit({ type: "plan", steps: steps(2) });
    const test = ctx.callId();
    ctx.emit({
      type: "tool_start",
      callId: test,
      toolKind: "shell",
      title: "Run bun test",
      input: { command: "bun test" },
    });
    await ctx.sleep(300);
    ctx.emit({ type: "tool_end", callId: test, status: "completed", output: "3 pass\n0 fail\n" });

    ctx.emit({ type: "plan", steps: steps(3) });
    await ctx.say("All three steps are done.");
  },
};
