// Calendar: deletes one event. Through AppleScript a repeating event can only be deleted as a
// whole (span "all"): Calendar's scripting does not reach one repeat.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Calendar = Application("Calendar");
  const calendars = Calendar.calendars.whose({ name: input.calendar });
  if (calendars.length === 0) problem("No calendar has that name.");
  const matches = calendars[0].events.whose({ uid: input.id });
  if (matches.length === 0) problem("That calendar has no event with that id. List events again.");
  const event = matches[0];
  const repeats = wholeSeriesOnly(event, input, "delete");
  const title = text(event.summary());
  const occurrence = repeats ? iso(new Date(input.occurrence)) : iso(event.startDate());
  event.delete();
  return { deleted: true, id: input.id, title, span: repeats ? "all" : "this", occurrence };
}
