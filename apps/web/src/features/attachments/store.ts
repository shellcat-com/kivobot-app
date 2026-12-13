import { ATTACHMENT_LIMITS, type Attachment } from "@kivobot/contracts";
import { create } from "zustand";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import {
  AttachError,
  attachmentUrl,
  displayName,
  problemText,
  removeUpload,
  uploadFile,
} from "./api";

// The attachments in each bot's draft (T37), kept while the user moves between chats, like
// the draft text. A file uploads as soon as it is added, so Send only names ids. A chip
// that is removed before sending deletes its upload.

/** How long `snapshots.capture` may wait for the user to pick a window. */
export const SNAPSHOT_WAIT_MS = 130_000;

export interface DraftAttachment {
  /** The chip's own key, made in the page. */
  key: string;
  name: string;
  bytes: number;
  /** A guess from the browser until the daemon answers, then the daemon's word. */
  kind: "image" | "file";
  status: "uploading" | "ready";
  attachment: Attachment | null;
  /** For an image: a local preview while it uploads, then the stored copy. */
  previewUrl: string | null;
}

interface AttachmentState {
  drafts: Record<string, DraftAttachment[]>;
  /** Problems to show under the message box, newest last. */
  problems: Record<string, string[]>;
  /** A snapshot is waiting for the user to pick a window. */
  capturing: Record<string, boolean>;
  /** macOS has not given Screen Recording to the app that runs KivoBot. */
  needsPermission: Record<string, boolean>;
  /** Goes up when the palette asks the paperclip to open the file picker. */
  pickRequests: Record<string, number>;
  /** The last change to tell a screen reader about, such as "notes.pdf is attached". */
  announcements: Record<string, string>;
}

export const useAttachments = create<AttachmentState>()(() => ({
  drafts: {},
  problems: {},
  capturing: {},
  needsPermission: {},
  pickRequests: {},
  announcements: {},
}));

function announce(botId: string, text: string): void {
  useAttachments.setState((s) => ({ announcements: { ...s.announcements, [botId]: text } }));
}

let nextKey = 1;
const imageLike = /^image\/(png|jpeg|gif|webp)$/;

function update(botId: string, fn: (list: DraftAttachment[]) => DraftAttachment[]): void {
  useAttachments.setState((s) => ({ drafts: { ...s.drafts, [botId]: fn(s.drafts[botId] ?? []) } }));
}

function addProblems(botId: string, lines: string[]): void {
  if (lines.length === 0) return;
  useAttachments.setState((s) => ({
    problems: { ...s.problems, [botId]: [...(s.problems[botId] ?? []), ...lines].slice(-4) },
  }));
}

function revoke(item: DraftAttachment): void {
  if (item.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(item.previewUrl);
}

export function draftOf(botId: string): DraftAttachment[] {
  return useAttachments.getState().drafts[botId] ?? [];
}

/**
 * Adds files to the bot's draft and uploads each. Folders and files over 20 MB are refused
 * here, in words. Past ten, the rest are left out.
 */
export function addFiles(
  botId: string,
  files: readonly File[],
  folders: readonly string[] = [],
): void {
  const lines = folders.map((name) => problemText("folder", name));
  const room = ATTACHMENT_LIMITS.perMessage - draftOf(botId).length;
  const accepted: File[] = [];
  for (const file of files) {
    if (file.size > ATTACHMENT_LIMITS.fileBytes) {
      lines.push(problemText("too_big", file.name));
      continue;
    }
    accepted.push(file);
  }
  const kept = accepted.slice(0, Math.max(0, room));
  const left = accepted.length - kept.length;
  if (left > 0) lines.push(t("attachments.problem.too_many", { n: left }));
  useAttachments.setState((s) => ({ problems: { ...s.problems, [botId]: [] } }));
  addProblems(botId, lines);
  for (const file of kept) void uploadOne(botId, file);
}

async function uploadOne(botId: string, file: File): Promise<void> {
  const key = `a${nextKey++}`;
  const image = imageLike.test(file.type);
  const draft: DraftAttachment = {
    key,
    name: displayName(file.name || "file"),
    bytes: file.size,
    kind: image ? "image" : "file",
    status: "uploading",
    attachment: null,
    previewUrl:
      image && typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null,
  };
  update(botId, (list) => [...list, draft]);
  try {
    const attachment = await uploadFile(botId, file);
    const still = draftOf(botId).some((d) => d.key === key);
    if (!still) {
      // Removed while it uploaded.
      void removeUpload(botId, attachment.id);
      return;
    }
    update(botId, (list) =>
      list.map((d) =>
        d.key === key
          ? {
              ...d,
              status: "ready",
              attachment,
              kind: attachment.kind,
              name: attachment.name,
              bytes: attachment.bytes,
              previewUrl: attachment.kind === "image" ? d.previewUrl : null,
            }
          : d,
      ),
    );
    announce(botId, t("attachments.attached", { name: displayName(attachment.name) }));
  } catch (error) {
    const gone = draftOf(botId).find((d) => d.key === key);
    if (gone) revoke(gone);
    update(botId, (list) => list.filter((d) => d.key !== key));
    const problem = error instanceof AttachError ? error.problem : "other";
    const reason = error instanceof Error ? error.message : String(error);
    addProblems(botId, [problemText(problem, draft.name, reason)]);
  }
}

/** Takes a chip out of the draft and deletes its upload. */
export function removeDraft(botId: string, key: string): void {
  const item = draftOf(botId).find((d) => d.key === key);
  if (!item) return;
  revoke(item);
  update(botId, (list) => list.filter((d) => d.key !== key));
  if (item.attachment) void removeUpload(botId, item.attachment.id);
}

/** After a message was accepted: its attachments leave the draft. Their uploads stay. */
export function clearSent(botId: string, ids: readonly string[]): void {
  const sent = new Set(ids);
  for (const item of draftOf(botId))
    if (item.attachment && sent.has(item.attachment.id)) revoke(item);
  update(botId, (list) => list.filter((d) => !(d.attachment && sent.has(d.attachment.id))));
}

export function dismissProblems(botId: string): void {
  useAttachments.setState((s) => ({ problems: { ...s.problems, [botId]: [] } }));
}

export function dismissPermission(botId: string): void {
  useAttachments.setState((s) => ({ needsPermission: { ...s.needsPermission, [botId]: false } }));
}

/** Asks the paperclip to open the file picker (from the palette). */
export function requestPick(botId: string): void {
  useAttachments.setState((s) => ({
    pickRequests: { ...s.pickRequests, [botId]: (s.pickRequests[botId] ?? 0) + 1 },
  }));
}

/** The user picks a window on this Mac. Its picture joins the draft. */
export async function snapshot(botId: string): Promise<void> {
  const state = useAttachments.getState();
  if (state.capturing[botId]) return;
  if (draftOf(botId).length >= ATTACHMENT_LIMITS.perMessage) {
    addProblems(botId, [t("attachments.problem.too_many", { n: 1 })]);
    return;
  }
  useAttachments.setState((s) => ({
    capturing: { ...s.capturing, [botId]: true },
    needsPermission: { ...s.needsPermission, [botId]: false },
    problems: { ...s.problems, [botId]: [] },
  }));
  try {
    const result = await call("snapshots.capture", { botId }, { timeoutMs: SNAPSHOT_WAIT_MS });
    if (result.outcome === "captured" && result.attachment) {
      const attachment = result.attachment;
      update(botId, (list) => [
        ...list,
        {
          key: `a${nextKey++}`,
          name: attachment.name,
          bytes: attachment.bytes,
          kind: "image",
          status: "ready",
          attachment,
          previewUrl: attachmentUrl(botId, attachment.id),
        },
      ]);
      announce(botId, t("attachments.attached", { name: displayName(attachment.name) }));
    } else if (result.outcome === "timed_out") {
      addProblems(botId, [t("attachments.problem.snapshotTimedOut")]);
    } else if (result.outcome === "needs_permission") {
      useAttachments.setState((s) => ({
        needsPermission: { ...s.needsPermission, [botId]: true },
      }));
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    addProblems(botId, [t("attachments.problem.snapshot", { reason })]);
  } finally {
    useAttachments.setState((s) => ({ capturing: { ...s.capturing, [botId]: false } }));
  }
}
