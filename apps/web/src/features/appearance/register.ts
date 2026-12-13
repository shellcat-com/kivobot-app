import { Palette } from "lucide-react";
import { t } from "../../copy/en";
import { registerSettingsPane } from "../settings/registry";
import { APPEARANCE_ROWS, AppearancePane } from "./AppearancePane";
import { startAppearanceSync } from "./live";
import { startCustomThemes } from "./themes";

// Loaded by the shell's loadFeatures before the first render (T09's registry).

registerSettingsPane({
  id: "appearance",
  group: "app",
  order: 20,
  label: t("appearance.nav"),
  icon: Palette,
  rows: APPEARANCE_ROWS,
  component: AppearancePane,
});

startAppearanceSync();
// Before main.tsx applies the cached look, so a custom theme paints on the first render.
startCustomThemes();
