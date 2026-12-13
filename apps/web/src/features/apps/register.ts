import { t } from "../../copy/en";
import { useAppStore } from "../../hooks";
import { registerNoteRenderer } from "../chat";
import { registerDetailsSlot } from "../panels";
import { type PaletteCommand, registerCommands, registerSlot } from "../shell";
import { AppsButton } from "./AppsButton";
import { BotAppsList } from "./BotAppsList";
import { ConnectCard } from "./ConnectCard";
import { isAvailable } from "./catalog";
import { appsFixtureMode } from "./data/source";
import { openApps } from "./ui";

// Loaded by the shell's loadFeatures before the first render (T09's registry). The Apps
// feature fills four places without editing the shell, the panel, or the chat:
// the Apps button, the palette, the "Apps" slot of a bot's details, and the `app_connect`
// note in the chat.

/** Every action is also in the command palette (master plan 8.8). */
export function appsCommands(): PaletteCommand[] {
  return [
    {
      id: "apps.open",
      group: "actions",
      label: t("apps.commands.open"),
      keywords: ["apps", "connect", "connectors", "integrations", "mac"],
      run: () => openApps(),
    },
    {
      id: "apps.addCustom",
      group: "actions",
      label: t("apps.commands.addCustom"),
      keywords: ["custom", "connector", "mcp", "server"],
      needsDaemon: true,
      run: () => openApps({ kind: "custom" }),
    },
  ];
}

/** One entry per app the page knows, which opens its detail view. */
function useAppCommands(): PaletteCommand[] {
  const apps = useAppStore((s) => s.apps);
  return Object.values(apps)
    .filter(isAvailable)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((app) => ({
      id: `apps.app.${app.id}`,
      group: "actions" as const,
      label: t("apps.commands.openApp", { name: app.name }),
      keywords: ["app", app.summary, app.category],
      run: () => openApps({ kind: "detail", appId: app.id }),
    }));
}

registerSlot("appsButton", AppsButton);
registerCommands("apps", () => [...appsCommands(), ...useAppCommands()]);
registerDetailsSlot("apps", BotAppsList);
registerNoteRenderer("app_connect", ConnectCard);

// Dev only, behind the fixture flag: lets a browser test add the `app_connect` note that
// T20's `apps_request_connect` tool will add, until that task merges.
if (appsFixtureMode()) {
  void import("./data/fixtures").then(({ addFixtureConnectNote }) => {
    (globalThis as { __kivoAppsFixtures?: unknown }).__kivoAppsFixtures = {
      addConnectNote: addFixtureConnectNote,
    };
  });
}
