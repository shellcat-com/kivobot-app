import { defaultSettings, type Settings } from "@kivobot/contracts";
import type { useSave } from "./useSave";

/**
 * The defaults a row can be reset to. Only settings whose default does not depend on the Mac:
 * the time zone and the runs at once are worked out from the machine, so they have no reset.
 */
export const RESETTABLE = (() => {
  const d = defaultSettings({ timeZone: "UTC", memoryGb: 16 });
  return {
    keepAwake: d.keepAwake,
    runTimeoutMinutes: d.runTimeoutMinutes,
    routineTimeoutMinutes: d.routineTimeoutMinutes,
    idleEngineSeconds: d.idleEngineSeconds,
    defaultPermissionMode: d.defaultPermissionMode,
    providerCheckSeconds: d.providerCheckSeconds,
  } satisfies Partial<Settings>;
})();

/** Reset props for a row: shown only while the saved value differs from its default. */
export function resetFor<K extends keyof typeof RESETTABLE>(
  s: ReturnType<typeof useSave>,
  key: K,
): { changed: boolean; onReset: () => void } {
  const value = s.settings?.[key];
  return {
    changed: !s.readOnly && value !== undefined && value !== RESETTABLE[key],
    onReset: () => void s.save({ [key]: RESETTABLE[key] } as Partial<Settings>),
  };
}
