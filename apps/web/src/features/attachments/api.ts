import { ATTACHMENT_LIMITS, type Attachment } from "@kivobot/contracts";
import { t } from "../../copy/en";

// The daemon's attachment routes (T37). Same origin as the page, so the session cookie goes
// with each request. The daemon checks it, and the Origin on every change.

/** Why a file was not attached. `other` carries the reason in words. */
export type AttachProblem =
  | "too_big"
  | "too_many"
  | "wrong_type"
  | "folder"
  | "not_found"
  | "other";

export class AttachError extends Error {
  constructor(
    readonly problem: AttachProblem,
    message: string,
  ) {
    super(message);
    this.name = "AttachError";
  }
}

/** The address of an attachment's stored copy. `download` asks the browser to save it. */
export function attachmentUrl(botId: string, id: string, download = false): string {
  return `/attachments/${encodeURIComponent(botId)}/${encodeURIComponent(id)}${download ? "?download=1" : ""}`;
}

/** Sends one file. The daemon decides whether it is an image from its bytes. */
export async function uploadFile(botId: string, file: File): Promise<Attachment> {
  if (file.size > ATTACHMENT_LIMITS.fileBytes) throw new AttachError("too_big", "too big");
  const form = new FormData();
  form.set("botId", botId);
  form.set("file", file, file.name);
  let res: Response;
  try {
    res = await fetch("/attachments/upload", {
      method: "POST",
      body: form,
      credentials: "same-origin",
    });
  } catch (error) {
    throw new AttachError("other", error instanceof Error ? error.message : String(error));
  }
  const body = (await res.json().catch(() => null)) as {
    ok?: boolean;
    attachment?: Attachment;
    problem?: string;
    message?: string;
  } | null;
  if (res.ok && body?.attachment) return body.attachment;
  const problem = body?.problem;
  if (
    problem === "too_big" ||
    problem === "too_many" ||
    problem === "wrong_type" ||
    problem === "not_found"
  ) {
    throw new AttachError(problem, body?.message ?? problem);
  }
  throw new AttachError("other", body?.message ?? `The daemon answered ${res.status}.`);
}

/** Deletes an upload that was not sent. Quiet: a leftover file is harmless. */
export async function removeUpload(botId: string, id: string): Promise<void> {
  await fetch(attachmentUrl(botId, id), { method: "DELETE", credentials: "same-origin" }).catch(
    () => undefined,
  );
}

/** Shows the stored copy in Finder. */
export async function revealAttachment(botId: string, id: string): Promise<boolean> {
  const res = await fetch(`${attachmentUrl(botId, id)}/reveal`, {
    method: "POST",
    credentials: "same-origin",
  }).catch(() => null);
  return res?.ok === true;
}

/** Opens System Settings at Screen Recording. */
export async function openScreenSettings(): Promise<boolean> {
  const res = await fetch("/attachments/screen-settings", {
    method: "POST",
    credentials: "same-origin",
  }).catch(() => null);
  return res?.ok === true;
}

/**
 * A file name as shown: without control characters (C0, DEL, C1) and bidi marks, which could
 * make "exe.png" read as "png.exe". The daemon cleans names the same way when it stores them.
 */
export function displayName(name: string): string {
  const shown = [...name]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return !(
        code < 0x20 ||
        (code >= 0x7f && code <= 0x9f) ||
        code === 0x061c ||
        code === 0x200e ||
        code === 0x200f ||
        (code >= 0x202a && code <= 0x202e) ||
        (code >= 0x2066 && code <= 0x2069)
      );
    })
    .join("")
    .trim();
  return shown.length > 0 ? shown : "file";
}

/** "18 KB", "2.4 MB", "512 B". */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return t("attachments.size.bytes", { n: bytes });
  if (bytes < 1024 * 1024) return t("attachments.size.kb", { n: Math.round(bytes / 1024) });
  const mb = bytes / (1024 * 1024);
  return t("attachments.size.mb", { n: mb < 10 ? mb.toFixed(1) : Math.round(mb) });
}

/** The words for a problem with one file. */
export function problemText(problem: AttachProblem, name: string, reason = ""): string {
  if (problem === "other") return t("attachments.problem.other", { name, reason });
  if (problem === "too_many") return t("attachments.problem.too_many", { n: 1 });
  return t(`attachments.problem.${problem}`, { name });
}
