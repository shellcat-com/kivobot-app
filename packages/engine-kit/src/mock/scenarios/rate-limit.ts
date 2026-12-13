import type { Scenario } from "../scenario";

export const rateLimit: Scenario = {
  name: "rate_limit",
  summary: "Hits a usage limit and stops.",
  async run(ctx) {
    await ctx.sleep(200);
    const resetsAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    ctx.emit({
      type: "rate_limit",
      message: `${ctx.session.label} usage limit reached.`,
      resetsAt,
    });
    ctx.fail("rate_limited", `${ctx.session.label} usage limit reached. It resets in one hour.`);
  },
};
