import type { Attachment } from "@kivobot/contracts";
import { chatHistory, resendDecidedCards } from "@kivobot/core/chat";
import { groupsOf } from "@kivobot/core/groups";
import { helpersOf } from "@kivobot/core/helpers";
import { toRun } from "@kivobot/core/ports";
import { sharesOf } from "@kivobot/core/shares";
import { AttachmentError, attachmentsOf } from "../attachments";
import { withoutCleared } from "./data";
import { type HandlerMap, type RpcContext, RpcFailure } from "./types";

// chat.*: history, send, stop, and read state. chat.handOff and chat.export are in handoff.ts.

export const handlers: HandlerMap = {
  "chat.history": (params, ctx) => {
    // Save the text so far of a streaming reply first, so the page holds it exactly and
    // the live deltas that follow continue from it.
    ctx.runtime.orchestrator.flushStreaming(params.botId);
    // A chat cleared in the last 10 seconds stays out until Undo or the delete (T35).
    const page = withoutCleared(ctx.runtime, params.botId, chatHistory(ctx.store, params));
    // A page that reloaded holds only the cards that still wait. Send the answered ones of
    // this page again, so the chat can show each card with its decision.
    ctx.runtime.hub.commit((emit) => resendDecidedCards(ctx.store, emit, page.items));
    return page;
  },
  "chat.send": async (params, ctx) => {
    if (params.groupId !== undefined) {
      // A group chat (T41): to the members the message names, or to the lead.
      const { item, run } = groupsOf(ctx.runtime).service.send({
        groupId: params.groupId,
        text: params.text,
        clientId: params.clientId,
        ...(params.mentions ? { mentions: params.mentions } : {}),
      });
      return { item, run: toRun(run) };
    }
    const botId = params.botId;
    if (botId === undefined) throw new RpcFailure("invalid", "Pick a bot or a group.");
    const ids = params.attachments ?? [];
    if (params.once && ids.length > 0) {
      throw new RpcFailure(
        "invalid",
        "Ask once sends text only. Remove the attachments, or send the message to the bot.",
      );
    }
    if (params.once) {
      // "Ask once" from the model picker (T33): a one-off helper, the bot stays put.
      const helpers = helpersOf(ctx.runtime);
      if (!helpers) throw new RpcFailure("not_implemented", "Helpers are not available yet.");
      const { item, run } = await helpers.askOnce({
        botId,
        text: params.text,
        clientId: params.clientId,
        connectionId: params.once.connectionId,
        model: params.once.model,
        effort: params.once.effort,
        costAllowed: params.once.costAllowed,
      });
      return { item, run: toRun(run) };
    }
    const attachments = resolveAttachments(ctx, botId, ids);
    const { item, run } = ctx.runtime.orchestrator.send({
      botId,
      text: params.text,
      clientId: params.clientId,
      ...(params.sendNow ? { sendNow: true } : {}),
      ...(attachments.length > 0 ? { attachments } : {}),
    });
    if (ids.length > 0) attachmentsOf(ctx.runtime)?.files.markSent(botId, ids);
    // A mention lets the bot read that bot's chat for 24 hours (master plan 4.18).
    if (params.mentions?.length) sharesOf(ctx.runtime).service.mention(run, params.mentions);
    return { item, run: toRun(run) };
  },
  "chat.stop": (params, ctx) => {
    ctx.runtime.orchestrator.stopBot(params.botId);
    // Stop also reaches the bot's "Ask once" helpers (T33), which have no run of the bot's.
    helpersOf(ctx.runtime)?.stopOnce(params.botId);
    return { ok: true };
  },
  "chat.markRead": (params, ctx) => {
    ctx.runtime.bots.markRead(params.botId, params.read ?? true);
    return { ok: true };
  },
};

/** The stored attachments a message names (T37). Ids only; each must be this bot's. */
function resolveAttachments(ctx: RpcContext, botId: string, ids: string[]): Attachment[] {
  if (ids.length === 0) return [];
  const files = attachmentsOf(ctx.runtime)?.files;
  if (!files) throw new RpcFailure("not_implemented", "Attachments are not available yet.");
  if (!ctx.store.bots.get(botId)) throw new RpcFailure("not_found", "That bot is gone.");
  try {
    return files.resolve(botId, ids);
  } catch (error) {
    if (error instanceof AttachmentError) {
      throw new RpcFailure(error.problem === "not_found" ? "not_found" : "invalid", error.message);
    }
    throw error;
  }
}
