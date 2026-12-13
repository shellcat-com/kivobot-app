import { type AppEvent, AppEventSchema, type LiveEvent } from "@kivobot/contracts";
import type { Clock, CoreStore, Logger, StoredEvent } from "../ports";

/** The event log keeps the newest 50,000 rows (master plan 6.7). */
export const EVENT_LOG_KEEP = 50_000;
/** `app.subscribe` refuses to replay more than this many events (master plan 6.2). */
export const MAX_REPLAY = 5_000;

export interface EventListener {
  /** A stored event, after the transaction that wrote it has committed. */
  event?(seq: number, event: AppEvent): void;
  /** A live event. Not stored. */
  live?(event: LiveEvent): void;
}

export type Emit = (event: AppEvent) => void;

/**
 * Stores app events in order and sends them to listeners. A change and its events are
 * written in one transaction, and listeners hear about them only after it commits.
 */
export class EventHub {
  private listeners = new Set<EventListener>();
  private depth = 0;
  private pending: Array<{ seq: number; event: AppEvent }> = [];
  private pendingLive: LiveEvent[] = [];
  private sinceTrim = 0;

  constructor(
    private readonly store: CoreStore,
    private readonly clock: Clock,
    private readonly log: Logger,
  ) {}

  /** Runs `fn` in one transaction. Events passed to `emit` are stored with it. */
  commit<T>(fn: (emit: Emit) => T): T {
    this.depth++;
    let result: T;
    const mark = this.pending.length;
    try {
      result = this.store.tx(() =>
        fn((event) => {
          const parsed = AppEventSchema.parse(event);
          const seq = this.store.events.append(parsed, new Date(this.clock.now()).toISOString());
          this.pending.push({ seq, event: parsed });
        }),
      );
    } catch (error) {
      this.pending.length = mark;
      this.depth--;
      if (this.depth === 0) this.pendingLive = [];
      throw error;
    }
    this.depth--;
    if (this.depth === 0) this.flush();
    return result;
  }

  /**
   * Sends a live event. Inside `commit` it waits until the stored events of that commit
   * have gone out, so a client never hears about a change before the change itself.
   */
  live(event: LiveEvent): void {
    if (this.depth > 0) {
      this.pendingLive.push(event);
      return;
    }
    this.sendLive(event);
  }

  private sendLive(event: LiveEvent): void {
    for (const listener of this.listeners) {
      try {
        listener.live?.(event);
      } catch (error) {
        this.log.error("events.listener_failed", { message: String(error) });
      }
    }
  }

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  lastSeq(): number {
    return this.store.events.lastSeq();
  }

  /**
   * The stored events after `sinceSeq`, or "resync" when the client is too far behind,
   * when some of them were trimmed, or when it names a seq this log never had.
   */
  replay(sinceSeq: number): StoredEvent[] | "resync" {
    const last = this.store.events.lastSeq();
    if (sinceSeq > last) return "resync";
    if (last - sinceSeq > MAX_REPLAY) return "resync";
    if (sinceSeq === last) return [];
    const first = this.store.events.firstSeq();
    if (first === null || first > sinceSeq + 1) return "resync";
    return this.store.events.since(sinceSeq, MAX_REPLAY);
  }

  private flush(): void {
    const ready = this.pending;
    const live = this.pendingLive;
    this.pending = [];
    this.pendingLive = [];
    for (const { seq, event } of ready) {
      for (const listener of this.listeners) {
        try {
          listener.event?.(seq, event);
        } catch (error) {
          this.log.error("events.listener_failed", { message: String(error) });
        }
      }
    }
    for (const event of live) this.sendLive(event);
    this.sinceTrim += ready.length;
    if (this.sinceTrim >= 1_000) {
      this.sinceTrim = 0;
      this.store.events.trim(EVENT_LOG_KEEP);
    }
  }
}
