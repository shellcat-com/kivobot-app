import type {
  KeepAwake,
  MemoryPressureReader,
  ProcessInspector,
  ProcessMember,
  SupervisorPorts,
} from "./ports";

// Fakes for the supervisor's ports. Other tasks' tests may use them too.

interface FakeProcess {
  pid: number;
  pgid: number;
  startKey: string;
  startedAt: number;
}

export class FakeInspector implements ProcessInspector {
  readonly processes = new Map<number, FakeProcess>();
  readonly killed: number[] = [];
  /** Groups it refused to kill because the leader's start key differed. */
  readonly refused: number[] = [];

  /** Adds a process. Its group is its own pid unless `pgid` says otherwise. */
  add(pid: number, startedAt: number, pgid = pid): void {
    this.processes.set(pid, { pid, pgid, startedAt, startKey: `start-${startedAt}` });
  }

  /** The leader exits. Other members of its group live on. */
  exit(pid: number): void {
    this.processes.delete(pid);
  }

  startKey(pid: number): string | null {
    return this.processes.get(pid)?.startKey ?? null;
  }

  startTime(key: string): number | null {
    const match = /^start-(\d+)$/.exec(key);
    return match ? Number(match[1]) : null;
  }

  groupMembers(pgid: number): ProcessMember[] {
    return [...this.processes.values()]
      .filter((p) => p.pgid === pgid)
      .map((p) => ({ pid: p.pid, startedAt: p.startedAt }));
  }

  killGroup(pgid: number, leaderStartKey: string): void {
    const leader = this.processes.get(pgid);
    if (leader && leader.startKey !== leaderStartKey) {
      this.refused.push(pgid);
      return;
    }
    this.killed.push(pgid);
    for (const p of [...this.processes.values()]) if (p.pgid === pgid) this.processes.delete(p.pid);
  }
}

export class FakePressure implements MemoryPressureReader {
  /** 1 is normal, 2 is warn, 4 is critical. */
  value: number | null = 1;
  reads = 0;
  level(): number | null {
    this.reads++;
    return this.value;
  }
}

export class FakeKeepAwake implements KeepAwake {
  holding = false;
  holds = 0;
  hold(): void {
    if (this.holding) return;
    this.holding = true;
    this.holds++;
  }
  release(): void {
    this.holding = false;
  }
}

export interface FakePorts extends SupervisorPorts {
  inspector: FakeInspector;
  pressure: FakePressure;
  keepAwake: FakeKeepAwake;
}

export function fakeSupervisorPorts(): FakePorts {
  return {
    inspector: new FakeInspector(),
    pressure: new FakePressure(),
    keepAwake: new FakeKeepAwake(),
  };
}
