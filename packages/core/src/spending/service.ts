import type {
  Connection,
  LimitReachedItem,
  LimitResponse,
  Settings,
  SpendingScope,
} from "@kivobot/contracts";
import { CoreError, notFound } from "../errors";
import type { EventHub } from "../events";
import type { Clock, CoreStore, Logger, RunRecord, TimerId } from "../ports";
import {
  ACTIVE_STATUSES,
  dayIn,
  ENDED_STATUSES,
  makeItem,
  type Orchestrator,
  type RunGate,
} from "../runs";
import {
  dollars,
  type LimitState,
  limitsFor,
  MONTH_LOOKBACK_MS,
  measureSpend,
  nearLimits,
  reachedLimit,
  type Spend,
} from "./math";

// The spending guard (M2, T39). A gate holds new runs on a provider billed per token once a
// limit is reached, and each held run gets one `limit_reached` card in its bot's chat. The
// card's run starts when the limit is raised, when the user lets it run once, or when the
// day or month turns. At 80 % and at 100 % of a limit the user gets a notice.

export const SPENDING_GATE = "spending";
/**
 * What the guard keeps between restarts: the open cards (so a restart makes no second card),
 * the runs the user let run once (so a restart does not hold them again), and every provider
 * seen billing per token (so a removed one still counts toward the day's overall total).
 */
export const CARDS_KEY = "spending.cards";

interface Saved {
  cards: Record<string, string>;
  allowed: string[];
  metered: string[];
}
/** Runs read for a month's spend. Far more than one person's month of runs. */
const MONTH_RUN_LIMIT = 50_000;
/** While a card waits, how often the day is checked, so a new day lets runs start. */
const RECHECK_MS = 60_000;

export interface SpendingDeps {
  store: CoreStore;
  hub: EventHub;
  clock: Clock;
  orchestrator: Orchestrator;
  log: Logger;
  settings: () => Settings;
}

/** A connection whose cost counts against the limits: one billed per token. */
export function isMetered(connection: Connection | null | undefined): boolean {
  return connection?.billing === "api_key";
}

export class SpendingGuard {
  readonly gate: RunGate = {
    name: SPENDING_GATE,
    check: (run) => (this.holds(run) ? { reason: "Spending limit reached." } : null),
  };
  /** Runs the user let go over the limit once. */
  private readonly allowed = new Set<string>();
  /** Every connection seen billing per token. */
  private readonly metered = new Set<string>();
  private offNeedsYou: (() => void) | null = null;
  /** Open cards: run id to item id. */
  private readonly cards = new Map<string, string>();
  /** Held runs that need a card, made after the current pump. */
  private readonly toCard = new Set<string>();
  /** Notices already sent, per limit and period, so each goes out once. */
  private readonly warned = new Set<string>();
  private cache: { key: string; spend: Spend } | null = null;
  private dirty = true;
  private flushQueued = false;
  private timer: TimerId | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(private readonly deps: SpendingDeps) {
    try {
      const raw = deps.store.meta.get(CARDS_KEY);
      const parsed = raw ? (JSON.parse(raw) as Partial<Saved> | Record<string, string>) : {};
      // The first build kept only the map of cards.
      const saved: Partial<Saved> =
        "cards" in parsed && typeof parsed.cards === "object"
          ? (parsed as Partial<Saved>)
          : { cards: parsed as Record<string, string> };
      for (const [runId, itemId] of Object.entries(saved.cards ?? {}))
        this.cards.set(runId, String(itemId));
      for (const runId of saved.allowed ?? []) this.allowed.add(runId);
      for (const id of saved.metered ?? []) this.metered.add(id);
    } catch (error) {
      deps.log.warn("spending.load_failed", { message: String(error) });
    }
  }

  start(): void {
    if (this.unsubscribe) return;
    // A bot with a held run needs the user, as with any open card.
    this.offNeedsYou = this.deps.orchestrator.addNeedsYouSource((botId) => this.holdsFor(botId));
    this.unsubscribe = this.deps.hub.subscribe({
      event: (_seq, event) => {
        if (event.type === "run.updated") this.onRun(event.run.id, event.run.status);
        else if (event.type === "settings.updated") this.later(() => this.deps.orchestrator.pump());
        else if (event.type === "connection.updated" || event.type === "connection.removed")
          this.dirty = true;
      },
    });
    // Cards of runs that ended while KivoBot was off, and allowances no run needs any more.
    for (const runId of [...this.cards.keys()]) {
      const run = this.deps.store.runs.get(runId);
      if (run?.status !== "queued") this.settle(runId, run);
    }
    for (const runId of [...this.allowed]) {
      const run = this.deps.store.runs.get(runId);
      if (!run || (run.status !== "queued" && !ACTIVE_STATUSES.includes(run.status)))
        this.allowed.delete(runId);
    }
    this.save();
    this.arm();
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.offNeedsYou?.();
    this.offNeedsYou = null;
    if (this.timer !== null) this.deps.clock.clearTimeout(this.timer);
    this.timer = null;
  }

  /** What was spent today and this month, read again after a run ends or the day turns. */
  spend(): Spend {
    const now = this.deps.clock.now();
    const timeZone = this.deps.settings().timeZone;
    // The user's own day: a new day in their time zone reads the runs again.
    const key = `${timeZone}|${dayIn(now, timeZone)}`;
    if (!this.dirty && this.cache?.key === key) return this.cache.spend;
    const runs = this.deps.store.runs.listRecent({
      since: new Date(now - MONTH_LOOKBACK_MS).toISOString(),
      limit: MONTH_RUN_LIMIT,
    });
    // Providers billing per token now, and ones that did before and were removed since: their
    // spend still counts toward the day. A provider that moved to a plan no longer counts.
    const listed = this.deps.store.connections.list();
    const before = this.metered.size;
    for (const c of listed) if (isMetered(c)) this.metered.add(c.id);
    if (this.metered.size !== before) this.save();
    const present = new Map(listed.map((c) => [c.id, c]));
    const counts = (id: string) => {
      const c = present.get(id);
      return c ? isMetered(c) : this.metered.has(id);
    };
    const spend = measureSpend(runs, counts, now, timeZone);
    this.cache = { key, spend };
    this.dirty = false;
    return spend;
  }

  /** The limit a new run on this connection would go over, or null. */
  reached(connectionId: string): LimitState | null {
    const connection = this.deps.store.connections.get(connectionId);
    if (!isMetered(connection)) return null;
    return reachedLimit(this.deps.settings().spendingLimits, this.spend(), connectionId);
  }

  /** `limits.respond`: let the card's run go over the limit once, or cancel it. */
  respond(itemId: string, response: LimitResponse): LimitReachedItem {
    const item = this.deps.store.items.get(itemId);
    if (item?.kind !== "limit_reached") throw notFound("That card");
    if (item.status !== "pending") {
      throw new CoreError("conflict", "This card was answered already.");
    }
    const runId = item.runId ?? "";
    const run = this.deps.store.runs.get(runId);
    if (run?.status !== "queued") {
      this.settle(runId, run);
      throw new CoreError("conflict", "This run is no longer waiting.");
    }
    if (response === "cancel") {
      this.setStatus(item, "cancelled");
      this.deps.orchestrator.stopRun(runId);
    } else {
      this.allowed.add(runId);
      this.save();
      this.setStatus(item, "ran_once");
      this.deps.orchestrator.pump();
    }
    const next = this.deps.store.items.get(itemId);
    return (next?.kind === "limit_reached" ? next : item) as LimitReachedItem;
  }

  // ---- the gate ----

  private holds(run: RunRecord): boolean {
    if (this.allowed.has(run.id)) return false;
    const connectionId = run.connectionId ?? this.deps.store.bots.get(run.botId)?.connectionId;
    if (!connectionId) return false;
    const reached = this.reached(connectionId);
    if (!reached) return false;
    if (!this.cards.has(run.id)) {
      this.toCard.add(run.id);
      this.later(() => this.flushCards());
    }
    return true;
  }

  /** Runs `fn` once the current pump or commit is over. */
  private later(fn: () => void): void {
    queueMicrotask(() => {
      try {
        fn();
      } catch (error) {
        this.deps.log.warn("spending.later_failed", { message: String(error) });
      }
    });
  }

  private flushCards(): void {
    if (this.flushQueued) return;
    this.flushQueued = true;
    try {
      for (const runId of [...this.toCard]) {
        this.toCard.delete(runId);
        if (this.cards.has(runId)) continue;
        const run = this.deps.store.runs.get(runId);
        if (run?.status !== "queued" || this.allowed.has(runId)) continue;
        const bot = this.deps.store.bots.get(run.botId);
        const connectionId = run.connectionId ?? bot?.connectionId;
        if (!bot || !connectionId) continue;
        const reached = this.reached(connectionId);
        if (!reached) continue;
        const connection = this.deps.store.connections.get(connectionId);
        const session = this.deps.store.sessions.current(bot.id, "bot");
        const item = makeItem(
          "limit_reached",
          {
            botId: bot.id,
            runId,
            sessionId: session?.id ?? null,
            // A held run of a group chat shows its card in the group (M2, T41).
            groupId: this.deps.orchestrator.groupOf(runId),
          },
          {
            connectionId,
            providerLabel: connection?.displayName ?? connection?.label ?? connectionId,
            scope: reached.scope,
            limitUsd: reached.limitUsd,
            spentUsd: round(reached.spentUsd),
            status: "pending",
          },
          this.deps.orchestrator.itemTime(bot.id, true),
        );
        this.deps.hub.commit((emit) => {
          this.deps.store.items.insert(item);
          emit({ type: "item.added", item });
        });
        this.cards.set(runId, item.id);
        this.save();
        this.deps.orchestrator.refreshStatus(bot.id);
        this.deps.log.info("spending.held", { runId, scope: reached.scope });
      }
    } finally {
      this.flushQueued = false;
    }
    this.arm();
  }

  // ---- following runs ----

  private onRun(runId: string, status: RunRecord["status"]): void {
    if (ENDED_STATUSES.includes(status)) {
      this.dirty = true;
      this.later(() => this.warn());
    }
    if (status !== "queued" && this.cards.has(runId))
      this.settle(runId, this.deps.store.runs.get(runId));
    if (status !== "queued" && !ACTIVE_STATUSES.includes(status) && this.allowed.delete(runId))
      this.save();
  }

  /** True while one of the bot's runs waits on a card. */
  private holdsFor(botId: string): boolean {
    for (const itemId of this.cards.values()) {
      const item = this.deps.store.items.get(itemId);
      if (item?.botId === botId && item.kind === "limit_reached" && item.status === "pending")
        return true;
    }
    return false;
  }

  /** A held run left the queue: its card says how. */
  private settle(runId: string, run: RunRecord | null): void {
    const itemId = this.cards.get(runId);
    if (!itemId) return;
    this.cards.delete(runId);
    this.save();
    const item = this.deps.store.items.get(itemId);
    if (item?.kind !== "limit_reached") return;
    if (item.status === "pending") {
      const status =
        !run || run.status === "cancelled" || run.status === "expired"
          ? "cancelled"
          : this.allowed.has(runId)
            ? "ran_once"
            : this.wasRaised(item)
              ? "raised"
              : "reset";
      this.setStatus(item, status);
    }
    this.deps.orchestrator.refreshStatus(item.botId);
  }

  /** True when the card's limit is higher now, or gone. Otherwise a new day or month began. */
  private wasRaised(item: LimitReachedItem): boolean {
    const limits = this.deps.settings().spendingLimits;
    const now = limitsFor(limits, this.spend(), item.connectionId).find(
      (l) => l.scope === item.scope,
    );
    return !now || now.limitUsd > item.limitUsd;
  }

  private setStatus(item: LimitReachedItem, status: LimitReachedItem["status"]): void {
    const next: LimitReachedItem = {
      ...item,
      status,
      updatedAt: new Date(this.deps.clock.now()).toISOString(),
    };
    this.deps.hub.commit((emit) => {
      this.deps.store.items.update(next);
      emit({ type: "item.updated", item: next });
    });
  }

  /** Sends a notice the first time a limit passes 80 % and again when it is reached. */
  private warn(): void {
    const limits = this.deps.settings().spendingLimits;
    const connections = this.deps.store.connections.list().filter(isMetered);
    if (connections.length === 0) return;
    const spend = this.spend();
    const states = nearLimits(
      limits,
      spend,
      connections.map((c) => c.id),
    );
    for (const state of states) {
      const full = state.spentUsd >= state.limitUsd;
      const period = state.scope === "provider_month" ? spend.month : spend.day;
      const key = `${state.scope}:${state.connectionId ?? ""}:${period}:${state.limitUsd}:${full ? 100 : 80}`;
      if (this.warned.has(key)) continue;
      this.warned.add(key);
      const connection = connections.find((c) => c.id === state.connectionId);
      const name = connection?.displayName ?? connection?.label ?? "";
      this.deps.hub.commit((emit) =>
        emit({
          type: "notice",
          level: full ? "error" : "warning",
          text: noticeText(state.scope, name, state.spentUsd, state.limitUsd, full),
        }),
      );
    }
  }

  /** While a card waits, look again each minute: a new day or month lets its run start. */
  private arm(): void {
    if (this.timer !== null || this.cards.size === 0 || !this.unsubscribe) return;
    this.timer = this.deps.clock.setTimeout(() => {
      this.timer = null;
      this.dirty = true;
      this.deps.orchestrator.pump();
      this.arm();
    }, RECHECK_MS);
  }

  private save(): void {
    try {
      const saved: Saved = {
        cards: Object.fromEntries(this.cards),
        allowed: [...this.allowed],
        metered: [...this.metered],
      };
      this.deps.store.meta.set(CARDS_KEY, JSON.stringify(saved));
    } catch (error) {
      this.deps.log.warn("spending.save_failed", { message: String(error) });
    }
  }
}

function round(usd: number): number {
  return Math.round(usd * 100) / 100;
}

/** The words of a spending notice. Short, as a notice is one line. */
export function noticeText(
  scope: SpendingScope,
  provider: string,
  spentUsd: number,
  limitUsd: number,
  full: boolean,
): string {
  const amounts = `${dollars(spentUsd)} of ${dollars(limitUsd)}`;
  const who = scope === "all_day" ? "All providers" : provider;
  const which = scope === "provider_month" ? "monthly" : "daily";
  const their = scope === "all_day" ? "the" : "its";
  if (full) return `${who} reached ${their} ${which} limit: ${amounts}.`;
  const percent = Math.floor((spentUsd / limitUsd) * 100);
  return `${who} used ${percent}% of ${their} ${which} limit: ${amounts}.`;
}
