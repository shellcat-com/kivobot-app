// What the supervisor needs from the operating system. The daemon passes the real ones from
// `./system`. Tests pass the fakes from `./fakes`.

export interface ProcessMember {
  pid: number;
  /** When the process started, in ms since the epoch. null when it could not be read. */
  startedAt: number | null;
}

export interface ProcessInspector {
  /** The start time the OS reports for a running process, as text. null when it is not running. */
  startKey(pid: number): string | null;
  /** The time a start key names, in ms since the epoch. null when it cannot be read. */
  startTime(key: string): number | null;
  /** The live members of a process group. Empty when the group is gone. */
  groupMembers(pgid: number): ProcessMember[];
  /**
   * Ends a whole process group: SIGTERM, then SIGKILL after a short grace. Before each signal
   * it checks that the leader, if it still runs, has this start key. Otherwise it does nothing.
   */
  killGroup(pgid: number, leaderStartKey: string): void;
}

export interface MemoryPressureReader {
  /** `kern.memorystatus_vm_pressure_level`, or null when it cannot be read. */
  level(): number | null;
}

/** Keeps the Mac awake while held (`caffeinate -i`). */
export interface KeepAwake {
  hold(): void;
  release(): void;
}

export interface SupervisorPorts {
  inspector: ProcessInspector;
  pressure: MemoryPressureReader;
  keepAwake: KeepAwake;
}

/** Ports that do nothing: no processes, no pressure, no keep-awake. */
export const INERT_PORTS: SupervisorPorts = {
  inspector: {
    startKey: () => null,
    startTime: () => null,
    groupMembers: () => [],
    killGroup: () => {},
  },
  pressure: { level: () => null },
  keepAwake: { hold: () => {}, release: () => {} },
};
