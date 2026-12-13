// Calendar: lists events that overlap a time range, earliest first. Reads only.
// Calendar's scripting does not expand repeating events, so a repeat that began before the
// range can be missing.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Calendar = Application("Calendar");
  const start = new Date(input.start);
  const end = new Date(input.end);
  let calendars;
  if (input.calendar) {
    const matches = Calendar.calendars.whose({ name: input.calendar });
    if (matches.length === 0) problem("No calendar has that name.");
    calendars = [matches[0]];
  } else {
    calendars = Calendar.calendars();
  }
  const events = [];
  for (const calendar of calendars) {
    const set = calendar.events.whose({
      _and: [{ startDate: { _lessThan: end } }, { endDate: { _greaterThan: start } }],
    });
    const ids = set.uid();
    if (ids.length === 0) continue;
    const titles = set.summary();
    const starts = set.startDate();
    const ends = set.endDate();
    const allDay = set.alldayEvent();
    const locations = set.location();
    // Calendar holds a repeat rule as text, or missing value when the event does not repeat.
    const rules = attempt(() => set.recurrence(), []);
    const name = text(calendar.name());
    for (let i = 0; i < ids.length; i++) {
      events.push({
        id: text(ids[i]),
        calendar: name,
        title: text(titles[i]),
        start: iso(starts[i]),
        end: iso(ends[i]),
        allDay: Boolean(allDay[i]),
        location: orNull(locations[i]),
        repeats: text(rules[i]) !== "",
        sortKey: starts[i] ? starts[i].getTime() : 0,
      });
    }
  }
  events.sort((a, b) => a.sortKey - b.sortKey);
  const shown = events.slice(0, input.limit).map((event) => {
    const { sortKey: _sortKey, ...rest } = event;
    return rest;
  });
  return { events: shown, more: events.length > shown.length };
}
