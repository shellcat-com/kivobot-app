import { ATTACHMENT_LIMITS } from "@kivobot/contracts";
import type { Logger } from "@kivobot/core/ports";
import { hostSystem, revealCommand } from "@kivobot/engine-kit/platform";
import type { Hono } from "hono";
import {
  AttachmentError,
  type AttachmentFiles,
  type AttachmentProblem,
  SCREEN_SETTINGS_URL,
} from "../attachments";
import type { LocalAuth } from "./auth";

// The attachment routes (T37). Every one needs the session cookie. The ones that change
// something also need the daemon's own Origin, so another site cannot post to them.
//
// POST   /attachments/upload             form fields botId and file: one file, up to 20 MB
// GET    /attachments/:botId/:id         the stored copy (?download=1 to save it)
// DELETE /attachments/:botId/:id         an upload that was not sent, when its chip is removed
// POST   /attachments/:botId/:id/reveal  shows the stored copy in Finder (macOS), File
//                                        Explorer (Windows) or its folder (Linux)
// POST   /attachments/screen-settings    opens System Settings at Screen Recording (macOS)

/**
 * The largest upload request: one file of 20 MB plus the form around it. A request must say
 * its length up front, so nothing larger is ever read.
 */
export const UPLOAD_MAX_REQUEST_BYTES = ATTACHMENT_LIMITS.fileBytes + 1024 * 1024;

const STATUS: Record<AttachmentProblem, 400 | 404 | 409 | 413> = {
  too_big: 413,
  too_many: 400,
  wrong_type: 400,
  not_found: 404,
  sent: 409,
};

export interface AttachmentRouteOptions {
  files: AttachmentFiles;
  /** The Mac page's auth, or the phone listener's (T54). */
  auth: () => Pick<LocalAuth, "sessionOk" | "originOk"> | null;
  /**
   * The phone listener's extra rules (T54). Left out on the Mac's own listener. `reads` and
   * `writes` say whether this phone may see or change attachments, and `message` is what a
   * refused phone is told. `upload` counts an upload of that size for the phone, or names
   * why it is refused: too many in a minute ("rate") or too much in a day ("quota").
   */
  guard?: {
    message: string;
    reads(req: Request): boolean;
    writes(req: Request): boolean;
    upload(req: Request, bytes: number): "rate" | "quota" | null;
  };
  /** True when the bot exists. */
  botExists(botId: string): boolean;
  log: Logger;
  platform?: string;
  /** Runs `open`. Default: Bun.spawn. */
  open?(args: string[]): Promise<number>;
  /** Runs a whole command off a Mac (Reveal). Resolves to its exit code, or null. */
  run?(argv: string[]): Promise<number | null>;
}

export function mountAttachmentRoutes(app: Hono, options: AttachmentRouteOptions): void {
  const platform = options.platform ?? process.platform;
  const open = options.open ?? spawnOpen;
  const signedIn = (req: Request) => options.auth()?.sessionOk(req) === true;
  const sameSite = (req: Request) => signedIn(req) && options.auth()?.originOk(req) === true;
  const problem = (error: unknown) => {
    if (error instanceof AttachmentError) {
      return Response.json(
        { ok: false, problem: error.problem, message: error.message },
        { status: STATUS[error.problem] },
      );
    }
    options.log.error("attachments.failed", { message: String(error) });
    return Response.json(
      { ok: false, problem: "internal", message: "Could not save the file." },
      { status: 500 },
    );
  };
  const refused = () => Response.json({ ok: false, problem: "unauthorized" }, { status: 401 });
  const guard = options.guard;
  /** Signed in, but this phone may not. An upload's body is not read, so the connection closes. */
  const notAllowed = () =>
    Response.json(
      { ok: false, problem: "unauthorized", message: guard?.message ?? "" },
      { status: 403, headers: { connection: "close" } },
    );
  const UPLOAD_REFUSALS = {
    rate: "Too many uploads. Try again in a minute.",
    quota: "This phone has uploaded 200 MB today. Try again tomorrow.",
  };

  app.post("/attachments/upload", async (c) => {
    if (!sameSite(c.req.raw)) return refused();
    if (guard && !guard.writes(c.req.raw)) return notAllowed();
    // A body of unknown length (chunked) could be any size, so it is refused before reading.
    const declared = c.req.header("content-length");
    const length = declared === undefined ? Number.NaN : Number(declared);
    // The body is not read, so the connection closes: it cannot carry another request.
    if (c.req.header("transfer-encoding") !== undefined || !Number.isSafeInteger(length)) {
      c.header("connection", "close");
      return c.json(
        { ok: false, problem: "length_required", message: "The upload must say its size." },
        411,
      );
    }
    if (length > UPLOAD_MAX_REQUEST_BYTES) {
      const refused = problem(new AttachmentError("too_big", "The file is larger than 20 MB."));
      refused.headers.set("connection", "close");
      return refused;
    }
    // Counted at the size the request declares, before any of the body is read.
    const over = guard ? guard.upload(c.req.raw, length) : null;
    if (over !== null) {
      return Response.json(
        { ok: false, problem: over, message: UPLOAD_REFUSALS[over] },
        { status: 429, headers: { connection: "close" } },
      );
    }
    try {
      const form = await c.req.formData();
      const botId = form.get("botId");
      const file = form.get("file");
      if (typeof botId !== "string" || !options.botExists(botId)) {
        throw new AttachmentError("not_found", "No such bot.");
      }
      if (!(file instanceof File)) throw new AttachmentError("wrong_type", "No file was sent.");
      if (file.size > ATTACHMENT_LIMITS.fileBytes) {
        throw new AttachmentError("too_big", "The file is larger than 20 MB.");
      }
      const attachment = options.files.save({
        botId,
        name: file.name,
        mime: file.type,
        data: new Uint8Array(await file.arrayBuffer()),
      });
      options.log.info("attachments.saved", { kind: attachment.kind, bytes: attachment.bytes });
      return c.json({ ok: true, attachment });
    } catch (error) {
      return problem(error);
    }
  });

  app.post("/attachments/screen-settings", async (c) => {
    if (!sameSite(c.req.raw)) return refused();
    if (platform !== "darwin") return c.json({ ok: false }, 404);
    const code = await open([SCREEN_SETTINGS_URL]);
    return c.json({ ok: code === 0 });
  });

  app.get("/attachments/:botId/:id", (c) => {
    if (!signedIn(c.req.raw)) return refused();
    if (guard && !guard.reads(c.req.raw)) return notAllowed();
    const found = options.files.get(c.req.param("botId"), c.req.param("id"));
    if (!found) return c.text("Not found", 404);
    const { attachment } = found;
    const download = c.req.query("download") === "1" || attachment.kind === "file";
    const headers: Record<string, string> = {
      "content-type": attachment.kind === "image" ? attachment.mime : "application/octet-stream",
      "content-length": String(attachment.bytes),
      // A sent attachment's bytes never change. An unsent upload may be removed soon, so it
      // is kept only briefly. Either way, only this browser session may read it.
      "cache-control": found.sent ? "private, max-age=31536000, immutable" : "private, max-age=300",
      "content-security-policy": "default-src 'none'; sandbox",
    };
    if (download) headers["content-disposition"] = contentDisposition(attachment.name);
    return new Response(Bun.file(found.file), { headers });
  });

  app.delete("/attachments/:botId/:id", (c) => {
    if (!sameSite(c.req.raw)) return refused();
    if (guard && !guard.writes(c.req.raw)) return notAllowed();
    try {
      options.files.remove(c.req.param("botId"), c.req.param("id"));
      return c.json({ ok: true });
    } catch (error) {
      return problem(error);
    }
  });

  app.post("/attachments/:botId/:id/reveal", async (c) => {
    if (!sameSite(c.req.raw)) return refused();
    const found = options.files.get(c.req.param("botId"), c.req.param("id"));
    if (!found) return c.text("Not found", 404);
    const system = hostSystem(platform);
    if (system === "mac") {
      const code = await open(["-R", found.file]);
      return c.json({ ok: code === 0 });
    }
    // File Explorer or the Linux file manager (T55, untested). The page shows Reveal only on
    // a Mac for now.
    const command = revealCommand(found.file, system);
    const code = await (options.run ?? spawnArgv)(command.argv);
    return c.json({ ok: command.exitCodeMeaningful ? code === 0 : code !== null });
  });
}

/** `attachment; filename="…"; filename*=UTF-8''…`, safe for any name. */
export function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

async function spawnOpen(args: string[]): Promise<number> {
  const proc = Bun.spawn(["/usr/bin/open", ...args], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  return proc.exited;
}

async function spawnArgv(argv: string[]): Promise<number | null> {
  try {
    const proc = Bun.spawn(argv, { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    return await proc.exited;
  } catch {
    // The program is not on this system.
    return null;
  }
}
