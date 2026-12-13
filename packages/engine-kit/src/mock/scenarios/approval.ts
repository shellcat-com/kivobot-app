import type { Scenario } from "../scenario";

export const approval: Scenario = {
  name: "approval",
  summary: "Asks before it runs a command that deletes a folder.",
  async run(ctx) {
    await ctx.say("I need to clear the build folder first.");
    const callId = ctx.callId();
    ctx.emit({
      type: "tool_start",
      callId,
      toolKind: "shell",
      title: "Run rm -rf build",
      input: { command: "rm -rf build" },
    });
    const answer = await ctx.requestApproval({
      callId,
      toolKind: "shell",
      title: "Run a command",
      detail: "rm -rf build",
      warning: "This deletes the build folder in the workspace.",
      canAlwaysAllow: true,
    });
    if (answer.decision === "deny") {
      ctx.emit({ type: "tool_end", callId, status: "denied" });
      await ctx.say("Okay. I left the build folder alone.");
      return;
    }
    ctx.emit({ type: "tool_output", callId, append: "removed build/\n" });
    await ctx.sleep(150);
    ctx.emit({ type: "tool_end", callId, status: "completed", output: "removed build/\n" });
    await ctx.say("Done. The build folder is gone.");
  },
};
