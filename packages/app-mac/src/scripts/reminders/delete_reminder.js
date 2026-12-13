// Reminders: deletes a reminder.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const reminder = Application("Reminders").reminders.byId(input.id);
  if (!exists(reminder))
    problem("No reminder has that id. List reminders again to get a current id.");
  const title = text(reminder.name());
  reminder.delete();
  return { deleted: true, id: input.id, title };
}
