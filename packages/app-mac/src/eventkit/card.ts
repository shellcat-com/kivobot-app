// The approval card's line for changing or deleting a Calendar event (T44 review). It names
// the event by its real title when KivoBot could look it up, and says plainly whether the
// call reaches only one event or every repeat.

/** What a read-only lookup found about the event. Null when it could not look. */
export interface FoundEvent {
  title: string;
  repeats: boolean;
}

const TITLE_MAX = 80;
const VALUE_MAX = 60;

/** A date and, unless it is midnight, a time: "Thu, Nov 26, 2026 at 3:00 PM". */
export function cardDate(value: string): string {
  const date = new Date(Date.parse(value));
  if (Number.isNaN(date.getTime())) return value;
  const day = date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  if (date.getHours() === 0 && date.getMinutes() === 0) return day;
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return `${day} at ${time}`;
}

function quoted(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return JSON.stringify(flat.length > max ? `${flat.slice(0, max - 1)}…` : flat);
}

/** What a change sets, in a few words each. */
function changes(input: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (typeof input.title === "string") out.push(`new title ${quoted(input.title, VALUE_MAX)}`);
  if (typeof input.start === "string") out.push(`new start ${cardDate(input.start)}`);
  if (typeof input.end === "string") out.push(`new end ${cardDate(input.end)}`);
  if (typeof input.allDay === "boolean") out.push(input.allDay ? "all day" : "not all day");
  if (typeof input.location === "string") {
    out.push(input.location ? `new place ${quoted(input.location, VALUE_MAX)}` : "place removed");
  }
  if (typeof input.notes === "string") out.push(input.notes ? "new notes" : "notes removed");
  return out;
}

/**
 * The card's line for `change_event` or `delete_event`, from the checked input:
 * `Delete "Dentist" in Home, only this one on Thu, Nov 26, 2026 at 3:00 PM.`
 * `Change "Stand-up" in Work, every repeat: new start Mon, Nov 30, 2026 at 9:45 AM.`
 */
export function eventCardLine(
  tool: "change_event" | "delete_event",
  input: Record<string, unknown>,
  found: FoundEvent | null,
): string {
  const verb = tool === "delete_event" ? "Delete" : "Change";
  const name = found?.title
    ? quoted(found.title, TITLE_MAX)
    : `the event with id ${quoted(String(input.id), 40)}`;
  const calendar = quoted(String(input.calendar), 40);
  const occurrence = cardDate(String(input.occurrence));
  const which =
    input.span === "all" && found?.repeats !== false
      ? "every repeat"
      : `only this one on ${occurrence}`;
  const head = `${verb} ${name} in ${calendar}, ${which}`;
  if (tool === "delete_event") return `${head}.`;
  const set = changes(input);
  return set.length > 0 ? `${head}: ${set.join(", ")}.` : `${head}.`;
}
