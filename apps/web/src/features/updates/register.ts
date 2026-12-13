import { t } from "../../copy/en";
import { registerCommands } from "../shell/commands";
import { checkUpdates, followUpdates, openUpdates } from "./store";

// Loaded by the shell's loadFeatures before the first render (M2, T51): the live events of
// the Updates dialog, and "Check for updates" in the palette. Settings → Updates registers
// in settings/panes.ts.

followUpdates();

registerCommands("updates", () => [
  {
    id: "updates-check",
    group: "settings",
    label: t("agentUpdates.paletteCheck"),
    keywords: ["update", "upgrade", "version", "new version", "programs"],
    needsDaemon: true,
    run: () => {
      openUpdates();
      // Only reads the newest versions. Nothing installs until the user clicks Update.
      void checkUpdates();
    },
  },
]);
