import { object, type Schema } from "../schema";
import { type MacApp, SLOW_APP_CALL_TIMEOUT_MS } from "../spec";
import { date, endAfterStart, flag, id, limit, optionalText, out, text } from "./fields";

/** Said in every Calendar tool (master plan 4.17). */
const LIMITS =
  "Calendar on this Mac is reached through AppleScript, which is basic and can be slow.";

/** The longest range List events reads at once, so one call stays within its time limit. */
export const MAX_RANGE_DAYS = 62;

const event = object(
  {
    id: out.string,
    calendar: out.string,
    title: out.string,
    start: out.stringOrNull,
    end: out.stringOrNull,
    allDay: out.boolean,
  },
  ["id", "calendar", "title", "start", "end", "allDay"],
);

/** What Change an event returns: the event as it is now, and which events changed. */
const changedEvent = object({ ...event.properties, span: out.string }, [...event.required, "span"]);

/** What Delete an event returns. `occurrence` is the start of the event the bot named. */
const deletedEvent = object(
  {
    deleted: out.boolean,
    id: out.string,
    title: out.string,
    span: out.string,
    occurrence: out.stringOrNull,
  },
  ["deleted", "id", "title", "span", "occurrence"],
);

const calendarName = text("The calendar's name, from List events.", 200);
const eventId = id(
  "The event's id, from List events. Every repeat of a repeating event has the same id.",
);
const occurrence = date(
  "The start of the one event you mean, as List events gave it. For a repeating event, the start of that repeat.",
);

/** Which events of a repeating event a change or delete reaches (T44 review). */
export const SPANS = ["this", "all"] as const;
export type Span = (typeof SPANS)[number];
const span: Schema = {
  type: "string",
  enum: SPANS,
  default: "this",
  description:
    'For a repeating event: "this" (the default) for only the repeat that starts at occurrence, or "all" for every repeat. Ask the user which one they mean before you use "all".',
};

export const calendar: MacApp = {
  id: "calendar",
  name: "Calendar",
  bundle: "/System/Applications/Calendar.app",
  statusScript: "calendar/status.js",
  slowNote: "Calendar can be slow with many events. Try a shorter range.",
  callTimeoutMs: SLOW_APP_CALL_TIMEOUT_MS,
  tools: [
    {
      name: "list_events",
      title: "List events",
      description: `Lists events in Calendar on this Mac that overlap a time range, earliest first. The range can be at most ${MAX_RANGE_DAYS} days. repeats is true for a repeating event. Repeating events can be missing when the first one is before the range. ${LIMITS}`,
      effect: "read",
      input: object(
        {
          start: date("The start of the range."),
          end: date("The end of the range."),
          calendar: text("The name of one calendar. Leave out for all calendars.", 200),
          limit: limit(100, 500),
        },
        ["start", "end"],
      ),
      output: object(
        {
          events: out.list(
            object(
              {
                id: out.string,
                calendar: out.string,
                title: out.string,
                start: out.stringOrNull,
                end: out.stringOrNull,
                allDay: out.boolean,
                location: out.stringOrNull,
                repeats: out.boolean,
              },
              ["id", "calendar", "title", "start", "end", "allDay", "location", "repeats"],
            ),
          ),
          more: out.boolean,
        },
        ["events", "more"],
      ),
      script: "calendar/list_events.js",
      dateFields: ["start", "end"],
      rule: (input) => {
        const order = endAfterStart(input.start, input.end);
        if (order) return order;
        const days = (Date.parse(String(input.end)) - Date.parse(String(input.start))) / 86_400_000;
        return days > MAX_RANGE_DAYS
          ? `the range can be at most ${MAX_RANGE_DAYS} days. Ask for a shorter one.`
          : null;
      },
    },
    {
      name: "add_event",
      title: "Add an event",
      description: `Adds an event in Calendar on this Mac. Without a calendar, it goes in the first calendar that can be changed. An all-day event ends on the day after its last day. ${LIMITS}`,
      effect: "change",
      input: object(
        {
          title: text("The event's title.", 500),
          start: date("When it starts."),
          end: date("When it ends."),
          calendar: text("The name of a calendar that can be changed.", 200),
          allDay: flag("An all-day event.", false),
          location: text("Where it is.", 500),
          notes: text("Notes on the event.", 10_000),
        },
        ["title", "start", "end"],
      ),
      output: event,
      script: "calendar/add_event.js",
      dateFields: ["start", "end"],
      rule: (input) => endAfterStart(input.start, input.end),
    },
    {
      name: "change_event",
      title: "Change an event",
      description: `Changes the fields you give for one event in Calendar on this Mac. Takes the id, calendar, and start (as occurrence) from List events. A new start alone keeps the event's length. Through AppleScript, a repeating event can only be changed as a whole, with span "all". KivoBot always asks the user first, and this cannot be set to Always allow. ${LIMITS}`,
      effect: "change",
      alwaysAsk: true,
      input: object(
        {
          id: eventId,
          calendar: calendarName,
          occurrence,
          span,
          title: text("The new title.", 500),
          start: date("The new start."),
          end: date("The new end."),
          allDay: flag("Make it an all-day event, or not."),
          location: optionalText("The new place. Empty removes it.", 500),
          notes: optionalText("The new notes. Empty removes them.", 10_000),
        },
        ["id", "calendar", "occurrence"],
      ),
      output: changedEvent,
      script: "calendar/change_event.js",
      dateFields: ["occurrence", "start", "end"],
      rule: (input) => {
        const fields = ["title", "start", "end", "allDay", "location", "notes"];
        if (!fields.some((f) => input[f] !== undefined))
          return "give at least one field to change.";
        return endAfterStart(input.start, input.end);
      },
    },
    {
      name: "delete_event",
      title: "Delete an event",
      description: `Deletes one event in Calendar on this Mac. Takes the id, calendar, and start (as occurrence) from List events. Through AppleScript, a repeating event can only be deleted as a whole, with span "all". KivoBot always asks the user first, and this cannot be set to Always allow. ${LIMITS}`,
      effect: "change",
      alwaysAsk: true,
      input: object({ id: eventId, calendar: calendarName, occurrence, span }, [
        "id",
        "calendar",
        "occurrence",
      ]),
      output: deletedEvent,
      script: "calendar/delete_event.js",
      dateFields: ["occurrence"],
    },
  ],
};
