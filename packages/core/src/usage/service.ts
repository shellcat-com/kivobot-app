import type {
  ConnectionUsage,
  ProviderLimits,
  Settings,
  UsageSummary,
  UsageTotals,
} from "@kivobot/contracts";
import type { EventHub } from "../events";
import type { Clock, CoreStore, Logger, RunRecord } from "../ports";
import { dayIn, ENDED_STATUSES } from "../runs";
import { expireLimits, type Limits, mergeLimits, sameLimits } from "./limits";

// The usage summary (M2, T32): each provider's last reported limits, and today's runs and
// tokens from `RunUsage`. Limits come only from what an engine sends during a run. Nothing
// here reads a login file or a credential.

/** Where the last limits of each connection are kept between restarts. */
export interface LimitsFile {
  load(): Record<string, ProviderLimits>;
  save(limits: Record<string, ProviderLimits>): void;
}

export interface UsageDeps {
  store: CoreStore;
  clock: Clock;
  hub: EventHub;
  log: Logger;
  settings: () => Settings;
  /** Left out, limits live in memory only. */
  file?: LimitsFile;
}

/** Runs read for one day's totals. Far more than one person's day of runs. */
const DAY_RUN_LIMIT = 10_000;
/**
 * How far back to look for runs that started today. Runs are listed by when they were
 * queued, and a run can wait in the queue (Pause all, the memory hold) long before it
 * starts. Eight days covers today in any time zone plus a week of waiting.
 */
const LOOKBACK_MS = 8 * 24 * 60 * 60 * 1000;

function emptyTotals(): UsageTotals {
  return { runs: 0, inputTokens: 0, outputTokens: 0, costUsd: null, costRuns: 0 };
}

function addRun(totals: UsageTotals, run: RunRecord): void {
  totals.runs += 1;
  totals.inputTokens += run.usage?.inputTokens ?? 0;
  totals.outputTokens += run.usage?.outputTokens ?? 0;
  if (run.usage?.costUsd !== undefined) {
    totals.costUsd = (totals.costUsd ?? 0) + run.usage.costUsd;
    totals.costRuns += 1;
  }
}

export class UsageService {
  private readonly limits = new Map<string, ProviderLimits>();
  private readonly unsubscribe: () => void;

  constructor(private readonly deps: UsageDeps) {
    try {
      for (const [id, limits] of Object.entries(deps.file?.load() ?? {}))
        this.limits.set(id, limits);
    } catch (error) {
      deps.log.warn("usage.load_failed", { message: String(error) });
    }
    // A run that ends changes today's totals.
    this.unsubscribe = deps.hub.subscribe({
      event: (_seq, event) => {
        if (event.type === "run.updated" && ENDED_STATUSES.includes(event.run.status))
          this.publish();
      },
    });
  }

  /**
   * The engine of `connectionId` reported its limits. They are merged into what is known for
   * that connection, then kept in memory and on disk. An update that changes nothing is
   * dropped: no write, no summary, no broadcast.
   */
  report(connectionId: string, limits: Limits): void {
    const now = this.deps.clock.now();
    const stored = this.limits.get(connectionId) ?? null;
    const merged = mergeLimits(stored, limits, now);
    if (stored && sameLimits(stored, merged)) return;
    this.limits.set(connectionId, { ...merged, updatedAt: new Date(now).toISOString() });
    try {
      this.deps.file?.save(Object.fromEntries(this.limits));
    } catch (error) {
      this.deps.log.warn("usage.save_failed", { message: String(error) });
    }
    this.publish();
  }

  /** The limits of a connection as they stand now: windows that have reset are empty. */
  limitsOf(connectionId: string): ProviderLimits | null {
    const limits = this.limits.get(connectionId);
    return limits ? expireLimits(limits, this.deps.clock.now()) : null;
  }

  /** `usage.summary`. */
  summary(): UsageSummary {
    const now = this.deps.clock.now();
    const timeZone = this.deps.settings().timeZone;
    const day = dayIn(now, timeZone);
    const byConnection = new Map<string, UsageTotals>();
    const today = emptyTotals();
    const runs = this.deps.store.runs.listRecent({
      since: new Date(now - LOOKBACK_MS).toISOString(),
      limit: DAY_RUN_LIMIT,
    });
    for (const run of runs) {
      if (run.startedAt === null || dayIn(Date.parse(run.startedAt), timeZone) !== day) continue;
      addRun(today, run);
      if (run.connectionId === null) continue;
      const totals = byConnection.get(run.connectionId) ?? emptyTotals();
      addRun(totals, run);
      byConnection.set(run.connectionId, totals);
    }
    const connections: ConnectionUsage[] = [];
    for (const connection of this.deps.store.connections.list()) {
      const limits = this.limitsOf(connection.id);
      const totals = byConnection.get(connection.id);
      const shown =
        connection.enabled &&
        (connection.state === "connected" || connection.state === "untested_version");
      if (!shown && !limits && !totals) continue;
      connections.push({ connectionId: connection.id, limits, today: totals ?? emptyTotals() });
    }
    return { day, connections, today };
  }

  dispose(): void {
    this.unsubscribe();
  }

  private publish(): void {
    try {
      this.deps.hub.live({ type: "usage.updated", summary: this.summary() });
    } catch (error) {
      this.deps.log.warn("usage.publish_failed", { message: String(error) });
    }
  }
}
