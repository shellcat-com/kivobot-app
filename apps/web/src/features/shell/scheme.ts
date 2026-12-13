import type { Appearance } from "@kivobot/contracts";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useAppStore } from "../../hooks";
import { applyAndCache } from "./appearance";
import { shell } from "./store";

export type ColorScheme = Appearance["colorScheme"];

/** Sets the colour scheme at once, then saves it. Used by the palette and Your menu. */
export function setColorScheme(colorScheme: ColorScheme): void {
  const settings = useAppStore.getState().settings;
  if (!settings) return;
  applyAndCache({ ...settings.appearance, colorScheme });
  call("app.setSettings", { appearance: { colorScheme } }).catch((e: unknown) =>
    shell().notify(t("shell.couldNotDo", { reason: e instanceof Error ? e.message : String(e) })),
  );
}

/** Turns Pause all on or off (`settings.paused`). */
export function setPausedAll(paused: boolean): void {
  call("app.setSettings", { paused }).catch((e: unknown) =>
    shell().notify(t("shell.couldNotDo", { reason: e instanceof Error ? e.message : String(e) })),
  );
}
