import {
  AVATAR_COLORS,
  AVATAR_SHAPES,
  type Avatar,
  type Bot,
  type NoteKind,
  type TeamExchange,
} from "@kivobot/contracts";
import type { BotService } from "../bots";
import { notFound } from "../errors";
import type { Emit, EventHub } from "../events";
import { newId } from "../ids";
import type { MemoryService } from "../memory";
import type { Clock, CoreStore, Logger, RunRecord, TeamMessageRecord } from "../ports";
import { ACTIVE_STATUSES, type ContextProvider, makeNote, type Orchestrator } from "../runs";
import { type FollowUp, laterNote, type Waiter } from "./wait";

// The team bus of master plan 4.9: `team_ask` writes a `team_messages` row and queues a
// `peer` run on the target bot. The target's final text is the reply. It returns in the
// call within 4 minutes, or later as a `reply` run (the waiting rule in `./wait.ts`).
// Also `team_list`, `team_create_bot`, and `team.log`.

/** A chain of asks holds at most this many bots (master plan 4.9). */
export const MAX_CHAIN_BOTS = 3;
/** One run sends at most this many asks (master plan 4.9). */
export const MAX_ASKS_PER_RUN = 5;
/** `team.log` returns at most this many exchanges. */
export const TEAM_LOG_LIMIT = 50;
/** Text in notes and in `team.log` is cut to this many characters. */
const SHORT = 280;

/** A tool's answer to the bot: the text, and whether it is a refusal or a failure. */
export interface ToolText {
  text: string;
  isError: boolean;
}

export interface Caller {
  botId: string;
  /** The run active on the caller's session, or null when there is none. */
  runId: string | null;
}

export interface WaitOptions {
  holdMs?: number;
  signal?: AbortSignal;
}

export interface TeamMemberView {
  name: string;
  job: string | null;
  state: Bot["status"]["state"];
  activity: string | null;
  isPrimary: boolean;
}

export interface TeamServiceDeps {
  store: CoreStore;
  hub: EventHub;
  clock: Clock;
  orchestrator: Orchestrator;
  bots: BotService;
  memory: MemoryService;
  waiter: Waiter;
  log: Logger;
}

type PeerReply = { ok: true; text: string } | { ok: false; reason: string };

const ENDED_REASON: Record<string, string> = {
  cancelled: "their run was stopped",
  failed: "their run failed",
  interrupted: "their run was cut off when KivoBot restarted",
  expired: "a card in their run expired",
};

export class TeamService {
  constructor(private readonly deps: TeamServiceDeps) {}

  // ---- team_list ----

  /** The other bots that are not hidden, with their jobs and what they are doing. */
  list(botId: string): TeamMemberView[] {
    if (!this.deps.store.bots.get(botId)) throw notFound("That bot");
    return this.deps.store.bots
      .list()
      .filter((b) => b.id !== botId && !b.hidden)
      .map((b) => ({
        name: b.name,
        job: b.job,
        state: b.status.state,
        activity: b.status.activity,
        isPrimary: b.isPrimary,
      }));
  }

  // ---- team_ask ----

  /**
   * Sends a message to another bot. Every refusal happens before anything is stored or queued.
   * With `wait` false it returns at once and the reply comes later as a `reply` run.
   */
  async ask(
    caller: Caller,
    input: { bot: string; message: string; wait: boolean },
    options: WaitOptions = {},
  ): Promise<ToolText> {
    const { store } = this.deps;
    const asker = store.bots.get(caller.botId);
    if (!asker) throw notFound("That bot");
    if (!asker.canAskTeam) {
      return refuse(
        'Asking other bots is switched off for you, so nothing was sent. The user can switch on "Can ask other bots" in your details. Do the work yourself, or tell the user what you need.',
      );
    }
    const run = this.activeRun(caller);
    if (!run) return refuse(NO_RUN);
    const target = this.find(input.bot);
    if (!target) {
      return refuse(`There is no bot called "${input.bot}". Call team_list to see their names.`);
    }
    if (target.id === asker.id) return refuse("That is you. Pick another bot.");

    const chain = this.chainOf(run);
    if (chain.some((m) => m.fromBotId === target.id)) {
      return refuse(
        `${target.name} is waiting for your answer, so you cannot ask them. Put what you need to say in your final message: that is your reply to them.`,
      );
    }
    const depth = (chain[0]?.depth ?? 0) + 1;
    if (depth + 1 > MAX_CHAIN_BOTS) {
      return refuse(
        `This request has already passed through ${depth} bots. A chain holds at most ${MAX_CHAIN_BOTS}, so you cannot ask another bot. Answer with what you have.`,
      );
    }
    if (store.teamMessages.countFromRun(run.id) >= MAX_ASKS_PER_RUN) {
      return refuse(
        `You have sent ${MAX_ASKS_PER_RUN} asks in this turn, the most one turn can send. Use the replies you have, or finish your turn.`,
      );
    }

    const message = this.send(asker, target, run, input.message, depth);
    const answer = this.replyOf(message.toRunId ?? "");
    const followUp = (reply: PeerReply, late: boolean): FollowUp | null =>
      this.onReply(message, target.name, reply, late);
    const waited = await this.deps.waiter.waitOrLater(
      {
        botId: asker.id,
        runId: run.id,
        ref: message.id,
        holdMs: input.wait ? options.holdMs : 0,
        ...(options.signal ? { signal: options.signal } : {}),
      },
      answer,
      followUp,
    );
    if (!waited.late) {
      const outcome = waited.outcome ?? { text: "No reply.", isError: true };
      return { text: outcome.text, isError: outcome.isError ?? false };
    }
    return {
      text: input.wait
        ? laterNote(`${target.name}'s reply`)
        : `Sent to ${target.name}. Their reply will come later, as a new message to you. Carry on, or finish your turn.`,
      isError: false,
    };
  }

  /** Stores the exchange, adds a note to both chats, and queues the target's `peer` run. */
  private send(
    asker: Bot,
    target: Bot,
    run: RunRecord,
    text: string,
    depth: number,
  ): TeamMessageRecord {
    const { store, hub, clock, orchestrator } = this.deps;
    const now = clock.now();
    // In a group chat (M2, T41): the ask shows in the group, and a member asked works there
    // too, so its answer posts in the group.
    const groupId = orchestrator.groupOf(run.id);
    const inGroup = groupId !== null && this.isMember(groupId, target.id);
    const message: TeamMessageRecord = {
      id: newId(now),
      fromBotId: asker.id,
      toBotId: target.id,
      text,
      reply: null,
      status: "waiting",
      repliedLate: false,
      askedAt: iso(now),
      answeredAt: null,
      fromRunId: run.id,
      toRunId: null,
      depth,
    };
    hub.commit((emit) => {
      store.teamMessages.insert(message);
      this.note(
        emit,
        asker.id,
        run.id,
        "peer_request_out",
        `Asked ${target.name}: ${short(text)}`,
        message.id,
        groupId,
      );
    });
    const peer = orchestrator.startRun({
      botId: target.id,
      trigger: "peer",
      request: text,
      triggerRef: message.id,
      ...(inGroup ? { groupId } : {}),
    });
    message.toRunId = peer.id;
    hub.commit((emit) => {
      store.teamMessages.update(message);
      // In the group, the asker's note already says it.
      if (inGroup) return;
      this.note(
        emit,
        target.id,
        peer.id,
        "peer_request_in",
        `${asker.name} asked: ${short(text)}`,
        message.id,
      );
    });
    store.auditLog.append({
      at: iso(now),
      action: "team.asked",
      botId: asker.id,
      detail: { messageId: message.id, toBotId: target.id, depth },
    });
    return message;
  }

  /** Resolves when the target's run has ended, with its final text or why there is none. */
  private async replyOf(runId: string): Promise<PeerReply> {
    await this.deps.orchestrator.whenEnded(runId);
    return this.readReply(runId);
  }

  private readReply(runId: string): PeerReply {
    const run = this.deps.store.runs.get(runId);
    if (!run) return { ok: false, reason: "their run was removed" };
    if (run.status === "completed") {
      const text = lastBotText(this.deps.store, runId);
      return text ? { ok: true, text } : { ok: false, reason: "they finished without a reply" };
    }
    return {
      ok: false,
      reason: run.error?.message ?? ENDED_REASON[run.status] ?? `their run ended as ${run.status}`,
    };
  }

  /**
   * Records the reply, adds a note to the asker's chat, and says what the asker gets. When the
   * user stopped the asking run, the note holds the reply and no reply run is queued, so no
   * new work starts.
   */
  private onReply(
    message: TeamMessageRecord,
    name: string,
    reply: PeerReply,
    late: boolean,
  ): FollowUp | null {
    const stopped = late && this.askerStopped(message);
    this.record(message.id, reply, late, stopped);
    if (stopped) return null;
    if (reply.ok) {
      return late
        ? {
            text: `${name} replied to what you asked with team_ask.\n\nYou asked:\n${quote(message.text)}\n\n${name} replied:\n${reply.text}`,
            contextLine: `This is ${name}'s late reply to your team_ask. Do not ask them the same thing again.`,
          }
        : { text: reply.text };
    }
    const text = `${name} could not answer: ${reply.reason}.`;
    return late
      ? {
          text: `${text}\n\nYou asked:\n${quote(message.text)}`,
          contextLine: `This is about your earlier team_ask to ${name}.`,
        }
      : { text, isError: true };
  }

  /** True when the asking run was stopped (by the user, a new message, or a deleted bot). */
  private askerStopped(message: TeamMessageRecord): boolean {
    const run = message.fromRunId ? this.deps.store.runs.get(message.fromRunId) : null;
    return run?.status === "cancelled";
  }

  private record(messageId: string, reply: PeerReply, late: boolean, stopped = false): void {
    const { store, hub, clock } = this.deps;
    const current = store.teamMessages.get(messageId);
    if (current?.status !== "waiting") return;
    const now = clock.now();
    const next: TeamMessageRecord = {
      ...current,
      status: reply.ok ? "answered" : "failed",
      reply: reply.ok ? reply.text : null,
      repliedLate: late,
      answeredAt: iso(now),
    };
    const target = store.bots.get(current.toBotId);
    const name = target?.name ?? "The other bot";
    const groupId = current.fromRunId ? this.deps.orchestrator.groupOf(current.fromRunId) : null;
    // A member's answer in the group is already there to read (M2, T41).
    const shownInGroup =
      groupId !== null && reply.ok && !stopped && this.isMember(groupId, current.toBotId);
    hub.commit((emit) => {
      store.teamMessages.update(next);
      if (!store.bots.get(current.fromBotId) || shownInGroup) return;
      this.note(
        emit,
        current.fromBotId,
        current.fromRunId,
        "peer_reply",
        stopped
          ? reply.ok
            ? `${name} replied after the run was stopped, so nothing new was started:\n${firstLines(reply.text)}`
            : `${name} could not answer: ${reply.reason}. The run that asked had been stopped.`
          : reply.ok
            ? `${name} replied: ${short(reply.text)}`
            : `${name} could not answer: ${reply.reason}.`,
        current.id,
        groupId,
      );
    });
  }

  /**
   * After a restart, every exchange still marked waiting: one whose peer run is queued is
   * watched again; one whose peer run ended, or was cut off, is settled now. Either way the
   * outcome reaches the asker as a `reply` run, or as a note when the user stopped the
   * asking run.
   */
  resume(): void {
    const { store } = this.deps;
    for (const message of store.teamMessages.listByStatus("waiting")) {
      const run = message.toRunId ? store.runs.get(message.toRunId) : null;
      const asker = store.bots.get(message.fromBotId);
      const target = store.bots.get(message.toBotId);
      if (!asker) continue;
      if (!run || !target) {
        this.deliverLate(message, target, { ok: false, reason: "their run was removed" });
        continue;
      }
      if (run.status === "queued" || ACTIVE_STATUSES.includes(run.status)) {
        void this.replyOf(run.id).then((reply) => this.deliverLate(message, target, reply));
      } else {
        // The run ended before the restart, or the restart cut it off: its outcome still
        // reaches the asker.
        this.deliverLate(message, target, this.readReply(run.id));
      }
    }
  }

  /**
   * A reply the asker no longer waits on in a call: recorded, and queued as a `reply` run,
   * unless the user stopped the asking run (then only a note, from `onReply`).
   */
  private deliverLate(message: TeamMessageRecord, target: Bot | null, reply: PeerReply): void {
    const outcome = this.onReply(message, target?.name ?? "The other bot", reply, true);
    const groupId = message.fromRunId ? this.deps.orchestrator.groupOf(message.fromRunId) : null;
    if (outcome) this.deps.waiter.queueReply(message.fromBotId, outcome, message.id, groupId);
  }

  // ---- team_create_bot ----

  /**
   * Proposes a new bot. Only the primary bot may, and the user always sees a card. Nothing is
   * created until they allow it. A late Allow still creates the bot.
   */
  async createBot(
    caller: Caller,
    input: { name: string; job: string },
    options: WaitOptions = {},
  ): Promise<ToolText> {
    const { store, orchestrator, waiter } = this.deps;
    const asker = store.bots.get(caller.botId);
    if (!asker) throw notFound("That bot");
    if (!asker.isPrimary) {
      const primary = store.bots.list().find((b) => b.isPrimary);
      return refuse(
        `Only the primary bot can propose a new bot${primary ? `, and that is ${primary.name}` : ""}. Tell the user what kind of bot would help instead.`,
      );
    }
    const run = this.activeRun(caller);
    if (!run) return refuse(NO_RUN);
    const name = input.name.trim();
    const job = input.job.trim();
    if (this.find(name)) return refuse(`A bot called ${name} already exists. Pick another name.`);

    const { approval, outcome } = orchestrator.openToolApproval(run.id, {
      toolKind: "other",
      title: `Create a new bot called ${name}`,
      detail: `New bot\nName: ${name}\nJob: ${job}`,
      warning: null,
      canAlwaysAllow: false,
      // Always a card (master plan 4.7): no permission rule may answer it.
      skipRules: true,
      origin: "save",
    });
    const waited = await waiter.waitOrLater(
      {
        botId: asker.id,
        runId: run.id,
        ref: approval?.id ?? null,
        ...(options.holdMs === undefined ? {} : { holdMs: options.holdMs }),
        ...(options.signal ? { signal: options.signal } : {}),
      },
      outcome,
      (card, late): FollowUp | null => {
        if (card.status === "allowed") return this.makeBot(asker, name, job, late);
        if (card.status === "denied") {
          return {
            text: `The user said no to creating ${name}. Nothing was created.${card.message ? ` They wrote: ${card.message}` : ""}`,
            ...(late ? { contextLine: "The user answered your team_create_bot card." } : {}),
          };
        }
        return late
          ? null
          : { text: `The card was closed without an answer. Nothing was created.`, isError: true };
      },
    );
    if (!waited.late) {
      const result = waited.outcome ?? { text: "Nothing was created.", isError: true };
      return { text: result.text, isError: result.isError ?? false };
    }
    return {
      text: `${laterNote("The user's answer")} If they allow it, ${name} is created then.`,
      isError: false,
    };
  }

  private makeBot(asker: Bot, name: string, job: string, late: boolean): FollowUp {
    const { bots, store, hub, orchestrator, memory } = this.deps;
    let bot: Bot;
    try {
      const created = bots.create({
        name,
        avatar: unusedAvatar(store.bots.list()),
        connectionId: asker.connectionId,
      });
      bot = bots.update({ id: created.id, job });
      memory.ensureBotFiles(bot);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return {
        text: `The user allowed it, but ${name} could not be created: ${reason}`,
        isError: true,
      };
    }
    hub.commit((emit) => {
      const note = makeNote(
        "bot_created",
        `Created ${bot.name}. Job: ${short(job)}`,
        { botId: asker.id, runId: null, sessionId: null },
        orchestrator.itemTime(asker.id),
        bot.id,
      );
      store.items.insert(note);
      emit({ type: "item.added", item: note });
    });
    const text = `Created ${bot.name}. Its job: ${job}. It runs on the same provider as you. You can ask it with team_ask.`;
    return late
      ? {
          text: `The user allowed your new bot. ${text}`,
          contextLine: "The user allowed your team_create_bot card after your turn ended.",
        }
      : { text };
  }

  // ---- team.log ----

  /** The bot's recent exchanges, asked or answered, newest first. */
  exchanges(botId: string, limit = TEAM_LOG_LIMIT): TeamExchange[] {
    return listExchanges(this.deps.store, botId, limit);
  }

  // ---- the context block ----

  /** For `Orchestrator.addContextProvider`: a `peer` run is told who asked. */
  readonly contextProvider: ContextProvider = (run) => {
    if (run.trigger !== "peer" || !run.triggerRef) return null;
    const message = this.deps.store.teamMessages.get(run.triggerRef);
    const asker = message ? this.deps.store.bots.get(message.fromBotId) : null;
    if (!message || !asker) return null;
    return {
      lines: [
        `${asker.name} sent this with team_ask. Answer in your final message. Do not use team_ask to ask ${asker.name} anything.`,
      ],
    };
  };

  // ---- helpers ----

  /** A bot by name (any case), slug, or id. Hidden bots are left out, as in `team_list`. */
  private find(name: string): Bot | null {
    const wanted = name.trim().toLowerCase();
    if (wanted.length === 0) return null;
    return (
      this.deps.store.bots
        .list()
        .find(
          (b) =>
            !b.hidden &&
            (b.name.toLowerCase() === wanted || b.slug === wanted || b.id.toLowerCase() === wanted),
        ) ?? null
    );
  }

  private activeRun(caller: Caller): RunRecord | null {
    if (!caller.runId) return null;
    const run = this.deps.store.runs.get(caller.runId);
    return run && run.botId === caller.botId && ACTIVE_STATUSES.includes(run.status) ? run : null;
  }

  /** The exchanges above this run, nearest first: the ask that started it, then the one before. */
  private chainOf(run: RunRecord): TeamMessageRecord[] {
    const chain: TeamMessageRecord[] = [];
    let current: RunRecord | null = run;
    for (let i = 0; i < 16 && current?.trigger === "peer" && current.triggerRef; i++) {
      const message = this.deps.store.teamMessages.get(current.triggerRef);
      if (!message) break;
      chain.push(message);
      current = message.fromRunId ? this.deps.store.runs.get(message.fromRunId) : null;
    }
    return chain;
  }

  /** True when the bot is in that group chat (M2, T41). */
  private isMember(groupId: string, botId: string): boolean {
    return this.deps.store.groups.get(groupId)?.memberIds.includes(botId) ?? false;
  }

  private note(
    emit: Emit,
    botId: string,
    runId: string | null,
    kind: NoteKind,
    text: string,
    ref: string,
    groupId: string | null = null,
  ): void {
    const item = makeNote(
      kind,
      text,
      { botId, runId, sessionId: null, groupId },
      this.deps.orchestrator.itemTime(botId),
      ref,
    );
    this.deps.store.items.insert(item);
    emit({ type: "item.added", item });
  }
}

/** `team.log`: the bot's recent exchanges, asked or answered, newest first, cut short. */
export function listExchanges(
  store: CoreStore,
  botId: string,
  limit = TEAM_LOG_LIMIT,
): TeamExchange[] {
  if (!store.bots.get(botId)) throw notFound("That bot");
  return store.teamMessages.listForBot(botId, limit).map((m) => ({
    id: m.id,
    fromBotId: m.fromBotId,
    toBotId: m.toBotId,
    text: short(m.text),
    reply: m.reply === null ? null : short(m.reply),
    status: m.status,
    repliedLate: m.repliedLate,
    askedAt: m.askedAt,
    answeredAt: m.answeredAt,
  }));
}

const NO_RUN =
  "No run of yours is active on this session, so this cannot be done now. Try again in your next turn.";

function refuse(text: string): ToolText {
  return { text, isError: true };
}

/** The last bot message of a run, or null. */
function lastBotText(store: CoreStore, runId: string): string | null {
  const items = store.items.listForRun(runId);
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item?.kind === "bot_message" && item.text.trim().length > 0) return item.text.trim();
  }
  return null;
}

/** A shape and a colour that no bot uses yet, or the least used ones when all are taken. */
export function unusedAvatar(bots: readonly Bot[]): Avatar {
  const least = <T extends string>(all: readonly T[], used: T[]): T => {
    const counts = new Map<T, number>(all.map((v) => [v, 0]));
    for (const v of used) counts.set(v, (counts.get(v) ?? 0) + 1);
    let best = all[0] as T;
    for (const v of all) if ((counts.get(v) ?? 0) < (counts.get(best) ?? 0)) best = v;
    return best;
  };
  return {
    shape: least(
      AVATAR_SHAPES,
      bots.map((b) => b.avatar.shape),
    ),
    color: least(
      AVATAR_COLORS,
      bots.map((b) => b.avatar.color),
    ),
  };
}

function short(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > SHORT ? `${flat.slice(0, SHORT - 1)}…` : flat;
}

/** The first few non-empty lines of a reply, for a note. */
function firstLines(text: string, lines = 4, max = 600): string {
  const kept = text
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0)
    .slice(0, lines)
    .join("\n");
  return kept.length > max ? `${kept.slice(0, max - 1)}…` : kept;
}

function quote(text: string): string {
  return text
    .trim()
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}
