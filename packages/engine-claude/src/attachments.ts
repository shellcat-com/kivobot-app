import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { TurnInput } from "@kivobot/engine-kit";
import {
  type FileReason,
  IMAGES_TOO_LARGE,
  INLINE_IMAGE_LIMITS,
  placeInWorkspace,
  planImages,
  textWithFiles,
} from "@kivobot/engine-kit/attachments";

// A user message with attachments for Claude Code (T37). Images go as image content blocks,
// each after a line with its name, within Claude's limits: 5 MB of base64 and 8,000 px a
// side an image, 20 MB of base64 a message. Other files, and images past those limits, are
// copied into the workspace and named in the text, and the chat says why.

type Content = Exclude<SDKUserMessage["message"]["content"], string>;
type ImageBlock = Extract<Content[number], { type: "image" }>;
type ImageMediaType = Extract<ImageBlock["source"], { type: "base64" }>["media_type"];

export interface ClaudeTurnMessage {
  message: SDKUserMessage;
  /** For the chat, when an image went as a file because of its size. */
  notice: string | null;
}

export async function claudeUserMessage(input: TurnInput, cwd: string): Promise<ClaudeTurnMessage> {
  const attachments = input.attachments ?? [];
  if (attachments.length === 0) {
    return { message: userMessage(input.context, input.text), notice: null };
  }
  const plan = await planImages(
    attachments.filter((a) => a.kind === "image"),
    INLINE_IMAGE_LIMITS,
  );
  const pictureIds = new Set(plan.pictures.map((p) => p.attachment.id));
  const reasons = new Map<string, FileReason>(
    plan.oversize.map((o) => [o.attachment.id, o.reason]),
  );
  const files = await placeInWorkspace(
    cwd,
    attachments.filter((a) => !pictureIds.has(a.id)),
    reasons,
  );
  const content: Array<Content[number]> = [];
  if (input.context) content.push({ type: "text", text: input.context });
  for (const picture of plan.pictures) {
    content.push({ type: "text", text: `Attached image: ${picture.attachment.name}` });
    const source = {
      type: "base64" as const,
      media_type: picture.attachment.mime as ImageMediaType,
      data: picture.base64 ?? "",
    };
    const block: ImageBlock = { type: "image", source };
    content.push(block);
  }
  const text = textWithFiles(input.text, files);
  // Claude's API refuses an empty text block.
  if (text.trim().length > 0) content.push({ type: "text", text });
  return {
    message: { type: "user", message: { role: "user", content }, parent_tool_use_id: null },
    notice: plan.oversize.length > 0 ? IMAGES_TOO_LARGE : null,
  };
}

/** A message with no attachments: the context block and the text, or the text alone. */
export function userMessage(context: string, text: string): SDKUserMessage {
  const content = context
    ? [
        { type: "text" as const, text: context },
        { type: "text" as const, text },
      ]
    : text;
  return { type: "user", message: { role: "user", content }, parent_tool_use_id: null };
}
