import { t } from "../../copy/en";
import { useBot } from "../../hooks";
import { revealItem } from "../chat";
import { registerCommands, registerSlot } from "../shell";
import { WIDE_MIN, widthClassFor } from "../shell/layout";
import { shell, useShell } from "../shell/store";
import { PanelFrame } from "./PanelFrame";
import { type PanelTab, registerShowInChat, usePanel } from "./store";

// Mounts the details panel in the shell (loaded by shell/loadFeatures.ts) and adds its
// commands to the palette, so every tab and New routine are reachable from there too.

registerSlot("panel", PanelFrame);

function openTab(tab: PanelTab): void {
  usePanel.getState().setTab(tab);
  shell().setPanel(true);
}

registerCommands("panels", () => {
  const bot = useBot(useShell((s) => s.selectedBotId));
  if (!bot) return [];
  const tabs: Array<[PanelTab, string]> = [
    ["details", t("panels.commands.details")],
    ["activity", t("panels.commands.activity")],
    ["routines", t("panels.commands.routines")],
    ["memory", t("panels.commands.memory")],
  ];
  return [
    ...tabs.map(([tab, label]) => ({
      id: `panels.${tab}`,
      group: "actions" as const,
      label: `${label}: ${bot.name}`,
      keywords: [t("panels.tabs.label"), bot.name],
      run: () => openTab(tab),
    })),
    {
      id: "panels.newRoutine",
      group: "actions" as const,
      label: `${t("panels.commands.newRoutine")}: ${bot.name}`,
      needsDaemon: true,
      run: () => {
        usePanel.getState().askNewRoutine();
        shell().setPanel(true);
      },
    },
  ];
});

// "Show in chat" on an Activity step. Beside the chat (1200 px and up) the panel stays open;
// narrower, it covers the chat, so it closes first.
registerShowInChat((botId, itemId) => {
  shell().openBot(botId);
  if (widthClassFor(globalThis.innerWidth ?? WIDE_MIN) !== "wide") shell().setPanel(false);
  void revealItem(botId, itemId);
});
