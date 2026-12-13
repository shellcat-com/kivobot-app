// Reminders: marks a reminder as done.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const reminder = Application("Reminders").reminders.byId(input.id);
  if (!exists(reminder))
    problem("No reminder has that id. List reminders again to get a current id.");
  reminder.completed = true;
  return { id: input.id, title: text(reminder.name()), completed: true };
}
