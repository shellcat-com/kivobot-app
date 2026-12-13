import { Compass } from "lucide-react";
import { onLive } from "../../client/live";
import { t } from "../../copy/en";
import { useBot, useSettings } from "../../hooks";
import { registerPanelTab, usePanel } from "../panels";
import { registerSettingsPane } from "../settings/registry";
import { registerCommands } from "../shell";
import { shell, useShell } from "../shell/store";
import { BROWSER_ROWS, BrowserPane } from "./BrowserPane";
import { ScreenTab } from "./ScreenTab";
import { applyScreenLive } from "./store";

// Loaded by the shell's loadFeatures before the first render (M2, T42): the Screen tab in a
// bot's details while Settings → Browser is on, the Browser pane, the live events, and a
// palette command for the tab.

onLive(applyScreenLive);

registerPanelTab("screen", {
  label: () => t("screen.tab"),
  component: ScreenTab,
  visible: (_bot, settings) => settings?.screen === true,
});

registerSettingsPane({
  id: "browser",
  group: "agents",
  order: 40,
  label: t("screen.settings.nav"),
  icon: Compass,
  rows: BROWSER_ROWS,
  component: BrowserPane,
});

registerCommands("screen", () => {
  const bot = useBot(useShell((s) => s.selectedBotId));
  const { settings } = useSettings();
  if (!bot || settings?.screen !== true) return [];
  return [
    {
      id: "screen.tab",
      group: "actions" as const,
      label: `${t("screen.commands.screen")}: ${bot.name}`,
      keywords: [t("panels.tabs.label"), bot.name, t("screen.settings.nav")],
      run: () => {
        usePanel.getState().setTab("screen");
        shell().setPanel(true);
      },
    },
  ];
});
