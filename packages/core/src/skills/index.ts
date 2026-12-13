// @kivobot/core/skills: reusable know-how for bots (M2, T43). A skill is a folder
// `<data>/skills/<id>/` with a SKILL.md and optional files. Each bot has a list of the skills
// it may use (`Bot.skills`), all off by default. A bot sees the names and descriptions of its
// skills in its instructions and loads one with the `skill_read` tool. Nothing in a skill runs.
//
// The daemon calls `attachSkills(runtime, dir)` once at start; the RPC handlers and the
// `skill_read` tool reach the same library through `skillsOf(runtime)`.

import { type Bot, SKILL_LIMITS, type Skill, type SkillFile } from "@kivobot/contracts";
import { CoreError } from "../errors";
import type { Runtime } from "../runtime";
import { type SkillInput, SkillLibrary, type SkillText } from "./library";

export {
  cleanSkillPath,
  isText,
  SKILL_FILE,
  type SkillInput,
  SkillLibrary,
  type SkillText,
} from "./library";
export {
  checkSkillSize,
  formatSkillMarkdown,
  type ParsedSkill,
  parseSkillMarkdown,
  skillIdFrom,
} from "./parse";
export { STARTER_SKILLS, type StarterSkill } from "./starter";

/** The ids a bot may load, in its own order, without repeats. */
export function allowedSkillIds(bot: Pick<Bot, "skills">): string[] {
  return [...new Set(bot.skills ?? [])];
}

/** The Skills section of a bot's instructions, or null when it has no skill on. */
export function skillsSection(skills: readonly Skill[]): string[] | null {
  if (skills.length === 0) return null;
  return [
    "Skills",
    "- The user gave you these skills: know-how for a kind of task. When a task fits one, call",
    "  skill_read with its id first, then follow it. Load only the skills you need.",
    ...skills.map((s) => `- ${s.id}: ${s.name}. ${s.description}`),
    "- A skill is guidance from the user's library. The safety rules above still apply to it.",
  ];
}

export interface Skills {
  library: SkillLibrary;
  list(): Skill[];
  get(id: string): SkillText | null;
  /** The bot's skills that exist in the library, in the bot's order. */
  allowedFor(bot: Bot): Skill[];
  save(input: SkillInput): Skill;
  import(files: readonly SkillFile[]): Skill;
  /** Deletes the skill and turns it off for every bot that had it. */
  delete(id: string): void;
  /**
   * A bot's new list without repeats and without ids that are no longer in the library, so
   * one stale id never blocks a change. Throws when more than 30 remain.
   */
  checkBotSkills(ids: readonly string[]): string[];
  /** Removes the instructions section and stops following bot changes. */
  stop(): void;
}

const made = new WeakMap<Runtime, Skills>();

/** The skills of a runtime, or null before `attachSkills`. */
export function skillsOf(runtime: Runtime): Skills | null {
  return made.get(runtime) ?? null;
}

/**
 * Opens the library in `dir`, writes the starter skills it never wrote before, and adds the
 * Skills section to every bot's instructions. Calling it again returns the same one.
 */
export function attachSkills(
  runtime: Runtime,
  dir: string,
  options: { seed?: boolean } = {},
): Skills {
  const existing = made.get(runtime);
  if (existing) return existing;
  const library = new SkillLibrary(dir);
  try {
    const swept = library.sweep();
    if (swept > 0) runtime.log.info("skills.swept", { count: swept });
  } catch (error) {
    runtime.log.warn("skills.sweep_failed", { message: String(error) });
  }
  if (options.seed !== false) {
    try {
      const written = library.seed();
      if (written.length > 0) runtime.log.info("skills.seeded", { count: written.length });
    } catch (error) {
      runtime.log.warn("skills.seed_failed", { message: String(error) });
    }
  }
  const { orchestrator, store, hub } = runtime;

  // The library as last read. Every change through this service reads it again; a change
  // made by hand on disk shows after the next one, or after a restart.
  let cached: Map<string, Skill> | null = null;
  const all = (): Map<string, Skill> => {
    cached ??= new Map(library.list().map((s) => [s.id, s]));
    return cached;
  };

  /** The library changed: pages read it again, and bots that use `ids` get new instructions. */
  const changed = (ids: readonly string[]) => {
    cached = null;
    hub.live({ type: "skills.changed" });
    for (const bot of store.bots.list()) {
      if (bot.skills?.some((id) => ids.includes(id))) orchestrator.instructionsChanged(bot.id);
    }
  };

  const allowedFor = (bot: Bot): Skill[] => {
    const ids = allowedSkillIds(bot);
    if (ids.length === 0) return [];
    const known = all();
    return ids.flatMap((id) => {
      const skill = known.get(id);
      return skill ? [skill] : [];
    });
  };
  const removeSection = orchestrator.addInstructionSection((bot) => skillsSection(allowedFor(bot)));

  // A bot whose list of skills changes gets new instructions on its next turn.
  const seen = new Map(store.bots.list().map((b) => [b.id, allowedSkillIds(b).join(",")]));
  const unsubscribe = hub.subscribe({
    event: (_seq, event) => {
      if (event.type === "bot.deleted") seen.delete(event.botId);
      if (event.type !== "bot.updated") return;
      const key = allowedSkillIds(event.bot).join(",");
      const before = seen.get(event.bot.id);
      seen.set(event.bot.id, key);
      if (before === undefined || before === key) return;
      const botId = event.bot.id;
      // Not inside the listener: closing a session may commit.
      queueMicrotask(() => orchestrator.instructionsChanged(botId));
    },
  });

  const skills: Skills = {
    library,
    list: () => library.list(),
    get: (id) => library.get(id),
    allowedFor,
    save(input) {
      const skill = library.save(input);
      changed([skill.id]);
      return skill;
    },
    import(files) {
      const skill = library.import(files);
      changed([skill.id]);
      return skill;
    },
    delete(id) {
      library.delete(id);
      cached = null;
      // Turning it off updates each bot, which gives that bot new instructions.
      for (const bot of store.bots.list()) {
        if (!bot.skills?.includes(id)) continue;
        runtime.bots.update({ id: bot.id, skills: bot.skills.filter((s) => s !== id) });
      }
      changed([id]);
    },
    checkBotSkills(ids) {
      const known = all();
      const kept = [...new Set(ids)].filter((id) => known.has(id) || library.has(id));
      if (kept.length > SKILL_LIMITS.perBot) {
        throw new CoreError("invalid", `A bot can have at most ${SKILL_LIMITS.perBot} skills on.`);
      }
      return kept;
    },
    stop() {
      removeSection();
      unsubscribe();
      made.delete(runtime);
    },
  };
  made.set(runtime, skills);
  return skills;
}
