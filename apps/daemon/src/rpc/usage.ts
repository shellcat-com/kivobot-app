import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ProviderLimits, ProviderLimitsSchema } from "@kivobot/contracts";
import { historySince, type LimitsFile, usageHistory } from "@kivobot/core/usage";
import type { HandlerMap } from "./types";

// usage.summary (M2, T32): each provider's last limits and today's runs and tokens.
// usage.history (M2, T35): the last 30 days per day, per bot, and per provider.

/** Runs read for a history. Far more than one person's month of runs. */
const HISTORY_RUN_LIMIT = 100_000;

export const handlers: HandlerMap = {
  "usage.summary": (_params, ctx) => ctx.runtime.usage.summary(),
  "usage.history": (params, ctx) => {
    const now = ctx.runtime.clock.now();
    const days = params.days ?? 30;
    const runs = ctx.store.runs.listRecent({
      since: historySince(now, days),
      limit: HISTORY_RUN_LIMIT,
    });
    return usageHistory(runs, { now, timeZone: ctx.runtime.settings().timeZone, days });
  },
};

/**
 * The last limits of each connection, in `usage-limits.json` in the data folder. It holds only
 * what engines reported during runs: states, percentages, and reset times. An entry that does
 * not parse is dropped.
 */
export function limitsFile(dataDir: string): LimitsFile {
  const path = join(dataDir, "usage-limits.json");
  return {
    load() {
      if (!existsSync(path)) return {};
      const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
      if (typeof raw !== "object" || raw === null) return {};
      const out: Record<string, ProviderLimits> = {};
      for (const [id, value] of Object.entries(raw)) {
        const parsed = ProviderLimitsSchema.safeParse(value);
        if (parsed.success) out[id] = parsed.data;
      }
      return out;
    },
    save(limits) {
      const temp = `${path}.tmp`;
      writeFileSync(temp, `${JSON.stringify(limits, null, 2)}\n`, { mode: 0o600 });
      renameSync(temp, path);
    },
  };
}
