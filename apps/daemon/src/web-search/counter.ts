// The monthly count of searches with the user's key (T52b, ADR 0025). Tavily's free plan has
// 1,000 credits a month and a basic search costs one, so KivoBot stops at 1,000 and goes back
// to basic search until the next month starts. The count is KivoBot's own: searches made with
// the same key elsewhere are not in it. It lives in the store's meta table as
// `{"month":"2026-11","used":132}`, by the Mac's local calendar.

export const MONTHLY_LIMIT = 1_000;
export const COUNTER_KEY = "web_search_month";

export interface MetaStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/** "2026-11" for a time in November 2026, local time. */
export function monthOf(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

/** The first day of next month, as people say it: "1 December". */
export function nextMonthStart(now: Date): string {
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return `1 ${next.toLocaleDateString("en-US", { month: "long" })}`;
}

export class MonthlyCounter {
  constructor(
    private readonly meta: MetaStore,
    private readonly now: () => Date = () => new Date(),
    readonly limit: number = MONTHLY_LIMIT,
  ) {}

  /** Searches used this month. A new month starts at 0. */
  used(): number {
    let saved: { month?: unknown; used?: unknown } | null = null;
    try {
      saved = JSON.parse(this.meta.get(COUNTER_KEY) ?? "null");
    } catch {
      saved = null;
    }
    if (!saved || saved.month !== monthOf(this.now())) return 0;
    const used = Number(saved.used);
    return Number.isInteger(used) && used > 0 ? used : 0;
  }

  left(): number {
    return Math.max(0, this.limit - this.used());
  }

  /** Counts one search. */
  add(): void {
    const used = this.used() + 1;
    this.meta.set(COUNTER_KEY, JSON.stringify({ month: monthOf(this.now()), used }));
  }

  /** The plain line for a month with no searches left. */
  limitMessage(): string {
    return `This month's ${this.limit.toLocaleString("en-US")} free searches are used up. Full web search comes back on ${nextMonthStart(this.now())}.`;
  }
}
