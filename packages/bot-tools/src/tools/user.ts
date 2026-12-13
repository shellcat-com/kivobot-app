import { LIMITS } from "@kivobot/contracts";
import { z } from "zod";
import { defineTool, type ToolGroup } from "./types";

// Talking to the user (master plan 4.7): a question card, and a notification.

/** One option: a label, or a label with a detail line and a recommended mark (T52b). */
const optionSchema = z.union([
  z.string().trim().min(1).max(200),
  z.strictObject({
    label: z.string().trim().min(1).max(80).describe("The answer as the user picks it."),
    detail: z
      .string()
      .trim()
      .max(200)
      .optional()
      .describe("One short line on what this choice means, up to 200 characters."),
    recommended: z
      .boolean()
      .optional()
      .describe("true for the one option you recommend. At most one per question."),
  }),
]);

const askUser = defineTool({
  name: "ask_user",
  title: "Ask the user",
  description: [
    "Show the user a question card and get their answer. Use it when you need a decision only they can make, such as a choice between plans; give options with a short detail each, and mark one as recommended when you have a view.",
    "Do not use it for things you can find out yourself, and do not ask more than you need.",
    "The call returns the answer, or after 4 minutes a note that the answer will come later as a new message; then finish your turn and do not ask again. The user can always type their own answer.",
  ].join(" "),
  input: z.strictObject({
    questions: z
      .array(
        z
          .strictObject({
            question: z.string().trim().min(1).max(500).describe("One short, plain question."),
            options: z
              .array(optionSchema)
              .max(8)
              .default([])
              .describe(
                "Answers to pick from: each a label, or { label, detail, recommended }. Leave empty for a free answer.",
              ),
            multi: z
              .boolean()
              .default(false)
              .describe("true lets the user pick more than one option."),
          })
          .refine(
            (q) => q.options.filter((o) => typeof o === "object" && o.recommended).length <= 1,
            { message: "Mark at most one option as recommended.", path: ["options"] },
          ),
      )
      .min(1)
      .max(LIMITS.questionsPerCard)
      .describe(`One to ${LIMITS.questionsPerCard} questions on one card.`),
  }),
  run(args, ctx) {
    return ctx.services.bus.user.ask(
      { botId: ctx.bot.id, runId: ctx.run?.id ?? null },
      {
        questions: args.questions.map((q) => {
          const options = q.options.map((o) => (typeof o === "string" ? { label: o } : o));
          const recommended = options.findIndex((o) => "recommended" in o && o.recommended);
          return {
            text: q.question,
            options: options.map((o) => o.label),
            multi: q.multi,
            ...(options.some((o) => "detail" in o && o.detail)
              ? { details: options.map((o) => ("detail" in o && o.detail) || null) }
              : {}),
            ...(recommended >= 0 ? { recommended } : {}),
          };
        }),
      },
      { signal: ctx.signal, ...(ctx.holdMs === undefined ? {} : { holdMs: ctx.holdMs }) },
    );
  },
});

const notifyUser = defineTool({
  name: "notify_user",
  title: "Notify the user",
  description:
    "Send the user a notification with a title and one line, for something they should see now even if they are not watching this chat, such as finished work. At most one every 30 seconds. Do not use it for questions; use ask_user.",
  input: z.strictObject({
    title: z.string().trim().min(1).max(80).describe("A few words, such as Report ready."),
    text: z.string().trim().min(1).max(200).describe("One line."),
  }),
  run(args, ctx) {
    return ctx.services.bus.user.notify(ctx.bot.id, args);
  },
});

export const userTools: ToolGroup = {
  name: "user",
  scopes: ["bot"],
  tools: [askUser, notifyUser],
};
