import type { Clock, Logger, TimerId } from "@kivobot/core/ports";

// The daily check (T51): reads the newest versions, never installs. With the setting on, the
// first check comes 2 minutes after start when the last one is over 24 hours old, else when it
// turns 24 hours old. Then every 24 hours. A check the user starts counts too.

export const DAY_MS = 24 * 60 * 60 * 1000;
export const FIRST_CHECK_MS = 2 * 60 * 1000;

export interface DailyCheckDeps {
  clock: Clock;
  enabled(): boolean;
  /** When the newest versions were last read, in ms. null: never. */
  lastCheck(): number | null;
  /** Reads the newest versions. It must never start a process. */
  check(): Promise<unknown>;
  log: Logger;
}

export class DailyCheck {
  private timer: TimerId | null = null;
  private stopped = true;

  constructor(private readonly deps: DailyCheckDeps) {}

  start(): void {
    this.stopped = false;
    this.schedule(FIRST_CHECK_MS);
  }

  stop(): void {
    this.stopped = true;
    this.clear();
  }

  /**
   * Works out the next time again, such as after the setting changed or a check ran. The
   * wait is at least `minimum`.
   */
  schedule(minimum = FIRST_CHECK_MS): void {
    this.clear();
    if (this.stopped || !this.deps.enabled()) return;
    const now = this.deps.clock.now();
    const last = this.deps.lastCheck();
    const due = last === null ? now : last + DAY_MS;
    this.timer = this.deps.clock.setTimeout(() => this.fire(), Math.max(minimum, due - now));
  }

  private fire(): void {
    this.timer = null;
    void this.deps
      .check()
      .catch((error) => this.deps.log.warn("updates.daily_failed", { message: String(error) }))
      // The next one in 24 hours, after a failed check too, so it never loops.
      .finally(() => {
        if (this.timer === null) this.schedule(DAY_MS);
      });
  }

  private clear(): void {
    if (this.timer !== null) this.deps.clock.clearTimeout(this.timer);
    this.timer = null;
  }
}
