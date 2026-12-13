import type { ContentBlock } from "@agentclientprotocol/sdk";
import type { TurnInput } from "@kivobot/engine-kit";
import {
  type FileReason,
  IMAGES_TOO_LARGE,
  INLINE_IMAGE_LIMITS,
  placeInWorkspace,
  planImages,
  textWithFiles,
} from "@kivobot/engine-kit/attachments";

// The user's part of an ACP prompt (T37). Images go as image blocks only when the agent said
// in `initialize` that its prompts take images, and within the same limits as Claude's.
// Otherwise they are copied into the workspace like any other file, named in the text, and
// the chat says so in plain words.

export const IMAGES_NOT_SEEN = "This model can't see images, so I sent the file path only.";

export interface AcpUserPrompt {
  blocks: ContentBlock[];
  /** Set when an image went as a path: the agent cannot take images, or it was too large. */
  notice: string | null;
}

export async function acpUserPrompt(
  input: TurnInput,
  cwd: string,
  acceptsImages: boolean,
): Promise<AcpUserPrompt> {
  const attachments = input.attachments ?? [];
  const images = attachments.filter((a) => a.kind === "image");
  const plan = acceptsImages
    ? await planImages(images, INLINE_IMAGE_LIMITS)
    : { pictures: [], oversize: [] };
  const blocks: ContentBlock[] = [];
  for (const picture of plan.pictures) {
    blocks.push({ type: "text", text: `Attached image: ${picture.attachment.name}` });
    blocks.push({ type: "image", mimeType: picture.attachment.mime, data: picture.base64 ?? "" });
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
  if (text.trim().length > 0 || blocks.length === 0) blocks.push({ type: "text", text });
  const notice =
    !acceptsImages && images.length > 0
      ? IMAGES_NOT_SEEN
      : plan.oversize.length > 0
        ? IMAGES_TOO_LARGE
        : null;
  return { blocks, notice };
}
