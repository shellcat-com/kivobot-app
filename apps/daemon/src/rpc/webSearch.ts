import { type WebSearchService, webSearchServiceOf } from "../web-search";
import { type HandlerMap, type RpcContext, RpcFailure } from "./types";

// webSearch.* (T52b): Settings → Web search. The key goes in and never comes back out: status
// says only whether one is saved.

function serviceOf(ctx: RpcContext): WebSearchService {
  const service = webSearchServiceOf(ctx.runtime);
  if (!service) throw new RpcFailure("not_implemented", "Web search is not available yet.");
  return service;
}

export const handlers: HandlerMap = {
  "webSearch.status": (_p, ctx) => serviceOf(ctx).status(),
  "webSearch.setKey": (p, ctx) => {
    const service = serviceOf(ctx);
    try {
      service.setKey(p.key);
    } catch (error) {
      // The reasons from the key store are plain and never hold the key.
      throw new RpcFailure(
        "invalid",
        error instanceof Error ? error.message : "Could not save the key.",
      );
    }
    return { ok: true };
  },
  "webSearch.test": (_p, ctx) => serviceOf(ctx).test(),
};
