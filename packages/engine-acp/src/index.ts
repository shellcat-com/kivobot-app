// @kivobot/engine-acp: bots on any ACP agent, with OpenCode as the first preset.
// The OpenCode helpers are at @kivobot/engine-acp/opencode, the stdio bridge at
// @kivobot/engine-acp/bridge.

export {
  type AcpAdapter,
  type AcpAdapterOptions,
  createAcpAdapter,
  createAcpAdapters,
} from "./adapter";
export { AcpEventMapper, diffOf, toolKind, unifiedDiff } from "./map";
export { allInside, decidePermission, type PermissionDecision } from "./policy";
export {
  type AcpPreset,
  isPresetId,
  type ModelsInput,
  PRESET_IDS,
  PRESETS,
  type PresetId,
  type PresetSessionInput,
  presetFor,
} from "./presets";
export { ACP_CAPABILITIES, capabilitiesFor, OPENCODE_CAPABILITIES, probe } from "./probe";
export {
  type AcpSession,
  AcpStartError,
  type AcpStartErrorCode,
  instructionsBlock,
  openAcpSession,
  selectOption,
} from "./session";
