import { detectPlatform } from "@kivobot/ui";
import { t } from "../../copy/en";
import { useBot } from "../../hooks";
import { registerItemRenderer } from "../chat";
import { registerCommands } from "../shell/commands";
import { useShell } from "../shell/store";
import { requestPick, snapshot } from "./store";
import { UserMessageWithAttachments } from "./UserMessageWithAttachments";
import { guardWindowDrops } from "./useDropAndPaste";

// Loaded by the shell's loadFeatures before the first render (T37): the user's messages show
// their attachments, and the palette has "Attach files" and, on a Mac, "Snapshot a window".

registerItemRenderer("user_message", UserMessageWithAttachments);
if (typeof window !== "undefined") guardWindowDrops(window);

registerCommands("attachments", () => {
  const bot = useBot(useShell((s) => s.selectedBotId));
  if (!bot) return [];
  const commands = [
    {
      id: "attachments.attach",
      group: "actions" as const,
      label: t("attachments.palette.attach"),
      keywords: ["attach", "file", "upload", "image", "picture", "paperclip", bot.name],
      needsDaemon: true,
      run: () => requestPick(bot.id),
    },
  ];
  if (detectPlatform() === "mac") {
    commands.push({
      id: "attachments.snapshot",
      group: "actions" as const,
      label: t("attachments.palette.snapshot"),
      keywords: ["snapshot", "screenshot", "capture", "window", "camera", "screen", bot.name],
      needsDaemon: true,
      run: () => void snapshot(bot.id),
    });
  }
  return commands;
});
