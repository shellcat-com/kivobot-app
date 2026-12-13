// Loads every feature's `register.ts`, so a later feature fills its slots without editing
// the shell. A feature folder adds `features/<name>/register.ts` that calls `registerSlot`,
// `registerCommands`, or `registerSettingsPane` at the top level. main.tsx imports this
// file once, before the first render. Under `bun test` there is no Vite, so tests register
// what they need by hand.

if (typeof __KIVOBOT_VITE__ !== "undefined") {
  import.meta.glob(["../*/register.ts", "../*/register.tsx"], { eager: true });
}

export {};
