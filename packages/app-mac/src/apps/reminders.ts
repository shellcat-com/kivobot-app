import { object } from "../schema";
import type { MacApp } from "../spec";
import { date, flag, id, limit, out, text } from "./fields";

/** Said in every Reminders tool (master plan 4.17). */
const LIMITS =
  "Reminders on this Mac is reached through AppleScript, which is basic and can be slow: no subtasks, tags, or repeats.";

export const reminders: MacApp = {
  id: "reminders",
  name: "Reminders",
  bundle: "/System/Applications/Reminders.app",
  statusScript: "reminders/status.js",
  slowNote: "Reminders can be slow with many reminders.",
  tools: [
    {
      name: "list_reminders",
      title: "List reminders",
      description: `Lists reminders in Reminders on this Mac, from one list or from all. Open reminders only, unless includeCompleted is true. ${LIMITS}`,
      effect: "read",
      input: object({
        list: text("The name of one list. Leave out for all lists.", 200),
        includeCompleted: flag("Also list completed reminders.", false),
        limit: limit(50, 200),
      }),
      output: object(
        {
          reminders: out.list(
            object(
              {
                id: out.string,
                title: out.string,
                list: out.string,
                due: out.stringOrNull,
                allDay: out.boolean,
                completed: out.boolean,
                notes: out.stringOrNull,
              },
              ["id", "title", "list", "due", "allDay", "completed", "notes"],
            ),
          ),
          more: out.boolean,
        },
        ["reminders", "more"],
      ),
      script: "reminders/list_reminders.js",
    },
    {
      name: "add_reminder",
      title: "Add a reminder",
      description: `Adds a reminder in Reminders on this Mac. Without a list, it goes in the default list. ${LIMITS}`,
      effect: "change",
      input: object(
        {
          title: text("What to be reminded of.", 500),
          list: text("The name of an existing list.", 200),
          due: date("When it is due."),
          allDay: flag("Due on the day, with no time.", false),
          notes: text("Notes on the reminder.", 10_000),
        },
        ["title"],
      ),
      output: object(
        { id: out.string, title: out.string, list: out.string, due: out.stringOrNull },
        ["id", "title", "list", "due"],
      ),
      script: "reminders/add_reminder.js",
      dateFields: ["due"],
    },
    {
      name: "complete_reminder",
      title: "Complete a reminder",
      description: `Marks a reminder in Reminders on this Mac as done. Takes an id from List reminders. ${LIMITS}`,
      effect: "change",
      input: object({ id: id("The reminder's id, from List reminders.") }, ["id"]),
      output: object({ id: out.string, title: out.string, completed: out.boolean }, [
        "id",
        "title",
        "completed",
      ]),
      script: "reminders/complete_reminder.js",
    },
    {
      name: "delete_reminder",
      title: "Delete a reminder",
      description: `Deletes a reminder in Reminders on this Mac. Takes an id from List reminders. KivoBot always asks the user first, and this cannot be set to Always allow. ${LIMITS}`,
      effect: "change",
      alwaysAsk: true,
      input: object({ id: id("The reminder's id, from List reminders.") }, ["id"]),
      output: object({ deleted: out.boolean, id: out.string, title: out.string }, [
        "deleted",
        "id",
        "title",
      ]),
      script: "reminders/delete_reminder.js",
    },
  ],
};
