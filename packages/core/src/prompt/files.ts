import { readFileSync } from "node:fs";
import { botMemoryPath, type MemorySource, userMemoryPath } from "./memory";

// The memory files from the data folder. A missing file reads as empty.

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

export function fileMemorySource(dataDir: string): MemorySource {
  return {
    read(bot) {
      const botPath = botMemoryPath(dataDir, bot.id);
      const userPath = userMemoryPath(dataDir);
      return {
        botPath,
        botContent: readText(botPath),
        userPath,
        userContent: readText(userPath),
      };
    },
  };
}
