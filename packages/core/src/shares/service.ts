import type { Bot, ShareGrant, ShareReason } from "@kivobot/contracts";
import { CoreError, notFound } from "../errors";
import type { Emit, EventHub } from "../events";
import { newId } from "../ids";
import type { Clock, CoreStore, Logger, RunRecord, ShareGrantRecord, TimerId } from "../ports";
import type { ContextProvider, Orchestrator } from "../runs";

// Share grants (master plan 4.18): bot A may read bot B's chat until a set time. A hand-off
// and a mention each make one. `chat_read` asks `canRead` before it reads anything. A grant
// covers one chat, the source bot's, and nothing else: not its memory file, not another chat.

/** A mention lets the bot read the mentioned bot's chat for 24 hours (master plan 4.18). */
export const MENTION_GRANT_MS = 24 * 60 * 60 * 1000;
/**
 * A hand-off lets the target read the source's chat for this long. The plan does not name a
 * time for a hand-off, so it uses the mention's 24 hours until the lead decides otherwise.
 */
export const HANDOFF_GRANT_MS = 24 * 60 * 60 * 1000;
/** A timer never waits longer than this before it looks again (setTimeout's limit is ~24 days). */
const MAX_TIMER_MS = 24 * 60 * 60 * 1000;

export interface ShareServiceDeps {
  store: CoreStore;
  hub: EventHub;
  clock: Clock;
  orchestrator: Orchestrator;
  log: Logger;
}

export class ShareService {
  private readonly timers = new Map<string, TimerId>();
  /** The run of a message that mentioned bots, to the ids of those bots. Read by the context line. */
  private readonly mentioned = new Map<string, string[]>();
  private started = false;

  constructor(private readonly deps: ShareServiceDeps) {}

  /**
   * Lets `readerBotId` read `sourceBotId`'s chat until `expiresAt`. When the same reader already
   * holds a live grant on the same chat for the same reason, that grant is kept and runs to the
   * later of the two times, so the list in the details panel shows one row per pair.
   */
  grant(
    readerBotId: string,
    sourceBotId: string,
    reason: ShareReason,
    expiresAt: number,
  ): ShareGrant {
    const { store, hub, clock } = this.deps;
    if (readerBotId === sourceBotId) {
      throw new CoreError("invalid", "A bot already reads its own chat.");
    }
    if (!store.bots.get(readerBotId)) throw notFound("That bot");
    if (!store.bots.get(sourceBotId)) throw notFound("That bot");
    const now = clock.now();
    if (expiresAt <= now) throw new CoreError("invalid", "A share must end in the future.");
    const existing = this.live(readerBotId, sourceBotId, now).find((g) => g.reason === reason);
    const record: ShareGrantRecord = existing
      ? { ...existing, expiresAt: iso(Math.max(Date.parse(existing.expiresAt), expiresAt)) }
      : {
          id: newId(now),
          readerBotId,
          sourceBotId,
          reason,
          expiresAt: iso(expiresAt),
          createdAt: iso(now),
          endedAt: null,
        };
    hub.commit((emit) => {
      if (existing) store.shareGrants.update(record);
      else store.shareGrants.insert(record);
      emit({ type: "share.updated", grant: toGrant(record), ended: false });
    });
    store.auditLog.append({
      at: iso(now),
      action: existing ? "share.extended" : "share.granted",
      botId: readerBotId,
      detail: { grantId: record.id, sourceBotId, reason },
    });
    this.arm(record);
    return toGrant(record);
  }

  /** True when the reader holds a grant on the source's chat that has not ended. */
  canRead(readerBotId: string, sourceBotId: string): boolean {
    if (readerBotId === sourceBotId) return false;
    return this.live(readerBotId, sourceBotId, this.deps.clock.now()).length > 0;
  }

  /** The grants that have not ended where the bot reads or is read, newest first. */
  list(botId: string): ShareGrant[] {
    const { store, clock } = this.deps;
    if (!store.bots.get(botId)) throw notFound("That bot");
    const now = clock.now();
    return store.shareGrants
      .listForBot(botId)
      .filter((g) => isLive(g, now))
      .map(toGrant);
  }

  /** The user ends a grant early. Ending one that already ended does nothing. */
  revoke(id: string): void {
    const { store, clock } = this.deps;
    const record = store.shareGrants.get(id);
    if (!record) throw notFound("That share");
    const now = clock.now();
    if (!isLive(record, now)) return;
    this.end(record, now);
    store.auditLog.append({
      at: iso(now),
      action: "share.revoked",
      botId: record.readerBotId,
      detail: { grantId: record.id, sourceBotId: record.sourceBotId },
    });
  }

  /**
   * `chat.send` with `mentions`: a 24-hour grant on each mentioned bot's chat, and one line in
   * the context of that message's run. Unknown ids and the bot itself are left out.
   */
  mention(run: Pick<RunRecord, "id" | "botId">, botIds: readonly string[]): ShareGrant[] {
    const { store, clock } = this.deps;
    const ids = [...new Set(botIds)].filter((id) => id !== run.botId && store.bots.get(id));
    if (ids.length === 0) return [];
    const until = clock.now() + MENTION_GRANT_MS;
    const grants = ids.map((id) => this.grant(run.botId, id, "mention", until));
    this.mentioned.set(run.id, ids);
    void this.deps.orchestrator.whenEnded(run.id).then(() => this.mentioned.delete(run.id));
    return grants;
  }

  /** For `Orchestrator.addContextProvider`: the run of a message with mentions says so. */
  readonly contextProvider: ContextProvider = (run) => {
    const ids = this.mentioned.get(run.id);
    if (!ids) return null;
    const names = ids
      .map((id) => this.deps.store.bots.get(id))
      .filter((b): b is Bot => b !== null)
      .map((b) => b.name);
    if (names.length === 0) return null;
    return {
      lines: [
        `The user pointed you at ${listOf(names)} with @ in this message. You may read ${names.length === 1 ? "that bot's chat" : "those bots' chats"} with chat_read for the next 24 hours.`,
      ],
    };
  };

  /** Arms a timer for every grant that has not ended, and ends the ones whose time passed. */
  start(): void {
    if (this.started) return;
    this.started = true;
    const { store, clock } = this.deps;
    const now = clock.now();
    const seen = new Set<string>();
    for (const bot of store.bots.list()) {
      for (const grant of store.shareGrants.listForBot(bot.id)) {
        if (seen.has(grant.id) || grant.endedAt !== null) continue;
        seen.add(grant.id);
        if (Date.parse(grant.expiresAt) <= now) this.end(grant, Date.parse(grant.expiresAt));
        else this.arm(grant);
      }
    }
  }

  stop(): void {
    this.started = false;
    for (const timer of this.timers.values()) this.deps.clock.clearTimeout(timer);
    this.timers.clear();
  }

  // ---- inside ----

  private live(readerBotId: string, sourceBotId: string, now: number): ShareGrantRecord[] {
    return this.deps.store.shareGrants
      .listForBot(readerBotId)
      .filter((g) => g.readerBotId === readerBotId && g.sourceBotId === sourceBotId)
      .filter((g) => isLive(g, now));
  }

  /** A timer that ends the grant at its time. A grant that was extended is armed again. */
  private arm(record: ShareGrantRecord): void {
    const { clock } = this.deps;
    const previous = this.timers.get(record.id);
    if (previous !== undefined) clock.clearTimeout(previous);
    const wait = Math.min(Date.parse(record.expiresAt) - clock.now(), MAX_TIMER_MS);
    const timer = clock.setTimeout(
      () => {
        this.timers.delete(record.id);
        const current = this.deps.store.shareGrants.get(record.id);
        if (!current || current.endedAt !== null) return;
        const now = clock.now();
        if (Date.parse(current.expiresAt) > now) this.arm(current);
        else this.end(current, Date.parse(current.expiresAt));
      },
      Math.max(0, wait),
    );
    this.timers.set(record.id, timer);
  }

  /**
   * Marks the grant ended at `at` and sends `share.updated`. A grant that ran out has `endedAt`
   * equal to its `expiresAt`; one the user ended has the earlier time.
   */
  private end(record: ShareGrantRecord, at: number): void {
    const { store, hub, clock } = this.deps;
    const timer = this.timers.get(record.id);
    if (timer !== undefined) clock.clearTimeout(timer);
    this.timers.delete(record.id);
    const ended: ShareGrantRecord = { ...record, endedAt: iso(at) };
    hub.commit((emit: Emit) => {
      store.shareGrants.update(ended);
      emit({ type: "share.updated", grant: toGrant(ended), ended: true });
    });
  }
}

function isLive(grant: ShareGrantRecord, now: number): boolean {
  return grant.endedAt === null && Date.parse(grant.expiresAt) > now;
}

export function toGrant(record: ShareGrantRecord): ShareGrant {
  const { createdAt: _c, endedAt: _e, ...grant } = record;
  return grant;
}

function listOf(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}
