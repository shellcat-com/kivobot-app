import {
  Bell,
  ChartColumn,
  CircleArrowUp,
  Globe,
  HardDrive,
  Info,
  Keyboard,
  Server,
  SlidersHorizontal,
  SquarePlus,
  Stethoscope,
} from "lucide-react";
import { t } from "../../copy/en";
import { PROVIDERS_ROWS, ProvidersPane } from "../connections/ProvidersPane";
import { UPDATES_ROWS, UpdatesPane } from "../updates/UpdatesPane";
import { ABOUT_ROWS, AboutPane } from "./AboutPane";
import { DATA_ROWS, DataPane } from "./DataPane";
import { DiagnosticsPane } from "./DiagnosticsPane";
import { GENERAL_ROWS, GeneralPane } from "./GeneralPane";
import { NEW_BOT_ROWS, NewBotDefaultsPane } from "./NewBotDefaultsPane";
import { NOTIFICATIONS_ROWS, NotificationsPane } from "./NotificationsPane";
import { registerSettingsPane } from "./registry";
import { SHORTCUTS_ROWS, ShortcutsPane } from "./ShortcutsPane";
import { DIAGNOSTICS_ROWS } from "./SystemInfo";
import { USAGE_ROWS, UsagePane } from "./UsagePane";
import { WEB_SEARCH_ROWS, WebSearchPane } from "./WebSearchPane";

// The sections this task builds. Appearance (T16) registers itself in the "app" group
// with an order between 10 and 30.

registerSettingsPane({
  id: "general",
  group: "app",
  order: 10,
  label: t("settings.nav.general"),
  icon: SlidersHorizontal,
  rows: GENERAL_ROWS,
  component: GeneralPane,
});

registerSettingsPane({
  id: "providers",
  group: "agents",
  order: 10,
  label: t("settings.nav.providers"),
  icon: Server,
  rows: PROVIDERS_ROWS,
  component: ProvidersPane,
});

// M2, T51: the agent programs' updates, after Providers.
registerSettingsPane({
  id: "updates",
  group: "agents",
  order: 15,
  label: t("agentUpdates.nav"),
  icon: CircleArrowUp,
  rows: UPDATES_ROWS,
  component: UpdatesPane,
});

registerSettingsPane({
  id: "diagnostics",
  group: "help",
  order: 10,
  label: t("settings.nav.diagnostics"),
  icon: Stethoscope,
  rows: DIAGNOSTICS_ROWS,
  component: DiagnosticsPane,
});

registerSettingsPane({
  id: "about",
  group: "help",
  order: 20,
  label: t("settings.nav.about"),
  icon: Info,
  rows: ABOUT_ROWS,
  component: AboutPane,
});

// M2, T35: Notifications, Keyboard shortcuts, and Data in "app" after Appearance; New bots
// and Usage in "agents" after Providers.

registerSettingsPane({
  id: "notifications",
  group: "app",
  order: 40,
  label: t("notify.pane.nav"),
  icon: Bell,
  rows: NOTIFICATIONS_ROWS,
  component: NotificationsPane,
});

registerSettingsPane({
  id: "shortcuts",
  group: "app",
  order: 50,
  label: t("shortcuts.nav"),
  icon: Keyboard,
  rows: SHORTCUTS_ROWS,
  component: ShortcutsPane,
});

registerSettingsPane({
  id: "data",
  group: "app",
  order: 60,
  label: t("dataPane.nav"),
  icon: HardDrive,
  rows: DATA_ROWS,
  component: DataPane,
});

registerSettingsPane({
  id: "newBots",
  group: "agents",
  order: 20,
  label: t("newBotDefaults.nav"),
  icon: SquarePlus,
  rows: NEW_BOT_ROWS,
  component: NewBotDefaultsPane,
});

registerSettingsPane({
  id: "usage",
  group: "agents",
  order: 30,
  label: t("usagePane.nav"),
  icon: ChartColumn,
  rows: USAGE_ROWS,
  component: UsagePane,
});

// M2, T52b: Web search in "agents" after Usage.

registerSettingsPane({
  id: "webSearch",
  group: "agents",
  order: 40,
  label: t("botTools.webSearch.nav"),
  icon: Globe,
  rows: WEB_SEARCH_ROWS,
  component: WebSearchPane,
});
