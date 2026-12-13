// The settings feature (T09). Open it with `shell().openSettings(section?)` from
// features/shell. A later pane registers with `registerSettingsPane` and builds its rows
// from `SettingsRow` and `SettingsGroupCard`.
export { AboutPane } from "./AboutPane";
export { DiagnosticsPane } from "./DiagnosticsPane";
export { GeneralPane } from "./GeneralPane";
export { NumberStepper } from "./NumberStepper";
export {
  registerSettingsPane,
  type SettingsGroup,
  type SettingsPaneEntry,
  useSettingsPanes,
} from "./registry";
export { SaveError } from "./SaveError";
export { SettingsDialog, SettingsNav } from "./SettingsDialog";
export {
  SettingsGroupCard,
  SettingsRow,
  settingsCardClass,
  useSettingsQuery,
} from "./SettingsRow";
export { SystemInfo } from "./SystemInfo";
export { useSave } from "./useSave";
