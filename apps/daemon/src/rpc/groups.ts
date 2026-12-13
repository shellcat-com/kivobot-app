import { resendDecidedCards } from "@kivobot/core/chat";
import { exportGroup, groupsOf } from "@kivobot/core/groups";
import type { HandlerMap } from "./types";

// groups.* (M2, T41): group chats. A message to a group goes through chat.send with a
// `groupId` (rpc/chat.ts), and a hand-off from one through chat.handOff (rpc/handoff.ts).

export const handlers: HandlerMap = {
  "groups.list": (_params, ctx) => ({ groups: groupsOf(ctx.runtime).service.list() }),
  "groups.create": (params, ctx) => groupsOf(ctx.runtime).service.create(params),
  "groups.update": (params, ctx) => groupsOf(ctx.runtime).service.update(params),
  "groups.delete": async (params, ctx) => {
    await groupsOf(ctx.runtime).service.delete(params.id);
    return { ok: true };
  },
  "groups.history": (params, ctx) => {
    const service = groupsOf(ctx.runtime).service;
    const group = service.get(params.groupId);
    // Save the text so far of each member's streaming reply first, as chat.history does.
    for (const botId of group.memberIds) ctx.runtime.orchestrator.flushStreaming(botId);
    const page = service.history(params);
    // The answered cards of this page, so the group shows each with its decision.
    ctx.runtime.hub.commit((emit) => resendDecidedCards(ctx.store, emit, page.items));
    return page;
  },
  "groups.stop": (params, ctx) => ({ stopped: groupsOf(ctx.runtime).service.stop(params.groupId) }),
  "groups.markRead": (params, ctx) => {
    groupsOf(ctx.runtime).service.markRead(params.groupId, params.read ?? true);
    return { ok: true };
  },
  "groups.export": (params, ctx) => ({
    markdown: exportGroup(ctx.store, params.groupId, params.part, ctx.runtime.settings().timeZone),
  }),
};
