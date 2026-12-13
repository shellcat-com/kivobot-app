import { LIMITS } from "@kivobot/contracts";
import { z } from "zod";
import { LIST_DEFAULT, LIST_MAX, linesOf, pageOf } from "./quality";
import { defineTool, type ToolGroup } from "./types";

// The team tools (master plan 4.7 and 4.9): list the other bots, ask one, propose a new one.

const teamList = defineTool({
  name: "team_list",
  title: "List teammates",
  description:
    "List the other bots on this Mac's team: each one's name, job, and what it is doing now, 20 at a time. Call it before team_ask when you do not know who does what; not when you already know the bot.",
  input: z.strictObject({
    offset: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe("Skip this many entries, to get the next page. Default 0."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(LIST_MAX)
      .optional()
      .describe(`How many to return, up to ${LIST_MAX}. Default ${LIST_DEFAULT}.`),
  }),
  annotations: { readOnlyHint: true, idempotentHint: true },
  run(args, ctx) {
    const members = ctx.services.bus.team.list(ctx.bot.id);
    if (members.length === 0) return { text: "You have no teammates yet.", isError: false };
    const { page, note } = pageOf(members, args, "teammates");
    return { text: `${linesOf(page)}\n${note}`, isError: false };
  },
});

const teamAsk = defineTool({
  name: "team_ask",
  title: "Ask a teammate",
  description: [
    "Send another bot a question or a task, and get its reply. Use it when another bot's job covers the work.",
    "With wait true (the default) the call returns the reply, or after 4 minutes a note that the reply will come later as a new message; then finish your turn and do not ask again.",
    "With wait false it returns at once and the reply comes later as a new message. Use that to hand parts of one goal to several bots at the same time.",
    "Write a message that stands alone: the other bot cannot see your chat. Never ask the bot that asked you; answer it in your final message instead.",
  ].join(" "),
  input: z.strictObject({
    bot: z.string().min(1).max(80).describe("The other bot's name, as team_list shows it."),
    message: z
      .string()
      .min(1)
      .max(LIMITS.messageText)
      .describe("The question or task, with everything the other bot needs to know."),
    wait: z
      .boolean()
      .default(true)
      .describe("true: wait up to 4 minutes for the reply. false: return at once."),
  }),
  run(args, ctx) {
    return ctx.services.bus.team.ask({ botId: ctx.bot.id, runId: ctx.run?.id ?? null }, args, {
      signal: ctx.signal,
      ...(ctx.holdMs === undefined ? {} : { holdMs: ctx.holdMs }),
    });
  },
});

const teamCreateBot = defineTool({
  name: "team_create_bot",
  title: "Propose a new bot",
  description:
    "Propose a new bot for the team, with a name and a job. Only the primary bot can use this. The user sees a card and decides; nothing is created unless they allow it. Use it when the user asks for a new bot, or agrees that one would help.",
  input: z.strictObject({
    name: z.string().trim().min(1).max(LIMITS.botName).describe("A short name, such as Scout."),
    job: z
      .string()
      .trim()
      .min(1)
      .max(LIMITS.job)
      .describe("What the bot owns, in one or two plain sentences."),
  }),
  run(args, ctx) {
    return ctx.services.bus.team.createBot(
      { botId: ctx.bot.id, runId: ctx.run?.id ?? null },
      args,
      { signal: ctx.signal, ...(ctx.holdMs === undefined ? {} : { holdMs: ctx.holdMs }) },
    );
  },
});

export const teamTools: ToolGroup = {
  name: "team",
  scopes: ["bot"],
  tools: [teamList, teamAsk, teamCreateBot],
};
