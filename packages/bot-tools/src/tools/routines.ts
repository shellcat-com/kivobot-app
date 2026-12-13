import { LIMITS, type Routine, type RoutineSchedule } from "@kivobot/contracts";
import { CoreError } from "@kivobot/core";
import { routinesOf, scheduleText } from "@kivobot/core/scheduler";
import { type FollowUp, laterNote, type ToolText } from "@kivobot/core/team";
import { z } from "zod";
import { LIST_DEFAULT, LIST_MAX, linesOf, pageOf } from "./quality";
import { defineTool, type ToolContext, type ToolGroup } from "./types";

// A bot's own routines (master plan 4.7 and 4.10). Creating a routine, deleting one, switching
// one on, and changing its instruction or schedule always show a card: no permission rule may
// answer it.
// Each waits by the waiting rule (4.7): an answer within 4 minutes comes back in the call; a
// later one still makes the change, and the bot is told in a `reply` run.

const NO_RUN =
  "No run of yours is active on this session, so this cannot be done now. Try again in your next turn.";

const refuse = (text: string): ToolText => ({ text, isError: true });

const cronField = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .describe(
    'A cron expression with five fields: minute, hour, day of month, month, day of week. For example "0 9 * * 1-5" is 09:00 on weekdays. It may not fire more often than every 5 minutes.',
  );
const zoneField = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .describe(
    "An IANA time zone such as America/Chicago. Leave it out to use the user's own time zone.",
  );
const nameField = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.routineName)
  .describe("A short readable label, such as Morning brief. Each of your routines has its own.");
const instructionField = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.routineInstruction)
  .describe(
    "What to do each time it runs. Write it so it makes sense with no chat before it: nobody may be watching.",
  );
const routineRef = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .describe("The routine's name or id, as routine_list shows it.");

/** One routine as the bot reads it. */
function view(routine: Routine) {
  return {
    id: routine.id,
    name: routine.name,
    when: routine.scheduleText,
    cron: routine.schedule.kind === "cron" ? routine.schedule.expr : null,
    timeZone: routine.schedule.tz,
    enabled: routine.enabled,
    nextRun: routine.nextRunAt,
    lastRun: routine.lastRunAt,
    lastRunResult: routine.lastRunStatus,
    instruction: routine.instruction,
  };
}

/** The most characters of an instruction routine_list shows (T52b), so 20 fit in a result. */
const LIST_INSTRUCTION_CHARS = 120;

/** A routine in routine_list: its instruction cut to a preview. */
function listView(routine: Routine) {
  const full = routine.instruction;
  return {
    ...view(routine),
    instruction:
      full.length > LIST_INSTRUCTION_CHARS
        ? `${full.slice(0, LIST_INSTRUCTION_CHARS - 1)}… (${full.length} characters in all)`
        : full,
  };
}

/** The lines a card shows: the name, the schedule in words, and the instruction. */
function cardDetail(routine: {
  name: string;
  schedule: RoutineSchedule;
  instruction: string;
}): string {
  const lines = [
    `Name: ${routine.name}`,
    `Schedule: ${scheduleText(routine.schedule)} (${routine.schedule.tz})`,
  ];
  if (routine.schedule.kind === "cron") lines.push(`Cron: ${routine.schedule.expr}`);
  lines.push(`Instruction: ${routine.instruction}`);
  return lines.join("\n");
}

function sameSchedule(a: RoutineSchedule, b: RoutineSchedule): boolean {
  if (a.tz !== b.tz) return false;
  if (a.kind === "cron") return b.kind === "cron" && a.expr === b.expr;
  return b.kind === "once" && a.at === b.at;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function holdOptions(ctx: ToolContext) {
  return {
    signal: ctx.signal,
    ...(ctx.holdMs === undefined ? {} : { holdMs: ctx.holdMs }),
  };
}

const routineList = defineTool({
  name: "routine_list",
  title: "List my routines",
  description:
    "List your own routines, 20 at a time: each one's id, name, schedule in words, cron expression, time zone, whether it is on, its next run, and its last result. Call it before routine_update, routine_delete, or routine_run_now, and when the user asks what you do on a schedule; not to run one.",
  input: z.strictObject({
    offset: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe("Skip this many entries, to get the next page. Default 0."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(LIST_MAX)
      .optional()
      .describe(`How many to return, up to ${LIST_MAX}. Default ${LIST_DEFAULT}.`),
  }),
  annotations: { readOnlyHint: true, idempotentHint: true },
  run(args, ctx) {
    const routines = routinesOf(ctx.services.runtime).service.list(ctx.bot.id);
    if (routines.length === 0) return { text: "You have no routines.", isError: false };
    const { page, note } = pageOf(routines, args, "routines");
    return { text: `${linesOf(page.map(listView))}\n${note}`, isError: false };
  },
});

const routineCreate = defineTool({
  name: "routine_create",
  title: "Create a routine",
  description: [
    "Set up work that you do on a schedule, such as a morning brief or a weekly check.",
    "The user sees a card, and nothing is saved unless they allow it.",
    "The call returns once they decide, or after 4 minutes a note that the answer will come later; then finish your turn and do not ask again. If they allow it later, you are told.",
    "Routines run only while KivoBot is open and the Mac is awake, at most every 5 minutes. Use it when the user asks for something on a schedule; do not use it to do work now.",
  ].join(" "),
  input: z.strictObject({
    name: nameField,
    cron: cronField,
    instruction: instructionField,
    timeZone: zoneField.optional(),
  }),
  async run(args, ctx) {
    const { runtime, bus } = ctx.services;
    const { service } = routinesOf(runtime);
    const run = ctx.run;
    if (!run) return refuse(NO_RUN);
    const input = {
      name: args.name,
      instruction: args.instruction,
      schedule: {
        kind: "cron",
        expr: args.cron,
        tz: args.timeZone ?? service.defaultTimeZone(),
      } satisfies RoutineSchedule,
    };
    // Nothing reaches the user until the routine would pass every check.
    let checked: typeof input;
    try {
      checked = { ...input, ...service.check(ctx.bot.id, input) } as typeof input;
    } catch (error) {
      return refuse(messageOf(error));
    }

    let card: ReturnType<typeof runtime.orchestrator.openToolApproval>;
    try {
      card = runtime.orchestrator.openToolApproval(run.id, {
        toolKind: "other",
        title: `Create the routine "${checked.name}"`,
        detail: cardDetail(checked),
        warning: "It runs by itself on this schedule, while KivoBot is open and your Mac is awake.",
        canAlwaysAllow: false,
        // Always a card (master plan 4.6): no permission rule may answer it.
        skipRules: true,
        origin: "save",
      });
    } catch (error) {
      return refuse(messageOf(error));
    }

    const waited = await bus.waiter.waitOrLater(
      {
        botId: ctx.bot.id,
        runId: run.id,
        ref: card.approval?.id ?? null,
        ...holdOptions(ctx),
      },
      card.outcome,
      (outcome, late): FollowUp | null => {
        if (outcome.status === "allowed") {
          try {
            const routine = service.create(ctx.bot.id, checked);
            const text = `Created the routine "${routine.name}": ${routine.scheduleText} (${routine.schedule.tz}). Its first run is ${routine.nextRunAt ?? "not set"}.`;
            return late
              ? {
                  text: `The user allowed your routine_create card after your turn ended. ${text}`,
                  contextLine: "The user allowed your routine_create card after your turn ended.",
                }
              : { text };
          } catch (error) {
            return {
              text: `The user allowed it, but the routine could not be created: ${messageOf(error)}`,
              isError: true,
            };
          }
        }
        if (outcome.status === "denied") {
          return {
            text: `The user said no to the routine "${checked.name}". Nothing was created.${outcome.message ? ` They wrote: ${outcome.message}` : ""}`,
            ...(late ? { contextLine: "The user answered your routine_create card." } : {}),
          };
        }
        return late
          ? null
          : { text: "The card was closed without an answer. Nothing was created.", isError: true };
      },
    );
    return finish(
      waited,
      `The user's answer`,
      `If they allow it, the routine "${checked.name}" is created then.`,
    );
  },
});

const routineUpdate = defineTool({
  name: "routine_update",
  title: "Change a routine",
  description: [
    "Change one of your routines: its name, instruction, schedule, time zone, or whether it is on. Give only the fields to change.",
    "To change the schedule, pass cron, or timeZone, or both; the other one stays as it was.",
    "A new name, or switching it off, is saved at once.",
    "Switching it on, or a new instruction or schedule, shows the user a card first. The call returns once they decide, or after 4 minutes a note; then finish your turn and do not ask again.",
    "To stop a routine for a while, set enabled to false; do not use it to remove one, use routine_delete.",
  ].join(" "),
  input: z.strictObject({
    routine: routineRef,
    name: nameField.optional(),
    instruction: instructionField.optional(),
    cron: cronField.optional(),
    timeZone: zoneField.optional(),
    enabled: z.boolean().optional().describe("false switches the routine off, true on."),
  }),
  async run(args, ctx) {
    const { runtime, bus } = ctx.services;
    const { service } = routinesOf(runtime);
    const routine = service.find(ctx.bot.id, args.routine);
    if (!routine) return refuse(missing(args.routine));
    const patch: Parameters<typeof service.update>[1] = {};
    if (args.name !== undefined) patch.name = args.name;
    if (args.instruction !== undefined) patch.instruction = args.instruction;
    if (args.enabled !== undefined) patch.enabled = args.enabled;
    if (args.cron !== undefined || args.timeZone !== undefined) {
      const kept = routine.schedule;
      patch.schedule = {
        kind: "cron",
        expr: args.cron ?? (kept.kind === "cron" ? kept.expr : ""),
        tz: args.timeZone ?? kept.tz,
      };
      if (patch.schedule.expr === "") {
        return refuse(
          "That routine runs once at a set time. Pass cron to give it a repeating schedule.",
        );
      }
    }
    if (Object.keys(patch).length === 0) {
      return refuse(
        "Nothing to change. Pass at least one of name, instruction, cron, timeZone, or enabled.",
      );
    }
    const save = (): string => {
      const next = service.update(routine.id, patch);
      return `Updated the routine "${next.name}": ${next.scheduleText} (${next.schedule.tz}).${next.enabled ? ` Its next run is ${next.nextRunAt}.` : " It is switched off."}`;
    };

    // Nothing reaches the user until the change would pass every check.
    let after: Routine;
    try {
      after = service.checkUpdate(routine.id, patch);
    } catch (error) {
      return refuse(messageOf(error));
    }
    // What the routine does, when, and whether it starts to run by itself are the user's to
    // allow (master plan 17). Its name and switching it off are not.
    const newInstruction = after.instruction !== routine.instruction;
    const newSchedule = !sameSchedule(after.schedule, routine.schedule);
    const switchedOn = after.enabled && !routine.enabled;
    if (!newInstruction && !newSchedule && !switchedOn) {
      try {
        return { text: save(), isError: false };
      } catch (error) {
        return refuse(messageOf(error));
      }
    }

    const run = ctx.run;
    if (!run) return refuse(NO_RUN);
    const before: string[] = [];
    if (newSchedule) {
      before.push(`Schedule before: ${routine.scheduleText} (${routine.schedule.tz})`);
    }
    if (newInstruction) before.push(`Instruction before: ${routine.instruction}`);
    if (switchedOn) before.push("Before: switched off");
    const onOnly = switchedOn && !newInstruction && !newSchedule;
    let card: ReturnType<typeof runtime.orchestrator.openToolApproval>;
    try {
      card = runtime.orchestrator.openToolApproval(run.id, {
        toolKind: "other",
        title: `${onOnly ? "Turn on" : "Change"} the routine "${routine.name}"`,
        detail: [cardDetail(after), ...before].join("\n"),
        warning: switchedOn
          ? "Once it is on, it runs by itself on this schedule, while KivoBot is open and your Mac is awake."
          : "It runs by itself on this schedule, while KivoBot is open and your Mac is awake.",
        canAlwaysAllow: false,
        // Always a card, as for a new routine: no permission rule may answer it.
        skipRules: true,
      });
    } catch (error) {
      return refuse(messageOf(error));
    }

    const waited = await bus.waiter.waitOrLater(
      {
        botId: ctx.bot.id,
        runId: run.id,
        ref: card.approval?.id ?? null,
        ...holdOptions(ctx),
      },
      card.outcome,
      (outcome, late): FollowUp | null => {
        if (outcome.status === "allowed") {
          try {
            const text = save();
            return late
              ? {
                  text: `The user allowed your routine_update card after your turn ended. ${text}`,
                  contextLine: "The user allowed your routine_update card after your turn ended.",
                }
              : { text };
          } catch (error) {
            return {
              text: `The user allowed it, but the routine could not be changed: ${messageOf(error)}`,
              isError: true,
            };
          }
        }
        if (outcome.status === "denied") {
          return {
            text: `The user said no to changing the routine "${routine.name}". It stays as it was.${outcome.message ? ` They wrote: ${outcome.message}` : ""}`,
            ...(late ? { contextLine: "The user answered your routine_update card." } : {}),
          };
        }
        return late
          ? null
          : { text: "The card was closed without an answer. Nothing was changed.", isError: true };
      },
    );
    return finish(
      waited,
      `The user's answer`,
      `If they allow it, the routine "${routine.name}" is changed then.`,
    );
  },
});

const routineDelete = defineTool({
  name: "routine_delete",
  title: "Delete a routine",
  description: [
    "Delete one of your routines for good, with its history.",
    "The user sees a card and nothing is deleted unless they allow it. The call returns once they decide, or after 4 minutes a note that the answer will come later; then finish your turn and do not ask again. If they allow it later, the routine is still deleted and you are told.",
    "To stop a routine only for a while, use routine_update with enabled false instead.",
  ].join(" "),
  input: z.strictObject({ routine: routineRef }),
  annotations: { destructiveHint: true },
  async run(args, ctx) {
    const { runtime, bus } = ctx.services;
    const { service } = routinesOf(runtime);
    const run = ctx.run;
    if (!run) return refuse(NO_RUN);
    const routine = service.find(ctx.bot.id, args.routine);
    if (!routine) return refuse(missing(args.routine));

    let card: ReturnType<typeof runtime.orchestrator.openToolApproval>;
    try {
      card = runtime.orchestrator.openToolApproval(run.id, {
        toolKind: "other",
        title: `Delete the routine "${routine.name}"`,
        detail: cardDetail(routine),
        warning: "The routine and its history are deleted.",
        canAlwaysAllow: false,
        skipRules: true,
      });
    } catch (error) {
      return refuse(messageOf(error));
    }

    const waited = await bus.waiter.waitOrLater(
      {
        botId: ctx.bot.id,
        runId: run.id,
        ref: card.approval?.id ?? null,
        ...holdOptions(ctx),
      },
      card.outcome,
      (outcome, late): FollowUp | null => {
        if (outcome.status === "allowed") {
          try {
            service.delete(routine.id);
          } catch (error) {
            // Gone already, such as when the user deleted it in the Routines tab.
            if (!(error instanceof CoreError && error.code === "not_found")) {
              return {
                text: `The user allowed it, but the routine could not be deleted: ${messageOf(error)}`,
                isError: true,
              };
            }
          }
          const text = `Deleted the routine "${routine.name}".`;
          return late
            ? {
                text: `The user allowed your routine_delete card after your turn ended. ${text}`,
                contextLine: "The user allowed your routine_delete card after your turn ended.",
              }
            : { text };
        }
        if (outcome.status === "denied") {
          return {
            text: `The user said no to deleting the routine "${routine.name}". It is kept.${outcome.message ? ` They wrote: ${outcome.message}` : ""}`,
            ...(late ? { contextLine: "The user answered your routine_delete card." } : {}),
          };
        }
        return late
          ? null
          : { text: "The card was closed without an answer. Nothing was deleted.", isError: true };
      },
    );
    return finish(
      waited,
      `The user's answer`,
      `If they allow it, the routine "${routine.name}" is deleted then.`,
    );
  },
});

const routineRunNow = defineTool({
  name: "routine_run_now",
  title: "Run a routine now",
  description:
    "Start one of your routines once, right now, outside its schedule. The run is queued and starts after your current turn, and its next scheduled time does not change. Use it when the user asks you to run a routine now. A routine run cannot start another routine; do not call it from one.",
  input: z.strictObject({ routine: routineRef }),
  run(args, ctx) {
    const { service } = routinesOf(ctx.services.runtime);
    const routine = service.find(ctx.bot.id, args.routine);
    if (!routine) return refuse(missing(args.routine));
    if (ctx.run?.trigger === "routine") {
      return refuse(
        "A routine run cannot start another routine run. Say in your final message that the user can run it from the Routines tab.",
      );
    }
    try {
      service.runNow(routine.id, "Started by the bot with routine_run_now.");
      return {
        text: `Queued a run of "${routine.name}". It starts after your current turn.`,
        isError: false,
      };
    } catch (error) {
      return refuse(messageOf(error));
    }
  },
});

function missing(ref: string): string {
  return `You have no routine called "${ref}". Call routine_list to see yours.`;
}

/** What the call returns once the wait is over. */
function finish(
  waited: { late: false; outcome: FollowUp | null } | { late: true },
  what: string,
  afterwards: string,
): ToolText {
  if (!waited.late) {
    const outcome = waited.outcome ?? { text: "Nothing was changed.", isError: true };
    return { text: outcome.text, isError: outcome.isError ?? false };
  }
  return { text: `${laterNote(what)} ${afterwards}`, isError: false };
}

export const routineTools: ToolGroup = {
  name: "routines",
  scopes: ["bot"],
  tools: [routineList, routineCreate, routineUpdate, routineDelete, routineRunNow],
};
