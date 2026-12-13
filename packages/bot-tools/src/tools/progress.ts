import { PROGRESS_MAX_STEPS, progressLine } from "@kivobot/core/runs";
import { z } from "zod";
import { defineTool, type ToolGroup } from "./types";

// progress_update (M2, T52b): one live line in the chat that says what the bot is doing,
// such as "Step 2 of 4 · Reading the sales file". The run keeps one line and updates it in
// place; the rules are in `@kivobot/core/runs` (`Orchestrator.reportProgress`).

const progressUpdate = defineTool({
  name: "progress_update",
  title: "Show progress",
  description: [
    "Show the user one live line in the chat about what you are doing now, such as step 2 of 4, Reading the sales file. The same line updates each time you call it, and the bot list shows the text too.",
    "Use it during work that has steps or takes more than a minute, instead of writing progress into your reply.",
    "Do not use it for quick answers, and do not put results in it; results go in your reply.",
  ].join(" "),
  input: z.strictObject({
    text: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe("What you are doing now, in a few words, such as Reading the sales file."),
    step: z
      .number()
      .int()
      .min(1)
      .max(PROGRESS_MAX_STEPS)
      .optional()
      .describe("The step you are on, counted from 1. Left out: the step from before."),
    total: z
      .number()
      .int()
      .min(1)
      .max(PROGRESS_MAX_STEPS)
      .optional()
      .describe(`How many steps there are, up to ${PROGRESS_MAX_STEPS}.`),
  }),
  annotations: { readOnlyHint: false, idempotentHint: true },
  run(args, ctx) {
    if (!ctx.run) {
      return {
        text: "No request is in progress, so there is nothing to show. Use this tool only while you work on a request.",
        isError: true,
      };
    }
    try {
      const shown = ctx.services.runtime.orchestrator.reportProgress(ctx.run.id, args);
      if (!shown) {
        return {
          text: "This request has already ended, so the progress line cannot change. Give the result in your reply.",
          isError: true,
        };
      }
      return { text: `Shown: ${progressLine(shown)}`, isError: false };
    } catch (error) {
      return {
        text: error instanceof Error ? error.message : "The progress line could not be shown.",
        isError: true,
      };
    }
  },
});

export const progressTools: ToolGroup = {
  name: "progress",
  scopes: ["bot"],
  tools: [progressUpdate],
};
