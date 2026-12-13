import { pageMime } from "@kivobot/core/pages";
import type { Hono } from "hono";
import { type DaemonPages, readNoFollow } from "../pages";
import type { LocalAuth } from "./auth";
import { launchRequestOk } from "./launch-link";

// The pages routes on the daemon's own origin (M2, T50).
//
// GET  /pages/:botId/:pageId/:version  one version of a Markdown, CSV, or image page, with
//                                      the session cookie (as attachments are). HTML and PDF
//                                      come from the pages origin instead. `?head=1` gives
//                                      the first 16 KB of a text page, for the card's preview.
// POST /pages/origin                   the pages origin's address, for `main.ts --reuse`.
//                                      Needs the launch secret and no Origin header.

const SHOWN_HERE = new Set(["markdown", "csv", "image"]);
/** What `?head=1` sends of a Markdown or CSV page: enough for a few lines or rows. */
export const PREVIEW_BYTES = 16 * 1024;

export interface PageRouteOptions {
  pages: () => DaemonPages | null;
  auth: () => LocalAuth | null;
  /** The secret of `POST /auth/launch-link`. */
  launchSecret: string;
}

export function mountPageRoutes(app: Hono, options: PageRouteOptions): void {
  app.get("/pages/:botId/:pageId/:version", (c) => {
    if (options.auth()?.sessionOk(c.req.raw) !== true) {
      return c.json({ ok: false, problem: "unauthorized" }, 401);
    }
    const pages = options.pages();
    const record = pages?.service.record(c.req.param("pageId"));
    if (!pages || !record || record.botId !== c.req.param("botId")) {
      return c.text("Not found", 404);
    }
    if (!SHOWN_HERE.has(record.kind)) return c.text("Not found", 404);
    const raw = c.req.param("version");
    const number = /^[1-9]\d{0,6}$/.test(raw) ? Number(raw) : Number.NaN;
    const version = record.versions.find((v) => v.version === number);
    if (!version) return c.text("Not found", 404);
    let data: Uint8Array<ArrayBuffer>;
    try {
      data = readNoFollow(pages.service.versionPath(record, version));
    } catch {
      return c.text("Not found", 404);
    }
    if (c.req.query("head") === "1" && record.kind !== "image" && data.length > PREVIEW_BYTES) {
      data = data.slice(0, PREVIEW_BYTES);
    }
    return new Response(data, {
      headers: {
        "content-type": pageMime(record.kind, record.fileName),
        "content-length": String(data.length),
        "content-security-policy": "default-src 'none'; sandbox",
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  });

  app.post("/pages/origin", (c) => {
    if (!launchRequestOk(c.req.raw, options.launchSecret)) return c.json({ ok: false }, 403);
    const origin = options.pages()?.origin.origin;
    if (!origin) return c.json({ ok: false }, 404);
    return c.json({ ok: true, origin });
  });
}
