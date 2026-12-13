import { addFiles, draftOf, useAttachments } from "../../attachments/store";
import { PASTE_FILE_NAME } from "./pastes";

// "Attach as a file" on a paste chip (T47). The chip's text uploads as pasted-text.txt. The
// chip may leave only when the file is attached, so a refused or failed upload loses nothing.

/**
 * Uploads a chip's text as a file in the bot's draft. True once the file is attached. False
 * when the draft has no room, the file is too big, the upload fails, or the user removes the
 * file while it uploads. The attachments store says why under the message box.
 */
export function attachPaste(botId: string, text: string): Promise<boolean> {
  const before = new Set(draftOf(botId).map((d) => d.key));
  addFiles(botId, [new File([text], PASTE_FILE_NAME, { type: "text/plain" })]);
  // An accepted file joins the draft at once, as "uploading".
  const added = draftOf(botId).find((d) => !before.has(d.key));
  if (!added) return Promise.resolve(false);
  return new Promise((resolve) => {
    let stop = () => {};
    const check = () => {
      const now = draftOf(botId).find((d) => d.key === added.key);
      if (now?.status === "uploading") return;
      stop();
      resolve(now !== undefined);
    };
    stop = useAttachments.subscribe(check);
    check();
  });
}
