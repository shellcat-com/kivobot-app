import type { Scenario } from "../scenario";

export const question: Scenario = {
  name: "question",
  summary: "Asks two questions, one with a single choice and one with several.",
  async run(ctx) {
    await ctx.say("Two quick questions before I start.");
    const answers = await ctx.ask([
      {
        id: "color",
        text: "Which colour should the button be?",
        options: ["Teal", "Amber", "Rose"],
        multi: false,
      },
      {
        id: "sizes",
        text: "Which sizes do you need?",
        options: ["Small", "Medium", "Large"],
        multi: true,
      },
    ]);
    const color = answers.color?.join(", ") || "no colour";
    const sizes = answers.sizes?.join(", ") || "no sizes";
    await ctx.say(`Got it: a ${color.toLowerCase()} button in ${sizes.toLowerCase()}.`);
  },
};
