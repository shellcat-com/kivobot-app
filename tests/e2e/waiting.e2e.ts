import { test } from "./support/fixtures";

// Journeys whose features are not on main yet. Each is written after the owning task merges,
// in its own file, and this entry is removed then.

const WAITING: Array<[string, string]> = [
  [
    "J12 the bot creates a routine with routine_create",
    "a mock scenario that calls routine_create (T12)",
  ],
];

for (const [journey, task] of WAITING) {
  test(journey, () => {
    test.fixme(true, `Waiting for ${task} to merge.`);
  });
}
