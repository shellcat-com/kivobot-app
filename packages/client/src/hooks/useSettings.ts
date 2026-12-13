import type { SettingsPatch } from "@kivobot/contracts";
import { call } from "../client/rpc";
import { useAppStore } from "../state/store";

export function useSettings() {
  const settings = useAppStore((s) => s.settings);
  return { settings, save: (patch: SettingsPatch) => call("app.setSettings", patch) };
}
