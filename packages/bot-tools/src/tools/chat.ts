import type { Bot } from "@kivobot/contracts";
import { CoreError } from "@kivobot/core";
import { chatReadPage } from "@kivobot/core/handoff";
import { sharesOf } from "@kivobot/core/shares";
import { z } from "zod";
import { defineTool, type ToolGroup } from "./types";

// chat_read (master plan 4.7 and 4.18): read part of another bot's chat. It works only while
// the bot holds a share grant on that chat, from a hand-off or a mention. A grant covers that
// one chat: not the other bot's memory, not any other chat.

/** How many items one call reads when the bot does not say. */
const DEFAULT_COUNT = 30;
const MAX_COUNT = 200;

const chatRead = defineTool({
  name: "chat_read",
  title: "Read another bot's chat",
  description: [
    "Read the recent part of another bot's chat: messages and the titles of tools it used, oldest first, at most 8,000 characters per call.",
    "It works only when the user has shared that chat with you, by handing work to you from it or by mentioning that bot with @. Your request says when that is so.",
    "To read further back, call it again with the before value the last call gave you.",
  ].join(" "),
  input: z.strictObject({
    bot: z
      .string()
      .min(1)
      .max(80)
      .describe("The other bot's name, as the user or your request names it."),
    count: z
      .number()
      .int()
      .min(1)
      .max(MAX_COUNT)
      .default(DEFAULT_COUNT)
      .describe(`How many recent items to read. Default ${DEFAULT_COUNT}.`),
    before: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe("Read the items before this point. Use the value a previous call gave you."),
  }),
  annotations: { readOnlyHint: true, idempotentHint: true },
  run(args, ctx) {
    const { runtime } = ctx.services;
    const source = find(runtime.store.bots.list(), args.bot);
    if (!source) {
      return { text: `There is no bot called "${args.bot}".`, isError: true };
    }
    if (source.id === ctx.bot.id) {
      return { text: "That is your own chat. You already have it.", isError: true };
    }
    if (!sharesOf(runtime).service.canRead(ctx.bot.id, source.id)) {
      return {
        text: `You may not read ${source.name}'s chat. Only the user can share it with you, by handing work to you from it or by mentioning ${source.name} with @. Ask the user if you need it.`,
        isError: true,
      };
    }
    try {
      const page = chatReadPage(
        runtime.store,
        source,
        { count: args.count, ...(args.before === undefined ? {} : { before: args.before }) },
        runtime.settings().timeZone,
      );
      return { text: page.text, isError: false };
    } catch (error) {
      if (error instanceof CoreError) return { text: error.message, isError: true };
      throw error;
    }
  },
});

/** A bot by name (any case), slug, or id. */
function find(bots: Bot[], name: string): Bot | null {
  const wanted = name.trim().replace(/^@/, "").toLowerCase();
  if (wanted.length === 0) return null;
  return (
    bots.find(
      (b) => b.name.toLowerCase() === wanted || b.slug === wanted || b.id.toLowerCase() === wanted,
    ) ?? null
  );
}

export const chatTools: ToolGroup = {
  name: "chat",
  scopes: ["bot"],
  tools: [chatRead],
};
