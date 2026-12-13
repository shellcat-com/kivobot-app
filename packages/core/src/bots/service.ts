import type { AppEvent, Bot, NewBot, RpcParams, Settings } from "@kivobot/contracts";
import { CoreError, notFound } from "../errors";
import type { EventHub } from "../events";
import { ONCE_REF } from "../helpers/limits";
import { newId } from "../ids";
import { assertModeAllowed, type Flags, NO_FLAGS } from "../permissions";
import type { Clock, CoreStore, Logger } from "../ports";
import {
  type ContextProvider,
  connectionProblem,
  makeItem,
  makeNote,
  type Orchestrator,
  previewOf,
} from "../runs";
import { uniqueSlug } from "./slug";
import {
  clipSummary,
  recentMessages,
  SUMMARY_INSTRUCTIONS,
  SUMMARY_REF,
  SUMMARY_TIMEOUT_MS,
  summaryContextLine,
  summaryKey,
  summaryRequest,
} from "./summary";

export interface BotServiceDeps {
  store: CoreStore;
  clock: Clock;
  hub: EventHub;
  orchestrator: Orchestrator;
  log: Logger;
  settings: () => Settings;
  /** The folder that holds default bot workspaces: `~/KivoBot` (master plan 6.7). */
  workspaceRoot: string;
  /** Feature flags. Full auto needs `fullAutoAllowed` (master plan 7.3 and 14). */
  flags?: Flags;
}

type UpdateParams = RpcParams<"bots.update">;

/** How a switch from the model picker goes (T33). */
export interface SwitchOptions {
  model?: string | null | undefined;
  effort?: string | null | undefined;
  /** The current engine writes a summary of the recent chat for the new session. */
  carrySummary?: boolean | undefined;
}

/** A summary waiting for the first turn of the new session, as stored in `meta`. */
interface WaitingSummary {
  connectionId: string;
  from: string;
  summary: string;
}

/** Creating, changing, and deleting bots. */
export class BotService {
  /** Bots whose switch is waiting for its summary (T33). */
  private readonly switching = new Set<string>();
  /** Runs whose turn carried the summary, by run id. The summary goes once one completes. */
  private readonly summaryRuns = new Map<string, string>();

  constructor(private readonly deps: BotServiceDeps) {
    deps.orchestrator.addContextProvider(this.summaryProvider);
    deps.hub.subscribe({ event: (_seq, event) => this.onEvent(event) });
  }

  /**
   * The bot's turns on the new session carry the summary written before the switch (T33),
   * until one of them completes. So a first turn that fails or is retried still has it. A
   * summary for a provider the bot has left since is dropped.
   */
  private readonly summaryProvider: ContextProvider = (run, bot) => {
    if (run.parentRunId !== null) return null;
    const { meta } = this.deps.store;
    const key = summaryKey(bot.id);
    const raw = meta.get(key);
    if (raw === null) return null;
    let waiting: WaitingSummary;
    try {
      waiting = JSON.parse(raw) as WaitingSummary;
    } catch {
      meta.delete(key);
      return null;
    }
    if (waiting.connectionId !== bot.connectionId || !waiting.summary) {
      meta.delete(key);
      return null;
    }
    this.summaryRuns.set(run.id, bot.id);
    return { lines: [summaryContextLine(waiting.summary, waiting.from)] };
  };

  private onEvent(event: AppEvent): void {
    if (event.type !== "run.updated") return;
    const botId = this.summaryRuns.get(event.run.id);
    if (botId === undefined || event.run.endedAt === null) return;
    this.summaryRuns.delete(event.run.id);
    if (event.run.status === "completed") this.deps.store.meta.delete(summaryKey(botId));
  }

  create(input: NewBot & { isPrimary?: boolean }): Bot {
    const { store, hub, clock, settings } = this.deps;
    const connection = store.connections.get(input.connectionId);
    if (!connection) throw notFound("That provider");
    const problem = connectionProblem(connection);
    if (problem) throw new CoreError("engine_unavailable", problem);
    const isPrimary = input.isPrimary ?? false;
    if (isPrimary && store.bots.list().some((b) => b.isPrimary)) {
      throw new CoreError("conflict", "There is already a primary bot.");
    }

    const now = clock.now();
    const at = new Date(now).toISOString();
    const slug = uniqueSlug(input.name, (s) => store.bots.getBySlug(s) !== null);
    // What a new bot starts with (T35): its mode, helpers, and, on the default provider, the
    // default model when the caller names none.
    const defaults = settings().newBotDefaults;
    const mode = defaults.mode;
    const model =
      input.model ?? (connection.id === defaults.connectionId ? defaults.model : null) ?? null;
    const bot: Bot = {
      id: newId(now),
      name: input.name.trim(),
      slug,
      avatar: input.avatar,
      job: null,
      instructions: null,
      isPrimary,
      hidden: false,
      pinned: false,
      canAskTeam: true,
      templateId: null,
      snoozedUntil: null,
      paused: false,
      allowedAppIds: null,
      helpersAllowed: defaults.helpers,
      helperConnectionIds: null,
      connectionId: connection.id,
      model,
      effort: null,
      // Full auto is never a default (master plan 7.3).
      permissionMode: mode === "full_auto" ? "ask" : mode,
      workspacePath: joinPath(this.deps.workspaceRoot, slug),
      loadProjectInstructions: false,
      status: { state: "idle", activity: null, preview: "", unread: 0, needsYou: false },
      createdAt: at,
      updatedAt: at,
      lastActivityAt: null,
    };
    hub.commit((emit) => {
      store.bots.insert(bot);
      emit({ type: "bot.updated", bot });
      store.auditLog.append({
        at,
        action: "bot.created",
        botId: bot.id,
        detail: { connectionId: connection.id, isPrimary },
      });
    });
    return bot;
  }

  /**
   * Stores the primary bot's opening question as a bot message when the first run ends (J1),
   * the way a template's first message is stored. Nothing is sent to an engine, so no run
   * starts. It does nothing when there is no primary bot or its chat already has an item.
   */
  greetUser(userName: string): Bot | null {
    const { store, hub, clock, orchestrator } = this.deps;
    const primary = store.bots.list().find((b) => b.isPrimary);
    if (!primary || store.items.latestCreatedAt(primary.id) !== null) return null;
    return hub.commit((emit) => {
      const message = makeItem(
        "bot_message",
        { botId: primary.id, runId: null, sessionId: null },
        { text: openingQuestion(primary.name, userName), streaming: false },
        orchestrator.itemTime(primary.id),
      );
      store.items.insert(message);
      emit({ type: "item.added", item: message });
      const bot: Bot = {
        ...primary,
        status: { ...primary.status, preview: previewOf(message.text), unread: 1 },
        lastActivityAt: message.createdAt,
        updatedAt: new Date(clock.now()).toISOString(),
      };
      store.bots.update(bot);
      emit({ type: "bot.updated", bot });
      return bot;
    });
  }

  update(params: UpdateParams): Bot {
    const { store, hub, clock } = this.deps;
    const bot = store.bots.get(params.id);
    if (!bot) throw notFound("That bot");
    if (params.permissionMode !== undefined && params.permissionMode !== bot.permissionMode) {
      assertModeAllowed(params.permissionMode, this.deps.flags ?? NO_FLAGS);
    }
    const { id: _id, ...patch } = params;
    const changes = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    const now = new Date(clock.now()).toISOString();
    const next: Bot = { ...bot, ...changes, updatedAt: now } as Bot;
    if (typeof changes.name === "string") next.name = changes.name.trim();
    hub.commit((emit) => {
      store.bots.update(next);
      emit({ type: "bot.updated", bot: next });
      if (next.permissionMode !== bot.permissionMode) {
        store.auditLog.append({
          at: now,
          action: "bot.mode_changed",
          botId: bot.id,
          detail: { from: bot.permissionMode, to: next.permissionMode },
        });
      }
    });
    // M2, T52: the reply style is a line of the standing instructions.
    if ((next.replyStyle ?? "normal") !== (bot.replyStyle ?? "normal")) {
      this.deps.orchestrator.instructionsChanged(bot.id);
    }
    return next;
  }

  /**
   * Moves the bot to another connection (J8). The conversation context does not carry over;
   * memory does. With `carrySummary` (T33), the current engine first condenses the last 20
   * messages. The summary goes with the first turn of the new session and shows in the chat.
   * When the summary fails, the bot switches anyway and the note says so.
   */
  async setConnection(id: string, connectionId: string, options: SwitchOptions = {}): Promise<Bot> {
    const { store, hub, clock, orchestrator } = this.deps;
    const bot = store.bots.get(id);
    if (!bot) throw notFound("That bot");
    const connection = store.connections.get(connectionId);
    if (!connection) throw notFound("That provider");
    const problem = connectionProblem(connection);
    if (problem) throw new CoreError("engine_unavailable", problem);
    if (bot.connectionId === connectionId) return bot;
    if (this.switching.has(id)) {
      throw new CoreError("conflict", `${bot.name} is already switching. Wait for it to finish.`);
    }
    if (orchestrator.isActive(id)) throw new CoreError("conflict", "Stop the current run first.");

    let summary: { text: string } | { failed: string } | null = null;
    if (options.carrySummary) {
      this.switching.add(id);
      try {
        summary = await this.writeSummary(bot);
      } finally {
        this.switching.delete(id);
      }
    }
    // The summary takes up to a minute. Meanwhile the bot may have been deleted, moved, or
    // started a run on the old engine.
    const current = store.bots.get(id);
    if (!current) throw notFound("That bot");
    if (current.connectionId !== bot.connectionId) {
      throw new CoreError("conflict", `${bot.name} moved to another provider meanwhile.`);
    }
    if (orchestrator.isActive(id)) throw new CoreError("conflict", "Stop the current run first.");
    const from = nameOf(store.connections.get(bot.connectionId)) ?? "The previous provider";
    await orchestrator.closeSession(id, "engine_changed");
    const now = clock.now();
    const next: Bot = {
      ...current,
      connectionId,
      model: options.model ?? null,
      effort: options.effort ?? null,
      updatedAt: new Date(now).toISOString(),
    };
    const to = nameOf(connection) ?? connection.label;
    const text =
      summary === null
        ? `Now running on ${to}. The conversation context does not carry over. Memory does.`
        : "text" in summary
          ? `Now running on ${to}. Memory carries over, and ${from}'s summary of the recent chat goes with the next message.`
          : `Now running on ${to}. KivoBot could not write a summary of the recent chat (${summary.failed}), so the conversation context does not carry over. Memory does.`;
    const key = summaryKey(id);
    if (summary !== null && "text" in summary) {
      const waiting: WaitingSummary = { connectionId, from, summary: summary.text };
      store.meta.set(key, JSON.stringify(waiting));
    } else {
      store.meta.delete(key);
    }
    hub.commit((emit) => {
      store.bots.update(next);
      emit({ type: "bot.updated", bot: next });
      const note = makeNote(
        "engine_changed",
        text,
        { botId: id, runId: null, sessionId: null },
        orchestrator.itemTime(id),
        connectionId,
      );
      store.items.insert(note);
      emit({ type: "item.added", item: note });
      if (summary !== null && "text" in summary) {
        const shown = makeNote(
          "engine_changed",
          summary.text,
          { botId: id, runId: null, sessionId: null },
          orchestrator.itemTime(id),
          SUMMARY_REF,
        );
        store.items.insert(shown);
        emit({ type: "item.added", item: shown });
      }
    });
    return next;
  }

  /**
   * The summary of the last 20 messages, by the bot's current engine and model. null when
   * the chat has no message yet, `{ failed }` with the reason when it could not be written.
   */
  private async writeSummary(bot: Bot): Promise<{ text: string } | { failed: string } | null> {
    const { store, orchestrator, log } = this.deps;
    const page = store.items.history(bot.id, { limit: 200, mainChatOnly: true });
    // An "Ask once" message went to a helper; the bot never saw it.
    const askedOnce = (item: { runId: string | null }) =>
      item.runId !== null &&
      store.runs.listChildren(item.runId).some((c) => c.triggerRef?.startsWith(ONCE_REF));
    const request = summaryRequest(
      bot.name,
      recentMessages(page.items, undefined, (m) => m.kind === "user_message" && askedOnce(m)),
    );
    if (request === null) return null;
    try {
      const answer = await orchestrator.oneShot({
        botId: bot.id,
        connectionId: bot.connectionId,
        model: bot.model,
        effort: bot.effort,
        instructions: SUMMARY_INSTRUCTIONS,
        text: request,
        timeoutMs: SUMMARY_TIMEOUT_MS,
      });
      const text = clipSummary(answer);
      return text === null ? { failed: "the engine sent no text" } : { text };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      log.warn("bots.summary_failed", { botId: bot.id });
      return { failed: reason.replace(/[.\s]+$/, "") };
    }
  }

  /** Starts a new session under the same chat (`/new`). */
  async resetConversation(id: string): Promise<void> {
    const { store, hub, orchestrator } = this.deps;
    if (!store.bots.get(id)) throw notFound("That bot");
    if (orchestrator.isActive(id)) throw new CoreError("conflict", "Stop the current run first.");
    await orchestrator.closeSession(id, "reset");
    // A new conversation starts clean: a summary from a switch does not go with it.
    store.meta.delete(summaryKey(id));
    hub.commit((emit) => {
      const note = makeNote(
        "conversation_reset",
        "New conversation. Memory stays.",
        { botId: id, runId: null, sessionId: null },
        orchestrator.itemTime(id),
      );
      store.items.insert(note);
      emit({ type: "item.added", item: note });
    });
  }

  /** Deletes the bot, its chat, and its runs. Files in its workspace stay. */
  async delete(id: string): Promise<void> {
    const { store, hub, clock, orchestrator } = this.deps;
    const bot = store.bots.get(id);
    if (!bot) throw notFound("That bot");
    // Every run of the bot ends first, helpers included, and its open cards are dropped.
    await orchestrator.endBot(id);
    await orchestrator.closeSession(id, "deleted");
    const at = new Date(clock.now()).toISOString();
    store.meta.delete(summaryKey(id));
    hub.commit((emit) => {
      store.bots.delete(id);
      emit({ type: "bot.deleted", botId: id });
      store.auditLog.append({ at, action: "bot.deleted", botId: id, detail: {} });
    });
  }

  /** `chat.markRead`. `read: false` marks the chat unread. */
  markRead(botId: string, read = true): void {
    const { store, hub, clock } = this.deps;
    const bot = store.bots.get(botId);
    if (!bot) throw notFound("That bot");
    const unread = read ? 0 : Math.max(1, bot.status.unread);
    if (unread === bot.status.unread) return;
    const next: Bot = {
      ...bot,
      status: { ...bot.status, unread },
      updatedAt: new Date(clock.now()).toISOString(),
    };
    hub.commit((emit) => {
      store.bots.update(next);
      emit({ type: "bot.updated", bot: next });
    });
  }
}

/** The primary bot's first words: who it is, and the question that sets its job (J1). */
export function openingQuestion(botName: string, userName: string): string {
  const name = userName.trim();
  return [
    `Hi${name ? ` ${name}` : ""}, I'm ${botName}.`,
    "I lead your team of bots, and I can do work myself.",
    "",
    "What should I own for you? Name a project, a chore, or anything you want off your plate.",
  ].join("\n");
}

function joinPath(root: string, name: string): string {
  return `${root.replace(/\/+$/, "")}/${name}`;
}

function nameOf(connection: { displayName: string | null; label: string } | null): string | null {
  if (!connection) return null;
  return connection.displayName ?? connection.label;
}
