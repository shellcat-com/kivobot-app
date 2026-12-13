import type {
  Avatar,
  BotTemplate,
  MissedPolicy,
  ReplyStyle,
  RoutineSchedule,
} from "@kivobot/contracts";
import cronstrue from "cronstrue";

// What a template turns into: the fields of a new bot, its starter memory, its routines, and
// the first message. Pure data in, pure data out. `createBotFromTemplate` writes it down.

export interface TemplateOverrides {
  name?: string;
  avatar?: Avatar;
  model?: string | null;
}

/** A routine to store, switched off. */
export interface RoutineToCreate {
  name: string;
  instruction: string;
  schedule: RoutineSchedule;
  /** The schedule in words, such as "At 09:00 AM, only on Monday". */
  scheduleText: string;
  enabled: false;
  missedPolicy: MissedPolicy;
}

export interface BotFromTemplate {
  bot: {
    name: string;
    avatar: Avatar;
    job: string;
    instructions: string;
    templateId: string;
    model: string | null;
    /** The template's starter skills, switched on (M2, T43). */
    skills: string[];
    /** The template's reply style (M2, T52b). */
    replyStyle: ReplyStyle;
  };
  /** The whole MEMORY.md. */
  memory: string;
  routines: RoutineToCreate[];
  /** The bot's first message. It is stored as a bot message. No model turn runs. */
  firstMessage: string;
}

/** A cron expression in words. A bad expression is a bug in a template, so it throws. */
export function describeCron(cron: string): string {
  return cronstrue.toString(cron, { use24HourTimeFormat: false, verbose: false });
}

/**
 * `timeZone` is the user's time zone from Settings: a routine's cron is read in it.
 * Routines are always off and use the `skip` policy for missed runs.
 */
export function buildBotFromTemplate(
  template: BotTemplate,
  overrides: TemplateOverrides = {},
  timeZone = "UTC",
): BotFromTemplate {
  const name = overrides.name?.trim();
  return {
    bot: {
      name: name && name.length > 0 ? name : template.name,
      avatar: overrides.avatar ?? template.avatar,
      job: template.job,
      instructions: template.instructions,
      templateId: template.id,
      model: overrides.model ?? null,
      skills: [...(template.skills ?? [])],
      replyStyle: template.replyStyle ?? "normal",
    },
    memory: template.starterMemory,
    routines: template.routines.map((r) => ({
      name: r.name,
      instruction: r.instruction,
      schedule: { kind: "cron", expr: r.cron, tz: timeZone },
      scheduleText: describeCron(r.cron),
      enabled: false,
      missedPolicy: "skip",
    })),
    firstMessage: template.firstMessage,
  };
}
