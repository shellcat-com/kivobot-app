import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { botHomePath, botMemoryPath, starterMemory } from "@kivobot/core/prompt";
import { skillsOf } from "@kivobot/core/skills";
import type { HandlerMap } from "./types";

// bots.*: create, change, move to another connection, reset, and delete.
// bots.snooze, bots.wake, and bots.setPaused are in attention.ts.
// bots.createFromTemplate is in templates.ts.

export const handlers: HandlerMap = {
  "bots.create": (params, ctx) => {
    const bot = ctx.runtime.bots.create(params);
    // The default workspace is a new, empty folder (master plan 7.3). The home folder in the
    // data folder holds the bot's memory (master plan 4.8 and 6.7).
    mkdirSync(bot.workspacePath, { recursive: true });
    mkdirSync(botHomePath(ctx.config.dataDir, bot.id), { recursive: true });
    const memory = botMemoryPath(ctx.config.dataDir, bot.id);
    if (!existsSync(memory)) writeFileSync(memory, starterMemory(bot), { mode: 0o600 });
    return bot;
  },
  "bots.update": (params, ctx) => {
    // M2, T43: every skill named must be in the library.
    const skills = skillsOf(ctx.runtime);
    const checked =
      params.skills !== undefined && skills
        ? { ...params, skills: skills.checkBotSkills(params.skills) }
        : params;
    const bot = ctx.runtime.bots.update(checked);
    if (params.workspacePath !== undefined) mkdirSync(bot.workspacePath, { recursive: true });
    return bot;
  },
  "bots.setConnection": (params, ctx) =>
    ctx.runtime.bots.setConnection(params.id, params.connectionId, {
      model: params.model,
      effort: params.effort,
      carrySummary: params.carrySummary,
    }),
  "bots.resetConversation": async (params, ctx) => {
    await ctx.runtime.bots.resetConversation(params.id);
    return { ok: true };
  },
  "bots.delete": async (params, ctx) => {
    await ctx.runtime.bots.delete(params.id);
    // Deleting a bot deletes its memory (master plan 4.8). Its workspace stays: those files
    // are the user's.
    rmSync(botHomePath(ctx.config.dataDir, params.id), { recursive: true, force: true });
    return { ok: true };
  },
};
