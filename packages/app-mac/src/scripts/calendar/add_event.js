// Calendar: adds an event to a calendar, or to the first calendar that can be changed.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Calendar = Application("Calendar");
  let calendar = null;
  if (input.calendar) {
    const matches = Calendar.calendars.whose({ name: input.calendar });
    if (matches.length === 0) problem("No calendar has that name.");
    calendar = matches[0];
    if (!attempt(() => calendar.writable(), true)) problem("That calendar cannot be changed.");
  } else {
    for (const candidate of Calendar.calendars()) {
      if (attempt(() => candidate.writable(), false)) {
        calendar = candidate;
        break;
      }
    }
    if (!calendar) problem("Calendar has no calendar that can be changed.");
  }
  const properties = {
    summary: input.title,
    startDate: new Date(input.start),
    endDate: new Date(input.end),
    alldayEvent: Boolean(input.allDay),
  };
  if (input.location) properties.location = input.location;
  if (input.notes) properties.description = input.notes;
  const event = Calendar.Event(properties);
  calendar.events.push(event);
  return {
    id: text(event.uid()),
    calendar: text(calendar.name()),
    title: text(event.summary()),
    start: iso(event.startDate()),
    end: iso(event.endDate()),
    allDay: Boolean(event.alldayEvent()),
  };
}
