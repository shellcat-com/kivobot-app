import { FakeClock } from "../clock";

/**
 * A fake clock that can also sleep: time moves and no timer runs until it wakes. A Mac that
 * sleeps through a routine's time looks like that to the scheduler.
 */
export class SleepClock extends FakeClock {
  /** Moves time by `ms` (negative moves it back) without running a timer. */
  jump(ms: number): void {
    (this as unknown as { time: number }).time += ms;
  }

  /** Sleeps for `ms`. Every timer that came due runs once, at wake. */
  sleep(ms: number): void {
    this.jump(ms);
    this.advance(0);
  }
}
