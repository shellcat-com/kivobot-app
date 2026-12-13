import { MemoryLimitError } from "@kivobot/core/memory";
import { z } from "zod";
import { windowOf } from "./quality";
import { defineTool, type ToolGroup } from "./types";

// The memory tools (master plan 4.8): the bot's own MEMORY.md and the shared USER.md.

const file = z
  .enum(["bot", "user"])
  .describe(
    '"bot": your own memory file, MEMORY.md. "user": USER.md, facts about the user that every bot shares.',
  );

/** The most characters of a memory file one memory_read returns. */
const MEMORY_READ_CHARS = 7_000;

const memoryRead = defineTool({
  name: "memory_read",
  title: "Read memory",
  description:
    "Read your memory file (MEMORY.md: your job, rules, preferences, and work log) or the shared user file (USER.md), up to 7,000 characters a call. Both are already in your instructions, so read one only after you are told it changed, not at the start of every task.",
  input: z.strictObject({
    file,
    offset: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe("Start at this character, to read the rest of a long file. Default 0."),
  }),
  annotations: { readOnlyHint: true, idempotentHint: true },
  run(args, ctx) {
    const read = ctx.services.bus.memory.get(args.file, ctx.bot.id);
    const header = `${read.path} (${read.content.length.toLocaleString("en-US")} characters)`;
    if (read.content.length === 0)
      return { text: `${header}\n\nThe file is empty.`, isError: false };
    const { part, note } = windowOf(read.content, args.offset, MEMORY_READ_CHARS);
    return { text: `${header}\n\n${part}${note ? `\n\n[${note}]` : ""}`, isError: false };
  },
});

const memoryWrite = defineTool({
  name: "memory_write",
  title: "Write memory",
  description:
    "Change your memory file or the shared user file when you learn something that should last: a rule, a preference, a fact about the user, or a work log line. Keep it short. Never store passwords, keys, or card numbers. A file may hold at most 32,768 characters.",
  input: z.strictObject({
    file,
    mode: z
      .enum(["replace", "append"])
      .describe(
        '"replace": the content becomes the whole file. "append": the content is added at the end.',
      ),
    content: z.string().describe("The text to write, in Markdown."),
  }),
  annotations: { destructiveHint: true },
  run(args, ctx) {
    const { memory } = ctx.services.bus;
    const by = { kind: "bot" as const, botId: ctx.bot.id };
    const botId = args.file === "bot" ? ctx.bot.id : null;
    try {
      const done =
        args.mode === "replace"
          ? memory.set(args.file, botId, args.content, by)
          : memory.append(args.file, botId, args.content, by);
      const name = args.file === "bot" ? "Your memory file" : "USER.md";
      return {
        text: `${name} is saved. It is now ${done.length.toLocaleString("en-US")} characters long.`,
        isError: false,
      };
    } catch (error) {
      if (error instanceof MemoryLimitError) return { text: error.message, isError: true };
      throw error;
    }
  },
});

export const memoryTools: ToolGroup = {
  name: "memory",
  scopes: ["bot"],
  tools: [memoryRead, memoryWrite],
};
