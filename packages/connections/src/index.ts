// @kivobot/connections: finds the engines on this Mac, reports their sign-in state, lists
// their models, and runs an engine's own sign-in command in a terminal (master plan 4.11).
// Install steps are plain data at @kivobot/connections/install, for the web app too.

export { BILLING_TEXT, type BillingLabel, billingLabelFor } from "./billing";
export { BUILD_CATALOG, type CatalogEntry, catalogEntry } from "./catalog";
export {
  errorLine,
  isStartErrorCode,
  START_ERROR_CODES,
  type StartErrorCode,
  startErrorText,
} from "./errors";
export { INSTALL_STEPS, type InstallSteps, installStepsFor } from "./install";
export {
  applyPref,
  cleanModels,
  mergePrefs,
  SHORT_LIST_MAX,
  type ShortModelList,
  shortList,
} from "./models";
export {
  FALLBACK_DIRS,
  findBinary,
  isExecutable,
  type ResolvePathOptions,
  resetPathCache,
  resolvePath,
  SHELL_TIMEOUT_MS,
} from "./path";
export { holdsIdentity, plainLine, redact, safeOrNull } from "./privacy";
export {
  inProcessProbe,
  type ProbeHandle,
  type ProbeRunner,
  subprocessProbe,
} from "./probe";
export { descendantsOf, killDescendants, listProcesses } from "./proctree";
export {
  type ConnectionPatch,
  ConnectionService,
  type ConnectionServiceDeps,
  MODEL_CACHE_MS,
  MODELS_TIMEOUT_MS,
  PROBE_TIMEOUT_MS,
  REMOVED_KEY,
} from "./service";
export { type OpenTerminal, TERMINAL_MAX_MS, type TerminalDeps, TerminalService } from "./terminal";
export { compatKey, isTestedVersion, testedVersions } from "./tested-versions";
