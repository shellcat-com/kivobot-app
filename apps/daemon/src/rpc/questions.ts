import type { HandlerMap } from "./types";

// questions.answer: the user's answers. The first answer wins (master plan 4.20).

export const handlers: HandlerMap = {
  "questions.answer": (params, ctx) =>
    ctx.runtime.orchestrator.answerQuestion(params.id, params.answers, "user"),
};
