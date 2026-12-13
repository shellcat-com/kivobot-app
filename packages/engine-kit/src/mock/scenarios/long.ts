import type { Scenario } from "../scenario";

const SENTENCES = [
  "Each bot keeps one queue, so its work happens in order.",
  "Different bots can work at the same time, up to the cap in Settings.",
  "Text streams in small pieces and is saved about once a second.",
  "A page reload asks for the saved text and then follows the live stream.",
  "If the daemon stops, the run is marked as interrupted and is never repeated.",
  "History lives in one SQLite file in the data folder.",
  "The web app holds nothing that the daemon cannot rebuild.",
  "Approvals and questions are cards that wait for you.",
];

/** About 1,000 words over about 25 seconds, so a test can reload in the middle. */
export function longText(parts = 12): string {
  const sections: string[] = [];
  for (let part = 1; part <= parts; part++) {
    const lines: string[] = [];
    for (let n = 0; n < 8; n++) lines.push(SENTENCES[(part + n) % SENTENCES.length] ?? "");
    sections.push(`## Part ${part}\n\n${lines.join(" ")}`);
  }
  return `This is a long reply for testing the stream.\n\n${sections.join("\n\n")}\n\nThat is the end of the long reply.`;
}

export const long: Scenario = {
  name: "long",
  summary: "A reply of about 1,000 words that streams for about 25 seconds.",
  async run(ctx) {
    await ctx.think("Planning a long answer in twelve parts.", { delayMs: 60 });
    await ctx.say(longText(), { chunk: 3, delayMs: 80 });
    ctx.emit({ type: "usage", inputTokens: 300, outputTokens: 1400 });
  },
};
