import { t } from "../../copy/en";
import { type PaletteCommand, registerCommands } from "../shell";
import { openAddCustomAgent, openFreeModelSetup } from "./setup";

// Loaded by the shell's loadFeatures (T09's registry). T40: the free model setup and the
// custom agent form are in the command palette too (master plan 8.8).

export function providerSetupCommands(): PaletteCommand[] {
  return [
    {
      id: "providers.freeModel",
      group: "actions",
      label: t("providerSetup.commands.freeModel"),
      keywords: ["free", "model", "opencode", "provider", "setup", "install"],
      needsDaemon: true,
      run: () => openFreeModelSetup(),
    },
    {
      id: "providers.addCustom",
      group: "actions",
      label: t("providerSetup.commands.addCustom"),
      keywords: ["custom", "agent", "acp", "provider", "program"],
      needsDaemon: true,
      run: () => openAddCustomAgent(),
    },
  ];
}

registerCommands("providerSetup", providerSetupCommands);
