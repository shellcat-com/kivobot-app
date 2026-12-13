// Calendar: changes the fields given for one event. Through AppleScript a repeating event
// can only change as a whole (span "all"): Calendar's scripting does not reach one repeat.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Calendar = Application("Calendar");
  const calendars = Calendar.calendars.whose({ name: input.calendar });
  if (calendars.length === 0) problem("No calendar has that name.");
  const matches = calendars[0].events.whose({ uid: input.id });
  if (matches.length === 0) problem("That calendar has no event with that id. List events again.");
  const event = matches[0];
  const repeats = wholeSeriesOnly(event, input, "change");
  // A new start and end are for the event the bot named, and a new start alone keeps the
  // length. For a whole series, its first event moves by the same amount.
  const baseStart = event.startDate();
  const baseEnd = event.endDate();
  const length = baseEnd.getTime() - baseStart.getTime();
  const namedStart = repeats ? new Date(input.occurrence).getTime() : baseStart.getTime();
  const namedEnd = namedStart + length;
  const newStart = input.start ? new Date(input.start).getTime() : namedStart;
  const newEnd = input.end ? new Date(input.end).getTime() : newStart + length;
  if (newEnd <= newStart) problem("The event must end after it starts.");
  const start = new Date(baseStart.getTime() + (newStart - namedStart));
  const end = new Date(baseEnd.getTime() + (newEnd - namedEnd));
  // Move the end first when the event moves later, so start never passes end on the way.
  if (end.getTime() > baseEnd.getTime()) {
    event.endDate = end;
    event.startDate = start;
  } else {
    event.startDate = start;
    event.endDate = end;
  }
  if (input.title !== undefined) event.summary = input.title;
  if (input.location !== undefined) event.location = input.location;
  if (input.notes !== undefined) event.description = input.notes;
  if (input.allDay !== undefined) event.alldayEvent = input.allDay;
  return {
    id: text(event.uid()),
    calendar: text(calendars[0].name()),
    title: text(event.summary()),
    start: iso(event.startDate()),
    end: iso(event.endDate()),
    allDay: Boolean(event.alldayEvent()),
    span: repeats ? "all" : "this",
  };
}
