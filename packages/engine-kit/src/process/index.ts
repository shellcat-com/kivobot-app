// @kivobot/engine-kit/process: starting, reading, and stopping engine processes.
export { KEY_VARS, type StripKeyVarsOptions, stripKeyVars } from "./env";
export { createLineSplitter, type LineSplitter, readLines } from "./lines";
export {
  type EngineProcess,
  groupAlive,
  type KillTreeOptions,
  killTree,
  type SpawnEngineOptions,
  spawnEngine,
} from "./spawn";
