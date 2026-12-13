import { SKILL_LIMITS, SkillIdSchema } from "@kivobot/contracts";
import { CoreError } from "../errors";

// SKILL.md (M2, T43): a name, a one-line description, then instructions in Markdown.
//
// The file KivoBot writes starts with a small header:
//
//   ---
//   name: Small steps
//   description: Make a change in small steps and test each one.
//   ---
//
//   The instructions…
//
// A file without the header also works: the first "# " heading is the name, and the first
// line of text after it is the description.

export interface ParsedSkill {
  name: string;
  description: string;
  /** Everything after the name and the description. */
  instructions: string;
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** A header value without the quotes around it. */
function unquote(value: string): string {
  const v = value.trim();
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0]) return v.slice(1, -1);
  return v;
}

function bytesOf(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/** Throws when a SKILL.md is larger than 50 KB. */
export function checkSkillSize(text: string): void {
  if (bytesOf(text) > SKILL_LIMITS.fileBytes) {
    throw new CoreError(
      "invalid",
      `SKILL.md is larger than ${SKILL_LIMITS.fileBytes / 1024} KB. Make it shorter, or move details into other files of the skill.`,
    );
  }
}

/** Reads a SKILL.md. Throws a `CoreError` the user can act on when it is not one. */
export function parseSkillMarkdown(raw: string): ParsedSkill {
  checkSkillSize(raw);
  const text = raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  let name = "";
  let description = "";
  let body = text;

  const header = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  if (header) {
    for (const line of (header[1] ?? "").split("\n")) {
      const at = line.indexOf(":");
      if (at < 0) continue;
      const key = line.slice(0, at).trim().toLowerCase();
      const value = unquote(line.slice(at + 1));
      if (key === "name") name = value;
      else if (key === "description") description = value;
    }
    body = text.slice(header[0].length);
  } else {
    const lines = text.split("\n");
    const heading = lines.findIndex((l) => /^#\s+\S/.test(l));
    if (heading >= 0) {
      name = (lines[heading] ?? "").replace(/^#\s+/, "");
      const rest = lines.slice(heading + 1);
      const first = rest.findIndex((l) => l.trim() !== "");
      if (first >= 0 && !/^#/.test(rest[first] ?? "")) {
        description = rest[first] ?? "";
        body = rest.slice(first + 1).join("\n");
      } else {
        body = rest.join("\n");
      }
    }
  }

  name = oneLine(name);
  description = oneLine(description);
  if (name === "") {
    throw new CoreError(
      "invalid",
      'SKILL.md needs a name: a "name:" line in its header, or a "# " heading on top.',
    );
  }
  if (description === "") {
    throw new CoreError(
      "invalid",
      'SKILL.md needs a one-line description: a "description:" line in its header, or a line under the heading.',
    );
  }
  if (name.length > SKILL_LIMITS.name) {
    throw new CoreError("invalid", `A skill name can be at most ${SKILL_LIMITS.name} characters.`);
  }
  if (description.length > SKILL_LIMITS.description) {
    throw new CoreError(
      "invalid",
      `A skill description can be at most ${SKILL_LIMITS.description} characters.`,
    );
  }
  return { name, description, instructions: body.replace(/^\n+/, "").replace(/\s+$/, "") };
}

/** The SKILL.md KivoBot writes. */
export function formatSkillMarkdown(skill: ParsedSkill): string {
  const instructions = skill.instructions.replace(/\r\n?/g, "\n").trim();
  return `---\nname: ${oneLine(skill.name)}\ndescription: ${oneLine(skill.description)}\n---\n\n${instructions}\n`;
}

/** A skill id made from a name or a folder name: "Small steps!" becomes "small-steps". */
export function skillIdFrom(text: string): string {
  const slug = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SKILL_LIMITS.id)
    .replace(/-+$/g, "");
  return SkillIdSchema.safeParse(slug).success ? slug : "skill";
}
