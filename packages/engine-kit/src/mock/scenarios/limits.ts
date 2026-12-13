import type { Scenario } from "../scenario";

/**
 * Reports usage limits the way Codex does: `/mock limits 62 31` says 62 % of the 5-hour window
 * and 31 % of the weekly one are used. `/mock limits state close` reports a state with no
 * figures, the way Claude Code does.
 */
export const limits: Scenario = {
  name: "limits",
  summary: "Reports usage limits, then replies.",
  async run(ctx) {
    const hour = 60 * 60 * 1000;
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    if (ctx.args[0] === "state") {
      const state = ctx.args[1] === "reached" ? "reached" : ctx.args[1] === "ok" ? "ok" : "close";
      ctx.emit({
        type: "limits",
        limits: { state, resetsAt: state === "ok" ? null : at(3 * hour), windows: [] },
      });
    } else {
      const percent = (value: string | undefined, fallback: number) => {
        const n = Number(value);
        return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : fallback;
      };
      const five = percent(ctx.args[0], 40);
      const week = percent(ctx.args[1], 20);
      const top = Math.max(five, week);
      const state = top >= 100 ? "reached" : top >= 80 ? "close" : "ok";
      ctx.emit({
        type: "limits",
        limits: {
          state,
          resetsAt: state === "ok" ? null : at(five >= week ? 2 * hour : 50 * hour),
          windows: [
            { windowMinutes: 300, usedPercent: five, resetsAt: at(2 * hour) },
            { windowMinutes: 10080, usedPercent: week, resetsAt: at(50 * hour) },
          ],
        },
      });
    }
    await ctx.sleep(100);
    await ctx.say(`${ctx.session.label} reported its usage limits.`);
    ctx.emit({ type: "usage", inputTokens: 1200, outputTokens: 300 });
  },
};
