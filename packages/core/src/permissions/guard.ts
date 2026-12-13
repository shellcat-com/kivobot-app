import type { HelperRole, PermissionMode } from "@kivobot/contracts";
import { CoreError } from "../errors";

// The Full auto guard and the order of the modes (master plan 4.6 and 7.3).

/** Feature flags core reads. All off by default (master plan 14). */
export interface Flags {
  /** Lets the user put a bot in Full auto, after the warning in the UI. */
  fullAutoAllowed(): boolean;
}

export const NO_FLAGS: Flags = { fullAutoAllowed: () => false };

/** From the strictest mode to the loosest. */
export const MODE_ORDER: readonly PermissionMode[] = ["read_only", "ask", "auto_edit", "full_auto"];

export function modeRank(mode: PermissionMode): number {
  return MODE_ORDER.indexOf(mode);
}

/** The stricter of two modes. */
export function stricterMode(a: PermissionMode, b: PermissionMode): PermissionMode {
  return modeRank(a) <= modeRank(b) ? a : b;
}

/**
 * Refuses a change to Full auto unless the `fullAutoAllowed` flag is on. Full auto is never
 * a default and is never set by a bot (master plan 7.3), so only the user's `bots.update`
 * reaches this.
 */
export function assertModeAllowed(mode: PermissionMode, flags: Flags): void {
  if (mode === "full_auto" && !flags.fullAutoAllowed()) {
    throw new CoreError(
      "invalid",
      "Full auto is switched off for this Mac. Turn on the Full auto flag first.",
    );
  }
}

/**
 * The mode for a helper (master plan 4.20): its bot's mode when it may change files, and
 * Read only otherwise. A review or research helper is always Read only. Never looser than the bot.
 */
export function helperMode(
  botMode: PermissionMode,
  role: HelperRole,
  mayChangeFiles: boolean,
): PermissionMode {
  if (role !== "do" || !mayChangeFiles) return "read_only";
  return botMode;
}
