import { CoreError } from "@kivobot/core/errors";
import { daemonPagesOf } from "../pages";
import { type HandlerMap, type RpcContext, RpcFailure } from "./types";
import { isOpenable } from "./workspace";

// pages.* (M2, T50): a page card's versions, an address on the pages origin for the frame,
// and Open in browser and Show in Finder. The rules are in `@kivobot/core/pages`; the files and
// the pages origin are in `../pages`.

function pages(ctx: RpcContext) {
  const found = daemonPagesOf(ctx.runtime);
  if (!found) throw new RpcFailure("not_implemented", "Pages are not available.");
  return found;
}

/** A CoreError becomes the RPC error of the same code. */
function guard<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof CoreError) throw new RpcFailure(error.code, error.message);
    throw error;
  }
}

export const handlers: HandlerMap = {
  "pages.get": (params, ctx) =>
    guard(() => {
      const { page, versions } = pages(ctx).service.get(params.pageId);
      return { page, versions };
    }),

  "pages.frameUrl": (params, ctx) =>
    guard(() => {
      const daemon = pages(ctx);
      const { record } = daemon.service.get(params.pageId);
      const { url, expiresAt } = daemon.frameUrl(record, params.version);
      return { url, expiresAt: new Date(expiresAt).toISOString() };
    }),

  "pages.open": async (params, ctx) => {
    const daemon = pages(ctx);
    if (daemon.platform !== "darwin") {
      throw new RpcFailure(
        "not_implemented",
        "Opening a page outside KivoBot works on a Mac only.",
      );
    }
    // What to open. The bot wrote the page, so "open" must never run one of its files:
    // - Show in Finder only selects the file.
    // - HTML and PDF open as an address on the pages origin, in a wrapper that keeps the page
    //   there. Never `open report.html`: that would run the file from disk, with the network.
    // - Markdown, CSV, and images open from the daemon's own copy of the version (mode 0600 in
    //   the data folder), which the bot cannot swap for a script or a link after the check.
    const plan = guard((): { args: string[] } | { copy: string } => {
      const { record } = daemon.service.get(params.pageId);
      if (params.target === "finder") {
        return { args: ["-R", daemon.fileFor(record, params.version)] };
      }
      if (record.kind === "html" || record.kind === "pdf") {
        return { args: [daemon.frameUrl(record, params.version).wrapperUrl] };
      }
      return { copy: daemon.copyFor(record, params.version) };
    });
    let args: string[];
    if ("args" in plan) {
      args = plan.args;
    } else {
      // As workspace.reveal does: only a type on the short list is opened, and not when the
      // file names its own app. Anything else is shown in Finder.
      const opens = isOpenable(plan.copy) && !(await daemon.ownApp(plan.copy));
      args = opens ? [plan.copy] : ["-R", plan.copy];
    }
    const code = await daemon.open(args);
    if (code !== 0) throw new RpcFailure("internal", "macOS could not open it.");
    return { ok: true };
  },
};
