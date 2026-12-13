import { existsSync, rmSync } from "node:fs";
import type { Bot, Item, RpcParams } from "@kivobot/contracts";
import type { BotService } from "../bots";
import { notFound } from "../errors";
import type { EventHub } from "../events";
import { newId } from "../ids";
import type { MemoryService } from "../memory";
import type { Clock, CoreStore, RoutineRecord } from "../ports";
import { botHomePath } from "../prompt";
import { makeItem, type Orchestrator, previewOf } from "../runs";
import { toRoutine } from "../scheduler";
import { buildBotFromTemplate } from "./build";
import { getTemplate } from "./catalog";

export interface TemplateCreateDeps {
  store: CoreStore;
  hub: EventHub;
  clock: Clock;
  bots: BotService;
  orchestrator: Orchestrator;
  /** The memory service: it writes the starter MEMORY.md. */
  memory: MemoryService;
  dataDir: string;
  /** The user's time zone, for the routines' cron. */
  timeZone: string;
  /**
   * Whether a skill is in the library (M2, T43). A template's skill the user deleted is left
   * off. Left out, every skill the template names is switched on.
   */
  hasSkill?: (id: string) => boolean;
}

type Params = RpcParams<"bots.createFromTemplate">;

/**
 * `bots.createFromTemplate`. One transaction makes the bot, saves its starter memory, adds
 * its routines (switched off), and stores its first message as a bot message. Nothing is
 * sent to an engine, so no run starts. A failure leaves no bot, no routine, and no message.
 */
export function createBotFromTemplate(deps: TemplateCreateDeps, params: Params): Bot {
  const { store, hub, clock, bots, orchestrator, memory } = deps;
  const template = getTemplate(params.templateId);
  if (!template) throw notFound("That template");
  const built = buildBotFromTemplate(
    template,
    {
      ...(params.name === undefined ? {} : { name: params.name }),
      ...(params.avatar === undefined ? {} : { avatar: params.avatar }),
      ...(params.model === undefined ? {} : { model: params.model }),
    },
    deps.timeZone,
  );

  let createdId: string | null = null;
  // The workspace folder, when this call is the one that makes it.
  let madeWorkspace: string | null = null;
  try {
    return hub.commit((emit) => {
      const base = bots.create({
        name: built.bot.name,
        avatar: built.bot.avatar,
        connectionId: params.connectionId,
        ...(built.bot.model === null ? {} : { model: built.bot.model }),
      });
      createdId = base.id;
      const now = clock.now();
      const at = new Date(now).toISOString();

      // The home folder and MEMORY.md. The write is the user's own template, not an edit, so
      // the bot is not told "memory changed" on its first turn.
      if (!existsSync(base.workspacePath)) madeWorkspace = base.workspacePath;
      memory.ensureBotFiles(base);
      memory.set("bot", base.id, built.memory, { kind: "user" });
      memory.takeChanges(base.id);

      for (const r of built.routines) {
        const routine: RoutineRecord = {
          id: newId(now),
          botId: base.id,
          name: r.name,
          instruction: r.instruction,
          schedule: r.schedule,
          scheduleText: r.scheduleText,
          enabled: r.enabled,
          missedPolicy: r.missedPolicy,
          nextRunAt: null,
          lastRunAt: null,
          lastRunStatus: null,
          createdAt: at,
          updatedAt: at,
        };
        store.routines.insert(routine);
        emit({ type: "routine.updated", routine: toRoutine(routine) });
      }

      const message: Item = makeItem(
        "bot_message",
        { botId: base.id, runId: null, sessionId: null },
        { text: built.firstMessage, streaming: false },
        orchestrator.itemTime(base.id),
      );
      store.items.insert(message);
      emit({ type: "item.added", item: message });

      const bot: Bot = {
        ...base,
        job: built.bot.job,
        instructions: built.bot.instructions,
        templateId: built.bot.templateId,
        ...skillsFor(built.bot.skills, deps.hasSkill),
        // Normal is left out, like a bot made by hand (M2, T52b).
        ...(built.bot.replyStyle === "normal" ? {} : { replyStyle: built.bot.replyStyle }),
        status: { ...base.status, preview: previewOf(built.firstMessage), unread: 1 },
        lastActivityAt: message.createdAt,
        updatedAt: at,
      };
      store.bots.update(bot);
      emit({ type: "bot.updated", bot });
      store.auditLog.append({
        at,
        action: "bot.created_from_template",
        botId: bot.id,
        detail: { templateId: template.id },
      });
      return bot;
    });
  } catch (error) {
    // The database change rolled back. Remove the files the memory service wrote. A workspace
    // folder that was there before stays: it may hold an earlier bot's files.
    if (createdId !== null) {
      rmSync(botHomePath(deps.dataDir, createdId), { recursive: true, force: true });
    }
    if (madeWorkspace !== null) rmSync(madeWorkspace, { recursive: true, force: true });
    throw error;
  }
}

/** The `skills` field of a new bot: left out when none is on, like a bot made by hand. */
function skillsFor(ids: string[], has?: (id: string) => boolean): { skills?: string[] } {
  const kept = has ? ids.filter(has) : ids;
  return kept.length > 0 ? { skills: kept } : {};
}
