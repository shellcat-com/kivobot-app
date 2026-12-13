import {
  defaultSettings,
  NewBotDefaultsSchema,
  NotificationPrefsSchema,
  ProviderSpendingLimitSchema,
  type Settings,
  type SettingsPatch,
  SettingsSchema,
  ShortcutKeysSchema,
  ShortcutNameSchema,
  type ShortcutOverrides,
  type SpendingLimits,
  SpendingLimitsSchema,
} from "@kivobot/contracts";
import { CoreError } from "../errors";
import type { Emit } from "../events";
import type { CoreStore } from "../ports";

export interface Machine {
  timeZone: string;
  memoryGb: number;
}

/**
 * The stored settings over the defaults for this machine. Writes the result back, so a
 * new install gets its defaults on the first start and a newer build fills new fields.
 */
export function loadSettings(store: CoreStore, machine: Machine): Settings {
  const defaults = defaultSettings(machine);
  const stored = store.settings.get();
  const merged = {
    ...defaults,
    ...(stored ?? {}),
    appearance: { ...defaults.appearance, ...migrateAppearance(stored?.appearance) },
    ...migrateT35(stored, defaults),
    spendingLimits: migrateSpendingLimits(stored),
    updates: migrateUpdates(stored, defaults),
  };
  const parsed = SettingsSchema.safeParse(merged);
  const settings = parsed.success ? parsed.data : defaults;
  store.settings.put(settings);
  return settings;
}

/**
 * Settings from before T27 have one `themeId`. The light look and the dark look each take
 * it, unless they are set already. The old field is dropped.
 */
export function migrateAppearance(appearance: unknown): Record<string, unknown> {
  if (typeof appearance !== "object" || appearance === null) return {};
  const { themeId, ...rest } = appearance as Record<string, unknown>;
  if (typeof themeId !== "string") return rest;
  return { lightThemeId: themeId, darkThemeId: themeId, ...rest };
}

/** The most shortcut changes Settings holds (ShortcutOverridesSchema). */
const MAX_SHORTCUTS = 64;

/**
 * Settings from before T35 have no notifications, shortcuts, or new-bot defaults. Each gets
 * its default, field by field, so a part that is there and valid is kept. A shortcut whose
 * name or keys do not parse is dropped. A new bot's mode starts as the saved default mode.
 */
export function migrateT35(
  stored: unknown,
  defaults: Settings,
): Pick<Settings, "notifications" | "shortcuts" | "newBotDefaults"> {
  const s = (typeof stored === "object" && stored !== null ? stored : {}) as Record<
    string,
    unknown
  >;
  const notifications = pickValid(
    NotificationPrefsSchema.shape,
    s.notifications,
    defaults.notifications,
  );
  const mode =
    typeof s.defaultPermissionMode === "string"
      ? s.defaultPermissionMode
      : defaults.newBotDefaults.mode;
  const newBotDefaults = pickValid(NewBotDefaultsSchema.shape, s.newBotDefaults, {
    ...defaults.newBotDefaults,
    mode: NewBotDefaultsSchema.shape.mode.safeParse(mode).success
      ? (mode as Settings["newBotDefaults"]["mode"])
      : defaults.newBotDefaults.mode,
  });
  const shortcuts: ShortcutOverrides = {};
  if (typeof s.shortcuts === "object" && s.shortcuts !== null) {
    for (const [name, keys] of Object.entries(s.shortcuts)) {
      // The schema allows 64. More would fail it and reset every setting, so the rest go.
      if (Object.keys(shortcuts).length >= MAX_SHORTCUTS) break;
      if (ShortcutNameSchema.safeParse(name).success && ShortcutKeysSchema.safeParse(keys).success)
        shortcuts[name] = keys as string;
    }
  }
  return { notifications, shortcuts, newBotDefaults };
}

/**
 * Settings from before T39 have no spending limits. A part that does not parse is dropped,
 * so one bad provider entry never resets every setting.
 */
export function migrateSpendingLimits(stored: unknown): SpendingLimits {
  const s = (typeof stored === "object" && stored !== null ? stored : {}) as Record<
    string,
    unknown
  >;
  const raw = (
    typeof s.spendingLimits === "object" && s.spendingLimits !== null ? s.spendingLimits : {}
  ) as Record<string, unknown>;
  const daily = SpendingLimitsSchema.shape.dailyUsd.safeParse(raw.dailyUsd);
  const providers: SpendingLimits["providers"] = {};
  if (typeof raw.providers === "object" && raw.providers !== null) {
    for (const [id, limit] of Object.entries(raw.providers)) {
      if (Object.keys(providers).length >= 64) break;
      const parsed = ProviderSpendingLimitSchema.safeParse(limit);
      if (parsed.success && id.length > 0) providers[id] = parsed.data;
    }
  }
  return { dailyUsd: daily.success ? daily.data : null, providers };
}

/**
 * Settings from before T51 have no `updates`. The daily check starts on. A value that does
 * not parse gets the default, so it never resets every setting.
 */
export function migrateUpdates(stored: unknown, defaults: Settings): Settings["updates"] {
  const s = (typeof stored === "object" && stored !== null ? stored : {}) as Record<
    string,
    unknown
  >;
  return pickValid(SettingsSchema.shape.updates.shape, s.updates, defaults.updates);
}

/** Each field of `value` that parses with its schema, else the one from `fallback`. */
function pickValid<T extends Record<string, unknown>>(
  shape: { [K in keyof T]: { safeParse(v: unknown): { success: boolean } } },
  value: unknown,
  fallback: T,
): T {
  const v = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const out = { ...fallback };
  for (const key of Object.keys(shape) as Array<keyof T & string>) {
    if (key in v && shape[key].safeParse(v[key]).success) out[key] = v[key] as T[typeof key];
  }
  return out;
}

/**
 * Applies a partial change. `appearance`, `notifications`, `newBotDefaults`, and
 * `spendingLimits` may themselves be partial (`spendingLimits.providers` replaces the map). The default mode and a new bot's mode are one choice: a change to
 * either sets both.
 */
export function applySettingsPatch(current: Settings, patch: SettingsPatch): Settings {
  const newBotDefaults = {
    ...current.newBotDefaults,
    ...stripUndefined(patch.newBotDefaults ?? {}),
  };
  let defaultPermissionMode = patch.defaultPermissionMode ?? current.defaultPermissionMode;
  if (patch.newBotDefaults?.mode !== undefined) defaultPermissionMode = patch.newBotDefaults.mode;
  else if (patch.defaultPermissionMode !== undefined)
    newBotDefaults.mode = patch.defaultPermissionMode;
  const next = {
    ...current,
    ...stripUndefined(patch),
    appearance: { ...current.appearance, ...stripUndefined(patch.appearance ?? {}) },
    notifications: { ...current.notifications, ...stripUndefined(patch.notifications ?? {}) },
    spendingLimits: { ...current.spendingLimits, ...stripUndefined(patch.spendingLimits ?? {}) },
    newBotDefaults,
    defaultPermissionMode,
  };
  const parsed = SettingsSchema.safeParse(next);
  if (!parsed.success) {
    throw new CoreError(
      "invalid",
      parsed.error.issues[0]?.message ?? "These settings are not valid.",
    );
  }
  return parsed.data;
}

export function saveSettings(store: CoreStore, emit: Emit, settings: Settings): void {
  store.settings.put(settings);
  emit({ type: "settings.updated", settings });
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}
