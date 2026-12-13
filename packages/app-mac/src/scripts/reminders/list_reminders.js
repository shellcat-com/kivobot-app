// Reminders: lists reminders, open ones only unless asked. Reads only.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Reminders = Application("Reminders");
  let lists;
  if (input.list) {
    const matches = Reminders.lists.whose({ name: input.list });
    if (matches.length === 0) problem("No list in Reminders has that name.");
    lists = [matches[0]];
  } else {
    lists = Reminders.lists();
  }
  const reminders = [];
  let total = 0;
  for (const list of lists) {
    const set = input.includeCompleted
      ? list.reminders
      : list.reminders.whose({ completed: false });
    const ids = set.id();
    if (ids.length === 0) continue;
    total += ids.length;
    if (reminders.length >= input.limit) continue;
    const names = set.name();
    const due = set.dueDate();
    const allDayDue = set.alldayDueDate();
    const done = set.completed();
    const notes = set.body();
    const listName = text(list.name());
    for (let i = 0; i < ids.length && reminders.length < input.limit; i++) {
      reminders.push({
        id: text(ids[i]),
        title: text(names[i]),
        list: listName,
        due: iso(due[i] || allDayDue[i]),
        allDay: !due[i] && Boolean(allDayDue[i]),
        completed: Boolean(done[i]),
        notes: orNull(capped(notes[i], 2000).text),
      });
    }
  }
  return { reminders, more: total > reminders.length };
}
