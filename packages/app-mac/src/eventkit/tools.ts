// Calendar and Reminders through the EventKit helper (T44). The tools keep the names, input
// and output shapes, and "always ask" rules of the AppleScript tools. Only the descriptions
// change, because the AppleScript limits no longer apply.

import { MAX_RANGE_DAYS } from "../apps/calendar";
import type { MacApp, MacTool } from "../spec";

/** What each app reads and changes through the helper. */
export type EventKitEntity = "event" | "reminder";

/** The This Mac apps the helper serves. */
export const EVENTKIT_ENTITIES: Readonly<Record<string, EventKitEntity>> = {
  calendar: "event",
  reminders: "reminder",
};

const ALWAYS_ASKS = "KivoBot always asks the user first, and this cannot be set to Always allow.";

const DESCRIPTIONS: Readonly<Record<string, string>> = {
  list_events: `Lists events in Calendar on this Mac that overlap a time range, earliest first. Each repeat of a repeating event is listed on its own, with repeats true and that repeat's start. The range can be at most ${MAX_RANGE_DAYS} days.`,
  add_event:
    "Adds an event in Calendar on this Mac. Without a calendar, it goes in the default calendar. An all-day event ends on the day after its last day.",
  change_event: `Changes the fields you give for one event in Calendar on this Mac. Takes the id, calendar, and start (as occurrence) from List events. For a repeating event it changes only the repeat that starts at occurrence, unless span is "all": then a new start or end moves every repeat by the same amount. A new start alone keeps the event's length. ${ALWAYS_ASKS}`,
  delete_event: `Deletes one event in Calendar on this Mac. Takes the id, calendar, and start (as occurrence) from List events. For a repeating event it deletes only the repeat that starts at occurrence, unless span is "all": then it deletes every repeat. ${ALWAYS_ASKS}`,
  list_reminders:
    "Lists reminders in Reminders on this Mac, from one list or from all, list by list and soonest due first. Open reminders only, unless includeCompleted is true. Subtasks and tags are not shown.",
  add_reminder:
    "Adds a reminder in Reminders on this Mac. Without a list, it goes in the default list. A due time also sets an alert at that time.",
  complete_reminder:
    "Marks a reminder in Reminders on this Mac as done. Takes an id from List reminders.",
  delete_reminder: `Deletes a reminder in Reminders on this Mac. Takes an id from List reminders. ${ALWAYS_ASKS}`,
};

/** The app's tools as the helper serves them. */
export function eventKitTools(app: MacApp): MacTool[] {
  return app.tools.map((tool) => ({
    ...tool,
    description: DESCRIPTIONS[tool.name] ?? tool.description,
  }));
}

/**
 * The tool's input as the helper takes it: the same fields, with each date as milliseconds
 * since 1970. `prepareInput` has already checked the dates and made a bare date local midnight.
 */
export function helperInput(
  tool: MacTool,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...input };
  for (const field of tool.dateFields ?? []) {
    const value = out[field];
    if (typeof value === "string") out[field] = Date.parse(value);
  }
  return out;
}
