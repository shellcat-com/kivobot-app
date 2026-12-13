import { CoreError } from "@kivobot/core";
import {
  BRIEF_MAX,
  type HelperService,
  helpersOf,
  REQUEST_ID_MAX,
  STATUS_IDS_MAX,
  TITLE_MAX,
} from "@kivobot/core/helpers";
import { z } from "zod";
import { fitHelperResults } from "./quality";
import { defineTool, type ToolContext, type ToolGroup, type ToolOutput } from "./types";

// The helper tools (master plan 4.7 and 4.20): list providers and models, start a helper, read
// its state and result, answer its question, and stop it. Every check is in the service in
// `@kivobot/core/helpers`; these tools only parse the input and pass the caller along.
// The group is for the `bot` scope only: a helper sees none of KivoBot's tools.

const NO_RUN =
  "No run of yours is active on this session, so this cannot be done now. Try again in your next turn.";

function service(ctx: ToolContext): HelperService {
  const helpers = helpersOf(ctx.services.runtime);
  if (!helpers)
    throw new CoreError("not_implemented", "Helpers are not available in this build yet.");
  return helpers;
}

function waitOptions(ctx: ToolContext) {
  return { signal: ctx.signal, ...(ctx.holdMs === undefined ? {} : { holdMs: ctx.holdMs }) };
}

/**
 * A helper tool's answer, with each result block made to fit a tool result (T52b): the label
 * and the closing line stay, and a cut result says how to read on with helper_status.
 */
async function fitted(answer: ToolOutput | Promise<ToolOutput>, offset = 0): Promise<ToolOutput> {
  const out = await answer;
  return { ...out, text: fitHelperResults(out.text, offset) };
}

const helperId = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .describe("The helper's id, as helper_run gave it.");

const helpersModels = defineTool({
  name: "helpers_models",
  title: "List helper models",
  description: [
    "List every provider a helper could run on, with its state. A ready provider comes with a short list of models (the favourites and the default, with effort levels and tags); pass search to find the rest.",
    "A provider that cannot be used is listed with the reason. Your own provider and model are marked yours.",
    "When helpers are off for you, helpersAllowed is false: helper_run will refuse, so do the work yourself and tell the user.",
    "Call it before helper_run when you need another provider or model; not for your own model.",
  ].join(" "),
  input: z.strictObject({
    search: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .optional()
      .describe("Words to find a model that is not in a short list, such as gpt or sonnet."),
  }),
  annotations: { readOnlyHint: true, idempotentHint: true },
  async run(args, ctx) {
    // Helpers switched off is an answer, not an error: the listing says so in `helpersOff`,
    // and helper_run is what refuses.
    const view = await service(ctx).listModels(ctx.bot.id, args.search, ctx.run?.id ?? null);
    return { text: JSON.stringify(view, null, 2), isError: false };
  },
});

const helperRun = defineTool({
  name: "helper_run",
  title: "Start a helper",
  description: [
    "Start a temporary helper on another provider or model for one part of the job, or for a fresh pair of eyes. For more workers on your own model, use your engine's own subagents instead.",
    "The helper knows only the brief: the goal, what is done, where the files are, and what to return.",
    "A named provider and model are used exactly, or the call fails; tell the user and never use another.",
    "With wait on (the default) it returns the result, a question, or after 4 minutes a note that the result comes later. With wait off it returns the id at once; collect it with helper_status.",
  ].join(" "),
  input: z.strictObject({
    brief: z
      .string()
      .trim()
      .min(1)
      .max(BRIEF_MAX)
      .describe("The whole task for the helper. It sees nothing else."),
    title: z
      .string()
      .trim()
      .min(1)
      .max(TITLE_MAX)
      .optional()
      .describe("A short title for the chat. Left out: the brief's first line."),
    connectionId: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .optional()
      .describe("The provider's connectionId from helpers_models. Left out: your own."),
    model: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe(
        "A model id from helpers_models. Left out: your own model, or the provider's default.",
      ),
    effort: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .optional()
      .describe("One of the model's effort levels, as helpers_models lists them."),
    role: z
      .enum(["do", "review", "research"])
      .default("do")
      .describe(
        "do: do the task. review: check work and list problems. research: find out and report.",
      ),
    mayChangeFiles: z
      .boolean()
      .default(false)
      .describe(
        "true lets a do helper change files in your folder, in your own mode. Review and research helpers never change files.",
      ),
    wait: z
      .boolean()
      .default(true)
      .describe(
        "true: wait up to 4 minutes for the result. false: return the helper's id at once.",
      ),
    requestId: z
      .string()
      .trim()
      .min(1)
      .max(REQUEST_ID_MAX)
      .optional()
      .describe("Your own id for this request. Sending it again returns the same helper."),
  }),
  run(args, ctx) {
    if (!ctx.run) return { text: NO_RUN, isError: true };
    return fitted(service(ctx).start(ctx.run.id, args, waitOptions(ctx)));
  },
});

const helperStatus = defineTool({
  name: "helper_status",
  title: "Read helpers",
  description: [
    "Read the state and result of one to eight of your helpers. A result you read here is not sent to you again.",
    "With wait true it returns when all of them have finished, when one asks you a question, or after 4 minutes with the state of each. Use it to collect helpers you started with wait off.",
    "A long result is cut and says so; read on by calling it again with that helper's id and the offset it gives, not by starting the helper again.",
  ].join(" "),
  input: z.strictObject({
    helperIds: z
      .array(helperId)
      .min(1)
      .max(STATUS_IDS_MAX)
      .describe(`One to ${STATUS_IDS_MAX} helper ids.`),
    wait: z
      .boolean()
      .default(false)
      .describe("true: wait up to 4 minutes for all of them to finish."),
    offset: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe(
        "Where to start in a result's text, from the line under a cut result. Default 0. Give one helper id with it.",
      ),
  }),
  annotations: { readOnlyHint: true },
  run(args, ctx) {
    return fitted(
      service(ctx).status(ctx.bot.id, args.helperIds, {
        ...waitOptions(ctx),
        wait: args.wait,
        runId: ctx.run?.id ?? null,
      }),
      args.offset ?? 0,
    );
  },
});

const helperAnswer = defineTool({
  name: "helper_answer",
  title: "Answer a helper",
  description: [
    "Answer a question that one of your helpers asked, or pass it to the user. Give either answers or askUser true.",
    "Answer only what this chat already settles. A question that is the user's to decide, and any question about deleting, sending, paying, or publishing, pass to the user with askUser.",
    "An approval is never yours to give: the user decides those.",
    "With wait true (the default) the call then waits for that helper as helper_run does.",
  ].join(" "),
  input: z.strictObject({
    helperId,
    answers: z
      .record(
        z.string().min(1).max(64),
        z.union([z.string().max(2_000), z.array(z.string().max(2_000)).max(16)]),
      )
      .optional()
      .describe(
        'Answers keyed by the question id from the helper\'s question, such as {"q1": "Teal"} or {"q1": ["Small", "Large"]}.',
      ),
    askUser: z
      .boolean()
      .optional()
      .describe("true passes the question to the user as a card in the chat."),
    wait: z
      .boolean()
      .default(true)
      .describe("true: then wait up to 4 minutes for the helper's result."),
  }),
  run(args, ctx) {
    const hasAnswers = args.answers !== undefined && Object.keys(args.answers).length > 0;
    if (hasAnswers === (args.askUser === true)) {
      return {
        text: "Give either answers or askUser true, not both and not neither.",
        isError: true,
      };
    }
    return fitted(
      service(ctx).answer(
        ctx.bot.id,
        args.helperId,
        hasAnswers ? { answers: args.answers ?? {} } : { askUser: true },
        { ...waitOptions(ctx), wait: args.wait, runId: ctx.run?.id ?? null },
      ),
    );
  },
});

const helperCancel = defineTool({
  name: "helper_cancel",
  title: "Stop a helper",
  description:
    "Stop one of your helpers when its work is no longer needed. It ends as cancelled, with no result, so do not use it on a helper whose result you still want.",
  input: z.strictObject({ helperId }),
  annotations: { destructiveHint: true, idempotentHint: true },
  run(args, ctx) {
    return service(ctx).cancel(args.helperId, ctx.bot.id);
  },
});

export const helperTools: ToolGroup = {
  name: "helpers",
  scopes: ["bot"],
  tools: [helpersModels, helperRun, helperStatus, helperAnswer, helperCancel],
};
