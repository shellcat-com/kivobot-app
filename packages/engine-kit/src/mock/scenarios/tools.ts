import type { Scenario } from "../scenario";

export const tools: Scenario = {
  name: "tools",
  summary: "Reads a file, searches, runs two commands, and edits a file.",
  async run(ctx) {
    await ctx.say("I will look at the project first.");

    const read = ctx.callId();
    ctx.emit({
      type: "tool_start",
      callId: read,
      toolKind: "file_read",
      title: "Read package.json",
      input: { path: "package.json" },
    });
    await ctx.sleep(200);
    ctx.emit({ type: "tool_end", callId: read, status: "completed", output: '{ "name": "demo" }' });

    const search = ctx.callId();
    ctx.emit({
      type: "tool_start",
      callId: search,
      toolKind: "search",
      title: "Search for TODO",
      input: { pattern: "TODO" },
    });
    await ctx.sleep(200);
    ctx.emit({
      type: "tool_end",
      callId: search,
      status: "completed",
      output: "src/app.ts:3: // TODO: say hello",
    });

    const firstRun = ctx.callId();
    ctx.emit({
      type: "tool_start",
      callId: firstRun,
      toolKind: "shell",
      title: "Run bun test",
      input: { command: "bun test" },
    });
    for (const line of [
      "bun test v1.3.14\n",
      "app.test.ts:\n",
      "(fail) greets the user\n",
      "0 pass\n",
      "1 fail\n",
    ]) {
      ctx.emit({ type: "tool_output", callId: firstRun, append: line });
      await ctx.sleep(120);
    }
    ctx.emit({ type: "tool_end", callId: firstRun, status: "failed", output: "0 pass\n1 fail\n" });

    const edit = ctx.callId();
    ctx.emit({
      type: "tool_start",
      callId: edit,
      toolKind: "file_edit",
      title: "Edit src/app.ts",
      input: { path: "src/app.ts" },
    });
    await ctx.sleep(200);
    ctx.emit({
      type: "tool_end",
      callId: edit,
      status: "completed",
      diff: [
        "--- a/src/app.ts",
        "+++ b/src/app.ts",
        "@@ -1,4 +1,3 @@",
        " export function greet(name: string) {",
        "-  // TODO: say hello",
        '-  return "";',
        '+  return "Hello, " + name;',
        " }",
      ].join("\n"),
    });

    const secondRun = ctx.callId();
    ctx.emit({
      type: "tool_start",
      callId: secondRun,
      toolKind: "shell",
      title: "Run bun test",
      input: { command: "bun test" },
    });
    for (const line of ["bun test v1.3.14\n", "1 pass\n", "0 fail\n"]) {
      ctx.emit({ type: "tool_output", callId: secondRun, append: line });
      await ctx.sleep(120);
    }
    ctx.emit({
      type: "tool_end",
      callId: secondRun,
      status: "completed",
      output: "1 pass\n0 fail\n",
    });

    await ctx.say("Done. I ran 2 commands and edited 1 file. The test passes now.");
    ctx.emit({ type: "usage", inputTokens: 900, outputTokens: 210 });
  },
};
