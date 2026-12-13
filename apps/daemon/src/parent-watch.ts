// The Mac app starts kivobotd as its child (T36) and stops it on Quit. When the app ends any
// other way (a signal, a crash), the daemon used to keep running with nobody to stop it, and
// the next app open reused it (T46, item 11). With KIVOBOT_EXIT_WITH_PARENT=1, which only the
// app's launcher sets, the daemon stops itself once the process that started it is gone.
//
// The launcher also passes its own pid in KIVOBOT_PARENT_PID. The daemon compares its parent
// with that pid from the very first line, so an app killed while the daemon was still
// starting is noticed too, not taken for the parent.

/** How often the parent is checked. */
export const PARENT_CHECK_MS = 2_000;

/**
 * The pid the parent must have: KIVOBOT_PARENT_PID when it is a pid, else the parent at
 * start. null when the daemon should not watch at all.
 */
export function expectedParent(
  env: Record<string, string | undefined>,
  ppidAtStart: number,
): number | null {
  if (env.KIVOBOT_EXIT_WITH_PARENT !== "1") return null;
  const given = Number(env.KIVOBOT_PARENT_PID);
  return Number.isInteger(given) && given > 1 ? given : ppidAtStart;
}

/** True when the process that started this one is gone: the parent is not the one expected. */
export function parentGone(expected: number, ppid: number): boolean {
  return ppid !== expected || ppid <= 1;
}

/**
 * Calls `onGone` once, when this process's parent is no longer `expected`: the parent ended
 * and the system adopted this process. Returns a function that stops watching.
 */
export function watchParent(
  expected: number,
  onGone: () => void,
  options: { everyMs?: number; ppid?: () => number } = {},
): () => void {
  const read = options.ppid ?? (() => process.ppid);
  const timer = setInterval(() => {
    if (!parentGone(expected, read())) return;
    clearInterval(timer);
    onGone();
  }, options.everyMs ?? PARENT_CHECK_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
