import type { Bot } from "@kivobot/contracts";
import type { MemoryFiles } from "./instructions";

// Where the prompt reads the memory files from. The daemon passes a source that reads the
// data folder (`fileMemorySource` in `./files`). The memory task may pass its own.

export interface MemorySource {
  read(bot: Bot): MemoryFiles;
}

/** A source with no files, for tests and for a runtime that was given no data folder. */
export const EMPTY_MEMORY: MemorySource = {
  read: (bot) => ({
    botPath: `bots/${bot.id}/MEMORY.md`,
    botContent: "",
    userPath: "USER.md",
    userContent: "",
  }),
};

/** The bot's home folder inside the data folder (master plan 6.7). */
export function botHomePath(dataDir: string, botId: string): string {
  return `${dataDir.replace(/\/+$/, "")}/bots/${botId}`;
}

export function botMemoryPath(dataDir: string, botId: string): string {
  return `${botHomePath(dataDir, botId)}/MEMORY.md`;
}

export function userMemoryPath(dataDir: string): string {
  return `${dataDir.replace(/\/+$/, "")}/USER.md`;
}

/** A new bot's MEMORY.md: the four headings of master plan 4.8. */
export function starterMemory(bot: Pick<Bot, "job">): string {
  const job = bot.job?.trim() ?? "";
  return `# Job\n\n${job.length > 0 ? `${job}\n\n` : ""}# Rules\n\n# Preferences\n\n# Work log\n`;
}
