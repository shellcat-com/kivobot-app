import type { RunTrigger } from "@kivobot/contracts";

// The hidden context block that goes before the text of each turn (master plan 4.12).
// The adapter receives it already wrapped in <kivobot-context> tags.

export interface TurnTrigger {
  kind: RunTrigger;
  /** Who or what started it, when known: a routine's name, the asking bot's name. */
  from?: string | null;
}

/** A change to a memory file made outside the session since the bot's last turn. */
export interface MemoryChange {
  scope: "bot" | "user";
  /** Who changed it, such as "the user, in the Memory tab". */
  by?: string | null;
}

const TRIGGER_LINES: Record<RunTrigger, (from: string | null) => string> = {
  user: () => "Trigger: user. The user sent this in chat.",
  routine: (from) =>
    `Trigger: routine${from ? ` "${from}"` : ""}. The user may not be watching. Finish the work without waiting for answers when you can.`,
  peer: (from) =>
    `Trigger: peer. ${from ?? "Another bot"} sent this. Your final message is your reply to them.`,
  reply: (from) =>
    `Trigger: reply. ${from ? `${from}'s answer` : "An answer"} arrived after your earlier turn ended.`,
  handoff: (from) =>
    `Trigger: handoff. The user handed this over to you${from ? ` from ${from}` : ""}.`,
  helper: () => "Trigger: helper. Another agent gave you this task.",
  system: () => "Trigger: system. KivoBot started this run.",
};

function formatIn(now: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);
}

/** The time in the user's time zone, such as "Mon, 23 Nov 2026 at 09:00 (Europe/London)". */
export function formatContextTime(now: number, timeZone: string): string {
  try {
    return `${formatIn(now, timeZone)} (${timeZone})`;
  } catch {
    return `${formatIn(now, "UTC")} (UTC)`;
  }
}

/**
 * The context block for one turn: the time, the trigger, memory changes, and the lines other
 * parts of the system add (a late answer, a mention, a helper's result).
 */
export function buildTurnContext(
  trigger: TurnTrigger,
  now: number,
  memoryChanges: readonly MemoryChange[] = [],
  extraLines: readonly string[] = [],
  timeZone = "UTC",
): string {
  const lines = [
    `Time: ${formatContextTime(now, timeZone)}`,
    TRIGGER_LINES[trigger.kind](trigger.from ?? null),
  ];
  for (const change of memoryChanges) {
    const file = change.scope === "bot" ? "Your memory file" : "The shared user file";
    lines.push(
      `${file} changed outside this chat${change.by ? `, by ${change.by}` : ""}. Read it again before you rely on it.`,
    );
  }
  for (const line of extraLines) {
    const text = line.trim();
    if (text.length > 0) lines.push(text);
  }
  return `<kivobot-context>\n${lines.join("\n")}\n</kivobot-context>`;
}
