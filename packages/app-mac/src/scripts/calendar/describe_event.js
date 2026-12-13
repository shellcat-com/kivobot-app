// Calendar: the title of one event and whether it repeats, for an approval card. Reads only.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Calendar = Application("Calendar");
  const calendars = Calendar.calendars.whose({ name: input.calendar });
  if (calendars.length === 0) problem("No calendar has that name.");
  const matches = calendars[0].events.whose({ uid: input.id });
  if (matches.length === 0) problem("That calendar has no event with that id.");
  const event = matches[0];
  return {
    title: text(event.summary()),
    repeats: text(attempt(() => event.recurrence(), "")) !== "",
  };
}
