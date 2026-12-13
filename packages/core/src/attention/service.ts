import type { AppEvent, Bot, RunTrigger } from "@kivobot/contracts";
import type { ApprovalBroker, OpenCard } from "../approvals";
import { CoreError, notFound } from "../errors";
import type { Emit, EventHub } from "../events";
import { type Clock, type CoreStore, type Logger, type TimerId, toApproval } from "../ports";
import { makeNote, type Orchestrator, type RunGate } from "../runs";

// Snooze and pause for one bot (master plan 4.19).
//
// Snooze hides a bot until a time and never stops it: its runs start and finish as usual. It
// wakes at that time, at the next start when the time passed while KivoBot was off, early
// when a run the user started needs an approval or an answer, and early when a run fails.
// While a bot is snoozed, the clock on its background cards (4.6) does not run.
//
// Pause stops new work: a gate keeps the bot's queued runs waiting, and the scheduler records
// its due routines as skipped (the scheduler reads `bot.paused` itself). A run that is already
// active continues, but a helper it asks for waits in the queue until Resume (4.20).
//
// When each snooze began is kept in the store's meta table, so a restart does not lose the
// time a card's clock had already been stopped.

/** Why a bot woke. `user` is the user's own Wake (or an Undo), and adds no note. */
export type WakeReason = "time" | "user" | "needs_you" | "failed";

/** Runs the user started. A card in one of these wakes a snoozed bot (master plan 4.19). */
const USER_STARTED: readonly RunTrigger[] = ["user", "handoff"];
/** A timer never waits longer than this before it looks again (setTimeout's limit is ~24 days). */
const MAX_TIMER_MS = 24 * 60 * 60 * 1000;
/** The meta key that holds when each snoozed bot's card clock stopped: `{ [botId]: ms }`. */
export const SNOOZED_AT_KEY = "attention.snoozedAt";

const WAKE_NOTE: Record<Exclude<WakeReason, "user">, string> = {
  time: "Back from snooze.",
  needs_you: "Back from snooze early: this needs you.",
  failed: "Back from snooze early: a run failed.",
};

export interface AttentionServiceDeps {
  store: CoreStore;
  hub: EventHub;
  clock: Clock;
  orchestrator: Orchestrator;
  broker: ApprovalBroker;
  log: Logger;
}

export class AttentionService {
  /** The wake timer of each snoozed bot. */
  private readonly wakeTimers = new Map<string, TimerId>();
  /** When each snoozed bot's card clock stopped. */
  private readonly snoozedAt = new Map<string, number>();
  /** A card's deadline after the time it spent snoozed was added. */
  private readonly deadlines = new Map<string, number>();
  private readonly cardTimers = new Map<string, TimerId>();
  private readonly expire: ((card: OpenCard) => void) | null;
  private readonly unsubscribe: () => void;
  private started = false;

  constructor(private readonly deps: AttentionServiceDeps) {
    // The broker calls `onExpire` when a card's time is up. A snoozed bot's card is held
    // back here and handed on later, with the snoozed time added.
    this.expire = deps.broker.onExpire;
    deps.broker.onExpire = (card) => this.onCardDue(card);
    this.loadSnoozedAt();
    this.unsubscribe = deps.hub.subscribe({ event: (_seq, event) => this.onEvent(event) });
  }

  // ---- snooze ----

  /** Hides the bot until `until`. Snoozing a snoozed bot moves its wake time. */
  snooze(botId: string, until: number): Bot {
    const { store, clock } = this.deps;
    const bot = store.bots.get(botId);
    if (!bot) throw notFound("That bot");
    const now = clock.now();
    if (until <= now) throw new CoreError("invalid", "Pick a time in the future.");
    const next = this.patch(botId, { snoozedUntil: iso(until) }, now);
    this.markSnoozed(botId, now);
    this.armWake(botId, until);
    store.auditLog.append({
      at: iso(now),
      action: "bot.snoozed",
      botId,
      detail: { until: iso(until) },
    });
    return next;
  }

  /**
   * Ends the snooze. Every reason but the user's own adds a `back_from_snooze` note. Waking a
   * bot that is not snoozed returns it as it is.
   */
  wake(botId: string, reason: WakeReason, ref: string | null = null): Bot {
    const { store, clock, orchestrator } = this.deps;
    const bot = store.bots.get(botId);
    if (!bot) throw notFound("That bot");
    this.clearWake(botId);
    if (bot.snoozedUntil === null) {
      this.snoozedAt.delete(botId);
      this.saveSnoozedAt();
      return bot;
    }
    const now = clock.now();
    const next = this.deps.hub.commit((emit) => {
      // A woken bot moves back to the top of the roster, which sorts by last activity (4.19).
      const woken = this.patch(botId, { snoozedUntil: null, lastActivityAt: iso(now) }, now, emit);
      if (reason !== "user") {
        const note = makeNote(
          "back_from_snooze",
          WAKE_NOTE[reason],
          { botId, runId: null, sessionId: null },
          orchestrator.itemTime(botId),
          ref,
        );
        store.items.insert(note);
        emit({ type: "item.added", item: note });
      }
      return woken;
    });
    store.auditLog.append({ at: iso(now), action: "bot.woken", botId, detail: { reason } });
    this.restartCardClocks(botId, now);
    return next;
  }

  isSnoozed(botId: string): boolean {
    return (this.deps.store.bots.get(botId)?.snoozedUntil ?? null) !== null;
  }

  // ---- pause ----

  /** Pauses or resumes one bot. Resuming starts its queue. */
  setPaused(botId: string, paused: boolean): Bot {
    const { store, clock, orchestrator } = this.deps;
    const bot = store.bots.get(botId);
    if (!bot) throw notFound("That bot");
    if (bot.paused === paused) return bot;
    const now = clock.now();
    const next = this.patch(botId, { paused }, now);
    store.auditLog.append({
      at: iso(now),
      action: paused ? "bot.paused" : "bot.resumed",
      botId,
      detail: {},
    });
    if (!paused) orchestrator.pump();
    return next;
  }

  /**
   * The gate for `Orchestrator.addGate`: a paused bot starts no queued run. That holds a
   * helper's run too (master plan 4.20): it waits in the queue until Resume.
   */
  readonly gate: RunGate = {
    name: "bot_paused",
    check: (run) => {
      const bot = this.deps.store.bots.get(run.botId);
      return bot?.paused ? { reason: `${bot.name} is paused.` } : null;
    },
  };

  // ---- start and stop ----

  /** Wakes bots whose snooze ended while KivoBot was off, and arms a timer for the rest. */
  start(): void {
    if (this.started) return;
    this.started = true;
    const now = this.deps.clock.now();
    for (const bot of this.deps.store.bots.list()) {
      if (bot.snoozedUntil === null) continue;
      const until = Date.parse(bot.snoozedUntil);
      if (until <= now) {
        this.wake(bot.id, "time");
      } else {
        this.markSnoozed(bot.id, now);
        this.armWake(bot.id, until);
      }
    }
    this.saveSnoozedAt();
  }

  /** Stops the timers, the listener, and hands card expiry back to the broker's owner. */
  stop(): void {
    this.started = false;
    const { clock, broker } = this.deps;
    for (const timer of [...this.wakeTimers.values(), ...this.cardTimers.values()]) {
      clock.clearTimeout(timer);
    }
    this.wakeTimers.clear();
    this.cardTimers.clear();
    this.unsubscribe();
    broker.onExpire = this.expire;
  }

  // ---- early wake ----

  private onEvent(event: AppEvent): void {
    if (event.type === "approval.updated" && event.approval.status === "pending") {
      this.wakeForCard(event.approval.botId, event.approval.runId, event.approval.id);
    } else if (event.type === "question.updated" && event.question.status === "pending") {
      this.wakeForCard(event.question.botId, event.question.runId, event.question.id);
    } else if (
      event.type === "run.updated" &&
      event.run.status === "failed" &&
      event.run.parentRunId === null
    ) {
      if (this.isSnoozed(event.run.botId)) this.wake(event.run.botId, "failed", event.run.id);
    }
  }

  /** A card in a run the user started wakes its bot. A routine's or a bot's request does not. */
  private wakeForCard(botId: string, runId: string, cardId: string): void {
    if (!this.isSnoozed(botId)) return;
    const { store } = this.deps;
    const run = store.runs.get(runId);
    const root = run?.parentRunId ? store.runs.get(run.parentRunId) : run;
    if (!root || !USER_STARTED.includes(root.trigger)) return;
    this.wake(botId, "needs_you", cardId);
  }

  // ---- the card clock ----

  /** The broker says a card's time is up. */
  private onCardDue(card: OpenCard): void {
    const { broker, clock } = this.deps;
    if (broker.get(card.id) === undefined) {
      this.forgetCard(card.id);
      return;
    }
    // A snoozed bot's card waits. The wake arms it again with the snoozed time added.
    if (this.isSnoozed(card.botId)) return;
    const deadline = this.deadlines.get(card.id);
    const now = clock.now();
    if (deadline !== undefined && deadline > now) {
      this.armCard(card, deadline - now);
      return;
    }
    this.forgetCard(card.id);
    this.expire?.(card);
  }

  /**
   * After a wake: each background card of the bot gets the time it spent snoozed added to its
   * deadline. The stored approval shows the new time.
   */
  private restartCardClocks(botId: string, now: number): void {
    const { broker, store, hub } = this.deps;
    const from = this.snoozedAt.get(botId) ?? now;
    this.snoozedAt.delete(botId);
    this.saveSnoozedAt();
    const changed: string[] = [];
    for (const card of broker.cardsOf(botId)) {
      if (card.expiresAt === null) continue;
      const record =
        card.kind === "approval" ? store.approvals.get(card.id) : store.questions.get(card.id);
      const opened = record ? Date.parse(record.createdAt) : from;
      const stopped = now - Math.max(from, opened);
      const current = this.deadlines.get(card.id) ?? card.expiresAt;
      const deadline = current + Math.max(0, stopped);
      this.deadlines.set(card.id, deadline);
      card.expiresAt = deadline;
      if (card.kind === "approval") changed.push(card.id);
      // The broker's own timer may have fired during the snooze, so the card gets one here.
      this.armCard(card, deadline - now);
    }
    if (changed.length === 0) return;
    hub.commit((emit) => {
      for (const id of changed) {
        const record = store.approvals.get(id);
        const deadline = this.deadlines.get(id);
        if (!record || deadline === undefined || record.status !== "pending") continue;
        const next = { ...record, expiresAt: iso(deadline) };
        store.approvals.update(next);
        emit({ type: "approval.updated", approval: toApproval(next) });
      }
    });
  }

  private armCard(card: OpenCard, ms: number): void {
    const { clock } = this.deps;
    const previous = this.cardTimers.get(card.id);
    if (previous !== undefined) clock.clearTimeout(previous);
    const timer = clock.setTimeout(
      () => {
        this.cardTimers.delete(card.id);
        this.onCardDue(card);
      },
      Math.max(0, Math.min(ms, MAX_TIMER_MS)),
    );
    this.cardTimers.set(card.id, timer);
  }

  private forgetCard(id: string): void {
    this.deadlines.delete(id);
    const timer = this.cardTimers.get(id);
    if (timer !== undefined) this.deps.clock.clearTimeout(timer);
    this.cardTimers.delete(id);
  }

  // ---- helpers ----

  /** Records when the bot's card clock stopped, once per snooze, in memory and in the store. */
  private markSnoozed(botId: string, now: number): void {
    if (this.snoozedAt.has(botId)) return;
    this.snoozedAt.set(botId, now);
    this.saveSnoozedAt();
  }

  private loadSnoozedAt(): void {
    const raw = this.deps.store.meta.get(SNOOZED_AT_KEY);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object") return;
      for (const [botId, at] of Object.entries(parsed)) {
        if (typeof at === "number" && Number.isFinite(at)) this.snoozedAt.set(botId, at);
      }
    } catch {
      this.deps.log.warn("attention.snoozed_at_unreadable", {});
    }
  }

  /** Writes the snooze starts of the bots that are still snoozed. */
  private saveSnoozedAt(): void {
    const { store } = this.deps;
    for (const botId of [...this.snoozedAt.keys()]) {
      if ((store.bots.get(botId)?.snoozedUntil ?? null) === null) this.snoozedAt.delete(botId);
    }
    if (this.snoozedAt.size === 0) store.meta.delete(SNOOZED_AT_KEY);
    else store.meta.set(SNOOZED_AT_KEY, JSON.stringify(Object.fromEntries(this.snoozedAt)));
  }

  private armWake(botId: string, until: number): void {
    const { clock } = this.deps;
    this.clearWake(botId);
    const wait = Math.min(until - clock.now(), MAX_TIMER_MS);
    const timer = clock.setTimeout(
      () => {
        this.wakeTimers.delete(botId);
        const bot = this.deps.store.bots.get(botId);
        if (!bot || bot.snoozedUntil === null) return;
        const at = Date.parse(bot.snoozedUntil);
        if (at > clock.now()) this.armWake(botId, at);
        else this.wake(botId, "time");
      },
      Math.max(0, wait),
    );
    this.wakeTimers.set(botId, timer);
  }

  private clearWake(botId: string): void {
    const timer = this.wakeTimers.get(botId);
    if (timer !== undefined) this.deps.clock.clearTimeout(timer);
    this.wakeTimers.delete(botId);
  }

  /** Writes fields of the bot and sends `bot.updated`, in its own commit or the caller's. */
  private patch(
    botId: string,
    fields: Partial<Pick<Bot, "snoozedUntil" | "paused" | "lastActivityAt">>,
    now: number,
    emit?: Emit,
  ): Bot {
    const write = (e: Emit): Bot => {
      const bot = this.deps.store.bots.get(botId);
      if (!bot) throw notFound("That bot");
      const next: Bot = { ...bot, ...fields, updatedAt: iso(now) };
      this.deps.store.bots.update(next);
      e({ type: "bot.updated", bot: next });
      return next;
    };
    return emit ? write(emit) : this.deps.hub.commit(write);
  }
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}
