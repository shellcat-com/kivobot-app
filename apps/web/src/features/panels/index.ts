// The panels feature (T13): the details panel that opens from the bot's name, with the
// Details, Activity, Routines, and Memory tabs. register.ts mounts it in the shell's
// `panel` slot. Later features fill the Details slots with `registerDetailsSlot`.

export { ActivityTab, ActivityView } from "./activity/ActivityTab";
export { DetailsTab } from "./details/DetailsTab";
export { FullAutoWarning, fullAutoConfirmed } from "./details/FullAutoWarning";
export { PermissionModePicker } from "./details/PermissionModePicker";
export { MemoryFileView, MemoryTab } from "./memory/MemoryTab";
export { PanelFrame } from "./PanelFrame";
export { RoutineEditor } from "./routines/RoutineEditor";
export { RoutinesTab, RoutinesView } from "./routines/RoutinesTab";
export {
  DETAILS_SLOTS,
  type DetailsSlotName,
  type DetailsSlotProps,
  EXTRA_TABS,
  type ExtraTab,
  PANEL_TABS,
  type PanelTab,
  type PanelTabEntry,
  registerDetailsSlot,
  registerPanelTab,
  registerShowInChat,
  type ShowInChat,
  usePanel,
} from "./store";
