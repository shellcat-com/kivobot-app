import { t } from "../../copy/en";
import { type PaletteCommand, registerCommands, registerSlot } from "../shell";
import { openTemplateGallery } from "./host";
import { TemplateGallery } from "./TemplateGallery";

// Loaded by the shell's loadFeatures before the first render (T09's registry).
// The create-bot dialog shows "Start from a template" only when this slot is filled.

/** The palette entry: every action is also in the command palette (master plan 8.8). */
export function templateCommands(): PaletteCommand[] {
  return [
    {
      id: "template-gallery",
      group: "actions",
      label: t("templates.palette.open"),
      keywords: ["template", "ready-made", "new bot", "start"],
      needsDaemon: true,
      run: openTemplateGallery,
    },
  ];
}

registerSlot("templateGallery", TemplateGallery);
registerCommands("templates", templateCommands);
