// Calendar and Reminders through KivoBot's EventKit helper (T44). See provider.ts.

export {
  BUILD_TIMEOUT_MS,
  type BuildPorts,
  type CommandResult,
  codesignArgv,
  EVENTKIT_SOURCE_DIR,
  findToolchain,
  HELPER_IDENTIFIER,
  HELPER_MIN_MACOS,
  HELPER_NAME,
  type HelperBuild,
  HelperBuilder,
  type HelperBuilderOptions,
  type HelperPlan,
  realBuildPorts,
  sourceHash,
  swiftcArgv,
  type Toolchain,
} from "./build";
export {
  EVENTKIT_CALL_TIMEOUT_MS,
  EVENTKIT_MAX_OUTPUT_BYTES,
  EventKitHelper,
  type EventKitHelperOptions,
  type EventKitOptions,
  eventKitHelper,
  HELPER_OPS,
  type HelperOp,
  type HelperReply,
  type HelperSource,
  helperRequest,
  parseHelperReply,
  refusingSource,
} from "./helper";
export { deniedMessage, EventKitAppProvider, type EventKitProviderOptions } from "./provider";
export { EVENTKIT_ENTITIES, type EventKitEntity, eventKitTools, helperInput } from "./tools";
