// The shell feature (T09): the app's layout, the roster, the command palette, and the
// slots later features fill. See slots.ts, commands.ts, and loadFeatures.ts.
export { AppShell } from "./AppShell";
export {
  APPEARANCE_CACHE_KEY,
  applyAndCache,
  applyCachedAppearance,
  cacheAppearance,
  readCachedAppearance,
} from "./appearance";
export { CommandPalette } from "./CommandPalette";
export { ConnectionBanner } from "./ConnectionBanner";
export {
  type CommandGroup,
  type CommandSource,
  type PaletteCommand,
  registerCommands,
} from "./commands";
export { SHORTCUTS, shortcutText } from "./keys";
export { useWidthClass, type WidthClass, widthClassFor } from "./layout";
export { PrimaryBotHero } from "./PrimaryBotHero";
export { RosterRow } from "./RosterRow";
export { RosterSection } from "./RosterSection";
export { rosterSections, rowLabel, shortcutOrder } from "./roster";
export { Sidebar } from "./Sidebar";
export { getSlot, registerSlot, type ShellSlots, type SlotName, useSlot } from "./slots";
export { shell, useShell } from "./store";
export { YourMenu } from "./YourMenu";
