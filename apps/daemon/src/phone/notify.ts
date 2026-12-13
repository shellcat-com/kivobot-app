import type { Logger } from "@kivobot/core/ports";
import { featuresOf, hostSystem } from "@kivobot/engine-kit/platform";

// The Mac's own notification for phone access (T54). The daemon sends it the moment phone
// access is turned on, a network is allowed, or a phone pairs. It does not wait for the
// Mac's page to ask, and nothing the page does can take it back: a program that can drive
// the page can dismiss the page's banner, but not a notification macOS already showed.
//
// It runs /usr/bin/osascript from an argument list. The script is fixed. The words to show
// are separate arguments that the script reads as `argv`, so a phone's name is never part
// of the script, whatever it holds.

export type PhoneNotice =
  | { kind: "turned_on" }
  | { kind: "network_allowed" }
  | { kind: "paired"; name: string };

export const NOTIFY_LIMITS = {
  /** Notifications of one kind in `windowMs`. More than that are logged, not shown. */
  perKind: 5,
  windowMs: 60_000,
  timeoutMs: 5_000,
} as const;

export const NOTIFY_TITLE = "KivoBot phone access";

/** The fixed script. `item 1 of argv` is the text and `item 2 of argv` the title. */
export const NOTIFY_SCRIPT = [
  "on run argv",
  "display notification (item 1 of argv) with title (item 2 of argv)",
  "end run",
] as const;

/** The words of a notice. Each starts with fixed text, so it never reads as an option. */
export function noticeText(notice: PhoneNotice): string {
  if (notice.kind === "paired") {
    return `A phone was paired: ${notice.name}. Not you? Revoke it in Settings → Phone.`;
  }
  if (notice.kind === "network_allowed") {
    return "Phone access was allowed on this network. Not you? Turn it off in Settings → Phone.";
  }
  return "Phone access was turned on. Not you? Turn it off in Settings → Phone.";
}

/**
 * The whole command. macOS: the program, the fixed script, then the text and the title.
 * Linux: notify-send, with `--` so the words never read as options (T55, untested).
 */
export function notifyArgv(
  text: string,
  title: string = NOTIFY_TITLE,
  platform: string = process.platform,
): string[] {
  if (hostSystem(platform) === "linux") {
    return ["notify-send", "--app-name=KivoBot", "--", title, text];
  }
  return ["/usr/bin/osascript", ...NOTIFY_SCRIPT.flatMap((line) => ["-e", line]), text, title];
}

/** Runs a command from an argument list. Resolves to its exit code, or null if it did not run. */
export type NotifyRun = (argv: string[]) => Promise<number | null>;

export async function spawnNotify(argv: string[]): Promise<number | null> {
  try {
    const child = Bun.spawn(argv, {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      timeout: NOTIFY_LIMITS.timeoutMs,
    });
    return await child.exited;
  } catch {
    return null;
  }
}

export interface PhoneNotifier {
  /** Sends the notice now. It does not wait for macOS and never throws. */
  send(notice: PhoneNotice): void;
}

/**
 * The notifier of this system. On macOS it runs osascript, on Linux notify-send. On Windows
 * `run` is null and a notice is only logged (T55).
 */
export function phoneNotifier(options: {
  log: Logger;
  now?: () => number;
  /** null: this system has no notification to send. */
  run: NotifyRun | null;
}): PhoneNotifier {
  const now = options.now ?? Date.now;
  const sent = new Map<PhoneNotice["kind"], number[]>();
  return {
    send(notice) {
      const at = now();
      const lately = (sent.get(notice.kind) ?? []).filter((t) => at - t < NOTIFY_LIMITS.windowMs);
      sent.set(notice.kind, lately);
      if (lately.length >= NOTIFY_LIMITS.perKind) {
        options.log.warn("phone.notify_limited", { kind: notice.kind });
        return;
      }
      lately.push(at);
      if (options.run === null) {
        options.log.info("phone.notify_skipped", { kind: notice.kind });
        return;
      }
      // A phone's name is never logged with the notice: only its kind.
      options.log.info("phone.notified", { kind: notice.kind });
      void options.run(notifyArgv(noticeText(notice))).then(
        (code) => {
          if (code !== 0) options.log.warn("phone.notify_failed", { kind: notice.kind });
        },
        () => options.log.warn("phone.notify_failed", { kind: notice.kind }),
      );
    },
  };
}

/** osascript on macOS, notify-send on Linux, nothing on Windows (T55). */
export function systemNotifyRun(platform: string = process.platform): NotifyRun | null {
  return featuresOf(hostSystem(platform)).phoneNotice ? spawnNotify : null;
}
