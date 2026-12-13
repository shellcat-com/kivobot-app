// Reminders: adds a reminder to a list, or to the default list.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Reminders = Application("Reminders");
  let list;
  if (input.list) {
    const matches = Reminders.lists.whose({ name: input.list });
    if (matches.length === 0) problem("No list in Reminders has that name.");
    list = matches[0];
  } else {
    list = Reminders.defaultList();
  }
  const properties = { name: input.title };
  if (input.notes) properties.body = input.notes;
  if (input.due) {
    if (input.allDay) properties.alldayDueDate = new Date(input.due);
    else properties.dueDate = new Date(input.due);
  }
  const reminder = Reminders.Reminder(properties);
  list.reminders.push(reminder);
  return {
    id: text(reminder.id()),
    title: text(reminder.name()),
    list: text(list.name()),
    due: iso(attempt(() => reminder.dueDate() || reminder.alldayDueDate(), null)),
  };
}
