import type { Scenario } from "../scenario";

export const crash: Scenario = {
  name: "crash",
  summary: "Starts a reply, then the engine process dies.",
  async run(ctx) {
    await ctx.say("Starting the job.");
    await ctx.sleep(300);
    ctx.crash(1);
  },
};
