// @kivobot/core/supervisor: engine processes, keep-awake, memory pressure, idle sessions,
// the watchdog, and the crash-retry rule (master plan 4.5).

export {
  FakeInspector,
  FakeKeepAwake,
  type FakePorts,
  FakePressure,
  fakeSupervisorPorts,
} from "./fakes";
export {
  INERT_PORTS,
  type KeepAwake,
  type MemoryPressureReader,
  type ProcessInspector,
  type ProcessMember,
  type SupervisorPorts,
} from "./ports";
export { CRASH_CODES, forbidsRetry, NO_RETRY_TOOL_KINDS } from "./retry";
export {
  PRESSURE_HOLD_LEVEL,
  RunWatch,
  type RunWatchOptions,
  SILENCE_MS,
  Supervisor,
  type SupervisorDeps,
} from "./supervisor";
export {
  caffeinateKeepAwake,
  type GroupSignals,
  killGroupChecked,
  parseStartKey,
  systemMemoryPressure,
  systemProcessInspector,
  systemSupervisorPorts,
  windowsGroupMembers,
} from "./system";
