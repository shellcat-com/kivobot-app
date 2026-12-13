import { PAGE_LIMITS } from "@kivobot/contracts";
import { CoreError } from "@kivobot/core";
import { pagesOf } from "@kivobot/core/pages";
import { z } from "zod";
import { defineTool, type ToolGroup } from "./types";

// page_share (M2, T50): share a file from the bot's folder with the user as a page. The user
// sees a card in the chat that opens a reader. The rules (kinds, sizes, versions) are in
// `@kivobot/core/pages`; this file turns them into the tool's words.

const pageShare = defineTool({
  name: "page_share",
  title: "Share a page",
  description: [
    "Share a file from your folder with the user as a page: Markdown, HTML, PDF, CSV, or an image.",
    "Use it for anything longer than about 15 lines, such as a plan, a report, or a guide, and give a short summary in chat.",
    "Share the same path again after you change the file to add a new version.",
    "HTML pages cannot load anything from the internet, so put scripts and styles inside the file. Do not use it for short answers.",
  ].join(" "),
  input: z.strictObject({
    path: z
      .string()
      .min(1)
      .max(1024)
      .describe("The file, relative to your folder or as a full path inside it."),
    title: z
      .string()
      .min(1)
      .max(PAGE_LIMITS.title)
      .describe("The page's title, 1 to 80 characters, as plain text."),
    summary: z
      .string()
      .min(1)
      .max(PAGE_LIMITS.summary)
      .describe("One or two plain sentences under the title, up to 200 characters."),
  }),
  annotations: { readOnlyHint: false, idempotentHint: true },
  run(args, ctx) {
    const pages = pagesOf(ctx.services.runtime);
    if (!pages) return { text: "Pages are not available in this build.", isError: true };
    try {
      const result = pages.share({
        botId: ctx.bot.id,
        run: ctx.run ? { id: ctx.run.id, groupId: ctx.run.groupId ?? null } : null,
        sessionId: ctx.token.sessionId,
        path: args.path,
        title: args.title,
        summary: args.summary,
      });
      const { page } = result;
      if (result.created) {
        return {
          text: `Shared "${page.title}" as a page (version 1). The user sees a card in chat.`,
          isError: false,
        };
      }
      if (!result.changed) {
        return {
          text: `"${page.title}" is already shared as version ${page.version}, and the file has not changed since. Change the file first to add a new version.`,
          isError: false,
        };
      }
      return { text: `Updated "${page.title}" (version ${page.version}).`, isError: false };
    } catch (error) {
      if (error instanceof CoreError) return { text: error.message, isError: true };
      throw error;
    }
  },
});

export const pageTools: ToolGroup = {
  name: "pages",
  scopes: ["bot"],
  tools: [pageShare],
};
