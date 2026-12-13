import type { TurnAttachment } from "../../types";
import type { Scenario } from "../scenario";

// T37: what the mock got with the message. `hello` echoes attachments with this line too.

/** "2 attachments: screen.png (image, 47 KB), notes.pdf (file, 118 KB)." */
export function attachmentsLine(attachments: readonly TurnAttachment[]): string {
  if (attachments.length === 0) return "";
  const list = attachments.map((a) => `${a.name} (${a.kind}, ${sizeText(a.bytes)})`).join(", ");
  const count = attachments.length === 1 ? "1 attachment" : `${attachments.length} attachments`;
  return `${count}: ${list}.`;
}

function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Acts as an engine that cannot take images: the chat gets the plain note, then the echo. */
export const noImages: Scenario = {
  name: "noimages",
  summary: "Acts as a model that can't see images, then lists what was attached.",
  async run(ctx) {
    if (ctx.attachments.some((a) => a.kind === "image")) {
      ctx.emit({
        type: "images_not_seen",
        text: "This model can't see images, so I sent the file path only.",
      });
    }
    const line = attachmentsLine(ctx.attachments);
    await ctx.say(line ? `I got ${line}` : "I got no attachments.");
  },
};
