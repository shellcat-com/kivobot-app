import type { Scenario } from "../scenario";
import { attachmentsLine } from "./attachments";

export const hello: Scenario = {
  name: "hello",
  summary: "A short streamed reply.",
  async run(ctx) {
    const asked = ctx.text.replace(/\/mock\s+hello/i, "").trim();
    const wrote = asked.length > 0 ? ` You wrote: "${asked.slice(0, 200)}".` : "";
    const attached = attachmentsLine(ctx.attachments);
    const echo = attached ? `${wrote} You sent ${attached}` : wrote;
    await ctx.say(
      `Hello. This is ${ctx.session.label}, the mock engine. I reply with text that streams in small pieces.${echo}`,
    );
    ctx.emit({ type: "usage", inputTokens: 120, outputTokens: 40 });
  },
};
