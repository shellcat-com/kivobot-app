import { CoreError } from "@kivobot/core";
import { allowedSkillIds, skillsOf } from "@kivobot/core/skills";
import { z } from "zod";
import { windowOf } from "./quality";
import { defineTool, type ToolGroup } from "./types";

// skill_read (M2, T43): load one of the skills the user switched on for this bot. The bot's
// instructions list them by id, name, and description. The tool reads files only: nothing in
// a skill is ever run. The check uses the bot's list as it is now, not as it was when its
// session started, so a skill the user switched off cannot be read any more.

/** Skill text per call. With the heading, the file names, and the last line it stays under 8,000. */
export const SKILL_CHUNK_CHARS = 6_500;
/** The file names under a skill are cut to this, so a skill with many files still fits. */
const FILES_MAX_CHARS = 800;

/** One piece of a skill's text: the heading, the text from `offset`, and how to read on. */
function piece(head: string, body: string, offset: number | undefined, files: string): string {
  const { part, note } = windowOf(body, offset, SKILL_CHUNK_CHARS);
  const from = Math.min(Math.max(0, offset ?? 0), body.length);
  const where =
    from > 0 || note
      ? `\nCharacters ${from.toLocaleString("en-US")} to ${(from + part.length).toLocaleString("en-US")} of ${body.length.toLocaleString("en-US")}.`
      : "";
  const names = files.length > FILES_MAX_CHARS ? `${files.slice(0, FILES_MAX_CHARS - 1)}…` : files;
  const more = note
    ? `\n\n[${note.replace(/call again with offset/, "call skill_read again with the same arguments and offset")}]`
    : "";
  return `${head}${where}\n\n${part}${names}${more}`;
}

const skillRead = defineTool({
  name: "skill_read",
  title: "Read a skill",
  description: [
    "Load one of your skills: know-how the user gave you for a kind of task. Your instructions list your skills by id.",
    "Call it before a task that fits a skill, then follow what it says. It returns the skill's SKILL.md and the names of its other files.",
    "To read one of those files, call it again with file. Only skills the user switched on for you can be read.",
    `A text over ${SKILL_CHUNK_CHARS.toLocaleString("en-US")} characters comes in pieces: call again with the offset the result gives.`,
  ].join(" "),
  input: z.strictObject({
    id: z.string().min(1).max(80).describe("The skill's id, as your instructions list it."),
    file: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe("One of the skill's other files, by the name skill_read gave. Left out: SKILL.md."),
    offset: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe("Where to start in a long text, from the last result. Default 0."),
  }),
  annotations: { readOnlyHint: true, idempotentHint: true },
  run(args, ctx) {
    const skills = skillsOf(ctx.services.runtime);
    if (!skills) return { text: "Skills are not available in this build.", isError: true };
    // The bot as it is now: the user may have changed its skills since the session started.
    const bot = ctx.services.runtime.store.bots.get(ctx.bot.id) ?? ctx.bot;
    const allowed = skills.allowedFor(bot);
    const wanted = args.id.trim().toLowerCase();
    const list =
      allowed.length > 0
        ? `Your skills: ${allowed.map((s) => `${s.id} (${s.name})`).join(", ")}.`
        : "You have no skills switched on. The user can switch them on in your details.";
    if (!allowedSkillIds(bot).includes(wanted) || !allowed.some((s) => s.id === wanted)) {
      return {
        text: `You may not read the skill "${args.id}". ${list}`,
        isError: true,
      };
    }
    try {
      const text = skills.get(wanted);
      if (!text) return { text: `There is no skill called "${args.id}". ${list}`, isError: true };
      if (args.file !== undefined) {
        const body = skills.library.readFile(wanted, args.file);
        const head = `File "${args.file}" of the skill "${text.skill.name}":`;
        return { text: piece(head, body, args.offset, ""), isError: false };
      }
      const files =
        text.skill.files.length > 0
          ? `\n\nOther files of this skill (read one with skill_read and file): ${text.skill.files.join(", ")}.`
          : "";
      const head = `Skill "${text.skill.name}" (${text.skill.id}): ${text.skill.description}`;
      return { text: piece(head, text.instructions, args.offset, files), isError: false };
    } catch (error) {
      if (error instanceof CoreError) return { text: error.message, isError: true };
      throw error;
    }
  },
});

export const skillTools: ToolGroup = {
  name: "skills",
  scopes: ["bot"],
  tools: [skillRead],
};
