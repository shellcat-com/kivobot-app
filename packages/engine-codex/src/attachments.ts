import type { TurnInput } from "@kivobot/engine-kit";
import {
  type FileReason,
  IMAGES_TOO_LARGE,
  LOCAL_IMAGE_LIMITS,
  placeInWorkspace,
  planImages,
  textWithFiles,
} from "@kivobot/engine-kit/attachments";
import type { TurnStartParams } from "./generated/v2/TurnStartParams";

// The input of one Codex turn (T37). Images go as the app server's `localImage`, which reads
// the stored copy itself, up to 20 MB of them a message. Other files, and images past that,
// are copied into the workspace and named in the text, and the chat says why.

export interface CodexTurnInput {
  items: TurnStartParams["input"];
  /** For the chat, when an image went as a file because of its size. */
  notice: string | null;
}

export async function codexTurnInput(input: TurnInput, cwd: string): Promise<CodexTurnInput> {
  const attachments = input.attachments ?? [];
  const items: TurnStartParams["input"] = [];
  if (input.context) items.push({ type: "text", text: input.context, text_elements: [] });
  const plan = await planImages(
    attachments.filter((a) => a.kind === "image"),
    LOCAL_IMAGE_LIMITS,
  );
  for (const picture of plan.pictures) {
    items.push({ type: "localImage", path: picture.attachment.path });
  }
  const pictureIds = new Set(plan.pictures.map((p) => p.attachment.id));
  const reasons = new Map<string, FileReason>(
    plan.oversize.map((o) => [o.attachment.id, o.reason]),
  );
  const files = await placeInWorkspace(
    cwd,
    attachments.filter((a) => !pictureIds.has(a.id)),
    reasons,
  );
  const text = textWithFiles(input.text, files);
  if (text.trim().length > 0 || items.length === 0) {
    items.push({ type: "text", text, text_elements: [] });
  }
  return { items, notice: plan.oversize.length > 0 ? IMAGES_TOO_LARGE : null };
}
