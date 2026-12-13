import { describe, expect, test } from "bun:test";
import { createMemoryStore } from "../testing";
import { applySettingsPatch, loadSettings, migrateAppearance, migrateT35, migrateUpdates } from ".";

describe("settings", () => {
  test("a new install gets the defaults for this machine", () => {
    const store = createMemoryStore();
    const settings = loadSettings(store, { timeZone: "Asia/Kathmandu", memoryGb: 16 });
    expect(settings).toMatchObject({
      timeZone: "Asia/Kathmandu",
      maxConcurrentRuns: 2,
      paused: false,
    });
    expect(store.settings.get()).toEqual(settings);
  });

  test("stored values win, and a missing field is filled from the defaults", () => {
    const store = createMemoryStore();
    const base = loadSettings(store, { timeZone: "UTC", memoryGb: 16 });
    const { maxHelpersPerBot: _dropped, ...old } = { ...base, userName: "Dev" };
    store.settings.put(old as typeof base);
    const loaded = loadSettings(store, { timeZone: "UTC", memoryGb: 16 });
    expect(loaded.userName).toBe("Dev");
    expect(loaded.maxHelpersPerBot).toBe(3);
  });

  test("a patch merges appearance and refuses values out of range", () => {
    const store = createMemoryStore();
    const base = loadSettings(store, { timeZone: "UTC", memoryGb: 16 });
    const next = applySettingsPatch(base, {
      appearance: { lightThemeId: "moss" },
      maxConcurrentRuns: 3,
    });
    expect(next.appearance).toMatchObject({
      lightThemeId: "moss",
      darkThemeId: "kivo",
      colorScheme: "dark",
    });
    expect(next.maxConcurrentRuns).toBe(3);
    expect(() => applySettingsPatch(base, { maxConcurrentRuns: 9 })).toThrow();
  });

  test("old settings with one themeId give it to both looks (T27)", () => {
    const store = createMemoryStore();
    const base = loadSettings(store, { timeZone: "UTC", memoryGb: 16 });
    const { lightThemeId: _l, darkThemeId: _d, ...oldLook } = base.appearance;
    store.settings.put({ ...base, appearance: { ...oldLook, themeId: "canyon" } } as never);
    const loaded = loadSettings(store, { timeZone: "UTC", memoryGb: 16 });
    expect(loaded.appearance.lightThemeId).toBe("canyon");
    expect(loaded.appearance.darkThemeId).toBe("canyon");
    expect("themeId" in loaded.appearance).toBe(false);
    expect(store.settings.get()?.appearance).toEqual(loaded.appearance);
    // A value already set wins over the old one.
    expect(migrateAppearance({ themeId: "moss", darkThemeId: "paper" })).toEqual({
      lightThemeId: "moss",
      darkThemeId: "paper",
    });
    expect(migrateAppearance(null)).toEqual({});
  });

  test("settings from before T35 get notifications, shortcuts, and new-bot defaults", () => {
    const store = createMemoryStore();
    const base = loadSettings(store, { timeZone: "UTC", memoryGb: 16 });
    const {
      notifications: _n,
      shortcuts: _s,
      newBotDefaults: _d,
      ...old
    } = {
      ...base,
      defaultPermissionMode: "auto_edit" as const,
    };
    store.settings.put(old as typeof base);
    const loaded = loadSettings(store, { timeZone: "UTC", memoryGb: 16 });
    expect(loaded.notifications).toEqual({ finished: false, needsYou: true, failed: true });
    expect(loaded.shortcuts).toEqual({});
    // A new bot's mode starts as the mode the user already chose.
    expect(loaded.newBotDefaults).toEqual({
      mode: "auto_edit",
      connectionId: null,
      model: null,
      helpers: true,
    });
    expect(loaded.defaultPermissionMode).toBe("auto_edit");
    expect(store.settings.get()?.notifications).toEqual(loaded.notifications);
  });

  test("the T35 migration keeps valid parts and drops broken ones", () => {
    const defaults = loadSettings(createMemoryStore(), { timeZone: "UTC", memoryGb: 16 });
    const out = migrateT35(
      {
        notifications: { finished: true, needsYou: "yes" },
        shortcuts: { palette: "mod+p", "bad-name": "mod+x", board: "mod+ b", handOff: 3 },
        newBotDefaults: { connectionId: "codex", model: "", helpers: false },
      },
      defaults,
    );
    expect(out.notifications).toEqual({ finished: true, needsYou: true, failed: true });
    expect(out.shortcuts).toEqual({ palette: "mod+p" });
    expect(out.newBotDefaults).toEqual({
      mode: "ask",
      connectionId: "codex",
      model: null,
      helpers: false,
    });
    expect(migrateT35(null, defaults).shortcuts).toEqual({});
    // A map larger than the schema allows keeps its first 64, and the settings still load.
    const big = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`name${i}`, "mod+k"]));
    expect(Object.keys(migrateT35({ shortcuts: big }, defaults).shortcuts)).toHaveLength(64);
    const store = createMemoryStore();
    const base = loadSettings(store, { timeZone: "UTC", memoryGb: 16 });
    store.settings.put({ ...base, userName: "Dev", shortcuts: big });
    expect(loadSettings(store, { timeZone: "UTC", memoryGb: 16 }).userName).toBe("Dev");
  });

  test("a patch merges notifications and new-bot defaults, and keeps the two modes equal", () => {
    const base = loadSettings(createMemoryStore(), { timeZone: "UTC", memoryGb: 16 });
    const a = applySettingsPatch(base, { notifications: { finished: true } });
    expect(a.notifications).toEqual({ finished: true, needsYou: true, failed: true });
    const b = applySettingsPatch(a, { newBotDefaults: { mode: "read_only", helpers: false } });
    expect(b.newBotDefaults).toMatchObject({
      mode: "read_only",
      helpers: false,
      connectionId: null,
    });
    expect(b.defaultPermissionMode).toBe("read_only");
    const c = applySettingsPatch(b, { defaultPermissionMode: "auto_edit" });
    expect(c.newBotDefaults.mode).toBe("auto_edit");
    // The shortcut map is replaced whole, so a reset row is a map without that name.
    const d = applySettingsPatch(c, { shortcuts: { palette: "mod+p", board: "mod+alt+b" } });
    expect(applySettingsPatch(d, { shortcuts: { board: "mod+alt+b" } }).shortcuts).toEqual({
      board: "mod+alt+b",
    });
    expect(() => applySettingsPatch(d, { shortcuts: { palette: "mod+ p" } })).toThrow();
  });

  test("settings from before T51 get the daily update check, on", () => {
    const store = createMemoryStore();
    const base = loadSettings(store, { timeZone: "UTC", memoryGb: 16 });
    expect(base.updates).toEqual({ dailyCheck: true });
    const { updates: _gone, ...old } = base;
    store.settings.put({ ...old, userName: "Dev" } as typeof base);
    const loaded = loadSettings(store, { timeZone: "UTC", memoryGb: 16 });
    expect(loaded.updates).toEqual({ dailyCheck: true });
    expect(loaded.userName).toBe("Dev");
    // A broken value gets the default and keeps every other setting.
    expect(migrateUpdates({ updates: { dailyCheck: "no" } }, base)).toEqual({ dailyCheck: true });
    expect(migrateUpdates({ updates: { dailyCheck: false } }, base)).toEqual({ dailyCheck: false });
    expect(applySettingsPatch(base, { updates: { dailyCheck: false } }).updates).toEqual({
      dailyCheck: false,
    });
  });
});
