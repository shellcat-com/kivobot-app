import { skillsOf } from "@kivobot/core/skills";
import type { RpcContext } from "./types";
import { type HandlerMap, RpcFailure } from "./types";

// skills.* (M2, T43): the Skills pane lists, reads, writes, adds, and deletes skills in
// `<data>/skills/`. The library and its checks are in `@kivobot/core/skills`; `server.ts`
// opens it at start. `CoreError` becomes the RPC error of the same code.

function library(ctx: RpcContext) {
  const skills = skillsOf(ctx.runtime);
  if (!skills) throw new RpcFailure("internal", "The skill library is not open.");
  return skills;
}

export const handlers: HandlerMap = {
  "skills.list": (_params, ctx) => ({ skills: library(ctx).list() }),
  "skills.get": (params, ctx) => {
    const text = library(ctx).get(params.id);
    if (!text) throw new RpcFailure("not_found", "That skill was not found.");
    return { skill: text.skill, instructions: text.instructions };
  },
  "skills.save": (params, ctx) => library(ctx).save(params),
  "skills.import": (params, ctx) => library(ctx).import(params.files),
  "skills.delete": (params, ctx) => {
    library(ctx).delete(params.id);
    return { ok: true };
  },
};
