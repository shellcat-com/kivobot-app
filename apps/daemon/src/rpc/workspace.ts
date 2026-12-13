import { lstatSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { parentsSafe } from "../checkpoints/service";
import { type HandlerMap, RpcFailure } from "./types";

// workspace.reveal (M2, T49): opens a file the bot changed, or shows it in Finder, from the
// changed files list under a run. The path must stay inside the bot's workspace, never pass
// through a link, and exist. `/usr/bin/open` runs as an argument list, never a shell string.
//
// The bot wrote these files, so "open" must never run one. macOS launches a script, an app, a
// link file, or a web page when it opens it. Only a plain file whose type is on the short
// list below is opened; anything else is shown in Finder instead.

/** Runs `/usr/bin/open` with these arguments and returns its exit code. */
export type Opener = (args: string[]) => Promise<number>;

/** True when the file names the app that opens it, in place of the app for its type. */
export type OwnAppCheck = (full: string) => Promise<boolean>;

async function spawnOpen(args: string[]): Promise<number> {
  const proc = Bun.spawn(["/usr/bin/open", ...args], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  return proc.exited;
}

/** The attribute where macOS keeps a file's own "Open with" choice. */
const OPEN_WITH = "com.apple.LaunchServices.OpenWith";

/**
 * A file can carry its own "Open with" app, and a bot could set one that runs the file, such
 * as Terminal. `xattr -p` exits 0 when the attribute is there. A check that fails counts as
 * there, so the file is shown and not opened.
 */
export async function hasOwnApp(full: string): Promise<boolean> {
  try {
    const proc = Bun.spawn(["/usr/bin/xattr", "-p", OPEN_WITH, full], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
    return (await proc.exited) === 0;
  } catch {
    return true;
  }
}

/**
 * The file types "open" may open: text, data, PDFs, and pictures that cannot hold a script.
 * Not here on purpose: svg, html, htm, and xml (they can run scripts), and every script,
 * app, installer, and link type. FilesChangedNote.tsx in the web app holds the same list.
 */
export const OPENABLE: ReadonlySet<string> = new Set([
  "md",
  "markdown",
  "txt",
  "csv",
  "tsv",
  "json",
  "log",
  "pdf",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "heic",
]);

/** Whether a path ends in a file type that is safe to open. A name with no type is not. */
export function isOpenable(path: string): boolean {
  return OPENABLE.has(extname(path).slice(1).toLowerCase());
}

/**
 * The full path of a file in the workspace, or a refusal: `invalid` for a path outside the
 * workspace, with `..`, or through a link, and `not_found` for a file that is not there.
 */
export function workspaceFile(root: string, path: string): string {
  return workspaceEntry(root, path).full;
}

function workspaceEntry(root: string, path: string): { full: string; isFile: boolean } {
  const outside = () =>
    new RpcFailure("invalid", "That file is not inside the bot's folder, so it was not opened.");
  if (path.startsWith("/") || path.includes("\\") || path.includes("\0")) throw outside();
  if (!parentsSafe(root, path)) throw outside();
  const full = join(resolve(root), path);
  let info: ReturnType<typeof lstatSync>;
  try {
    info = lstatSync(full);
  } catch {
    throw new RpcFailure("not_found", "That file is no longer there.");
  }
  if (info.isSymbolicLink()) throw outside();
  return { full, isFile: info.isFile() };
}

export function workspaceHandlers(
  open: Opener = spawnOpen,
  platform: NodeJS.Platform = process.platform,
  ownApp: OwnAppCheck = hasOwnApp,
): HandlerMap {
  return {
    "workspace.reveal": async (params, ctx) => {
      if (platform !== "darwin")
        throw new RpcFailure("not_implemented", "Opening files works on macOS only.");
      const bot = ctx.store.bots.get(params.botId);
      if (!bot) throw new RpcFailure("not_found", "That bot was not found.");
      const { full, isFile } = workspaceEntry(bot.workspacePath, params.path);
      // A folder (an app is one), a type off the list, or a file with its own "Open with" app
      // is shown in Finder, never launched.
      const opens = params.action === "open" && isFile && isOpenable(full) && !(await ownApp(full));
      const action = opens ? "open" : "reveal";
      const args = opens ? [full] : ["-R", full];
      // A test daemon (mock engines only) says what it would do instead of doing it.
      if (ctx.config.dev && ctx.config.noRealEngines) {
        console.log(`workspace.reveal ${action} ${params.path} (test daemon, not opened)`);
        return { ok: true };
      }
      const code = await open(args);
      if (code !== 0) throw new RpcFailure("internal", "macOS could not open that file.");
      return { ok: true };
    },
  };
}

export const handlers: HandlerMap = workspaceHandlers();
