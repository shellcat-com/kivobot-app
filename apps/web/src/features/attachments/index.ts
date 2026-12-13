// Attachments and snapshots (T37). The composer draws the buttons, the chips, and the
// notices; register.ts adds the message renderer and the palette commands.

export { AttachButtons } from "./AttachButtons";
export { AttachmentNotices } from "./AttachmentNotices";
export { AttachmentTray } from "./AttachmentTray";
export { attachmentUrl, sizeLabel } from "./api";
export { MessageAttachments } from "./MessageAttachments";
export {
  addFiles,
  clearSent,
  type DraftAttachment,
  draftOf,
  snapshot,
  useAttachments,
} from "./store";
export { useDropAndPaste } from "./useDropAndPaste";
