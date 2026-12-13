// Turns what a script reports into plain messages. macOS charges an automation request to
// the app that started KivoBot (Terminal, or the editor that runs it), not to osascript, so
// the permission message names that app and says where to allow it.

/** Apple event errors that mean macOS refused to let KivoBot control the app. */
const PERMISSION_ERRORS = new Set([
  -1743, // errAEEventNotPermitted: the user said no, or switched it off.
  -1744, // errAEEventWouldRequireUserConsent: macOS could not show its prompt.
  -10004, // errAEPrivilegeError
]);

/** The app did not answer the Apple event in time. */
const APPLE_EVENT_TIMEOUT = -1712;
/** The app is not running and could not be started. */
const APP_NOT_RUNNING = -600;
/** The item the script asked for does not exist. */
const NOT_FOUND_ERRORS = new Set([-1728, -1719]);

export type ScriptFailureKind = "permission" | "timeout" | "not_running" | "not_found" | "other";

/** Sorts a failure by its Apple event error number, or by the text osascript printed. */
export function failureKind(number: number | null, message: string): ScriptFailureKind {
  const found = number ?? errorNumberIn(message);
  if (found !== null && PERMISSION_ERRORS.has(found)) return "permission";
  if (/not authori[sz]ed to send apple events/i.test(message)) return "permission";
  if (found === APPLE_EVENT_TIMEOUT) return "timeout";
  if (found === APP_NOT_RUNNING) return "not_running";
  if (found !== null && NOT_FOUND_ERRORS.has(found)) return "not_found";
  return "other";
}

/** The number at the end of an osascript error line, such as `(-1743)`. */
export function errorNumberIn(message: string): number | null {
  const match = /\((-?\d+)\)\s*$/m.exec(message);
  return match ? Number(match[1]) : null;
}

/** The plain message for a permission failure. */
export function permissionMessage(appName: string, program: string | null): string {
  const who = program ?? "the program that started KivoBot";
  return (
    `macOS did not let KivoBot use ${appName}. ` +
    `Open System Settings, then Privacy & Security, then Automation. ` +
    `Under ${who}, turn on ${appName}. Then try again.`
  );
}

/** The first line of what osascript printed, short, for a failure KivoBot did not expect. */
export function shortReason(text: string): string {
  const line =
    text
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? "";
  const cleaned = line.replace(/^.*?execution error:\s*/i, "").replace(/^Error:\s*/, "");
  return cleaned.length > 300 ? `${cleaned.slice(0, 300)}...` : cleaned;
}

/**
 * The name of the app macOS holds responsible for KivoBot: the first parent process that
 * runs from inside an app bundle, such as Terminal or T3 Code. Null when none is found,
 * for example when a launchd agent started KivoBot.
 */
export function responsibleApp(startPid: number = process.pid): string | null {
  let pid = startPid;
  for (let step = 0; step < 32 && pid > 1; step++) {
    const out = Bun.spawnSync(["/bin/ps", "-o", "ppid=", "-o", "comm=", "-p", String(pid)], {
      stdout: "pipe",
      stderr: "ignore",
    });
    if (out.exitCode !== 0) return null;
    const line = out.stdout.toString().trim();
    const match = /^(\d+)\s+(.*)$/.exec(line);
    if (!match) return null;
    const name = appNameIn(match[2] ?? "");
    if (name) return name;
    pid = Number(match[1]);
  }
  return null;
}

/** The outermost app bundle in a program's path: `/Applications/X.app/...` gives `X`. */
export function appNameIn(path: string): string | null {
  const match = /\/([^/]+)\.app\/Contents\//.exec(path);
  return match?.[1] ?? null;
}
