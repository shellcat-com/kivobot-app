// @kivobot/screen: a browser per bot (M2, T42). playwright-core drives the Chromium the browser
// tests already cache; nothing is downloaded. The daemon makes one `ScreenManager` and attaches
// it as the port the browser tools use (`@kivobot/core/screen`).

export { type ChromiumPaths, findChromium } from "./chromium";
export type {
  BrowserDriver,
  BrowserHandle,
  Download,
  FieldInfo,
  Frame,
  LaunchOptions,
} from "./driver";
export { copyIn, FILE_LIMITS, FileRefused, workspaceFolder } from "./files";
export {
  type Resolved,
  ScreenError,
  ScreenManager,
  type ScreenManagerOptions,
  safeName,
} from "./manager";
export { browserMemory, sweepOrphans } from "./memory";
export { PASSWORD_GUARD } from "./password-guard";
export { playwrightDriver } from "./playwright";
export { type BotScreenState, ScreenFolders } from "./state";
