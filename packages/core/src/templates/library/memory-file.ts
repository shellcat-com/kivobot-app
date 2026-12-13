/**
 * A template's starter MEMORY.md: the four headings of master plan 4.8. Rules and
 * Preferences come from the template. The work log starts empty.
 */
export function memoryFile(input: { job: string; rules: string[]; preferences: string[] }): string {
  const list = (lines: string[]) => lines.map((l) => `- ${l}`).join("\n");
  return [
    "# Job",
    "",
    input.job,
    "",
    "# Rules",
    "",
    list(input.rules),
    "",
    "# Preferences",
    "",
    list(input.preferences),
    "",
    "# Work log",
    "",
  ].join("\n");
}

/** Joins instruction lines. One line each, so the user can read and edit them. */
export function lines(...text: string[]): string {
  return text.join("\n");
}

/** The mark of an answer the user has not given yet. A starter memory holds at least one. */
export const NOT_SET = "not set yet";

/**
 * The last instruction line of every template. It holds only while the memory has an open
 * answer, so a later session does not read a new request as answers to the first message.
 * The bot writes the answers over the mark, and the line stops applying.
 */
export const OPENING_RULE = `If your memory still says '${NOT_SET}', the user's reply answers your opening questions. Save the answers there. Do not greet again.`;

/** For a template with routines: the bot may edit them, and the user alone starts them. */
export const ROUTINES_STAY_OFF = "Never turn a routine on. The user does that.";
