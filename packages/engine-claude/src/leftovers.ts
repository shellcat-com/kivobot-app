// Claude Code makes `.claude/.cc-writes` in its working folder to stage file writes, and
// leaves the folder there, empty, when it ends. Claude Code 2.1.328 has no option or
// environment variable that moves it, so the session removes it once the process is gone.

import { existsSync, rmdirSync } from "node:fs";
import { join } from "node:path";

const CLAUDE_DIR = ".claude";
const WRITES_DIR = ".cc-writes";

export interface WorkFolderState {
  /** `.claude` was in the working folder before the session started, so it stays. */
  hadClaudeDir: boolean;
}

/** Call before Claude Code starts. */
export function workFolderState(cwd: string): WorkFolderState {
  return { hadClaudeDir: existsSync(join(cwd, CLAUDE_DIR)) };
}

/**
 * Removes `.claude/.cc-writes` when it is empty, and then `.claude` when this session made it
 * and it is empty too. `rmdir` refuses a folder that holds anything, so no file is ever lost.
 */
export function removeEmptyWritesFolder(cwd: string, before: WorkFolderState): void {
  const claudeDir = join(cwd, CLAUDE_DIR);
  for (const dir of [join(claudeDir, WRITES_DIR), ...(before.hadClaudeDir ? [] : [claudeDir])]) {
    try {
      rmdirSync(dir);
    } catch {
      // Not there, or not empty: leave it.
      return;
    }
  }
}
