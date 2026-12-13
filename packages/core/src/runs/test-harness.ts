import type {
  AppEvent,
  Item,
  LiveEvent,
  RunStatus,
  Settings,
  SettingsPatch,
} from "@kivobot/contracts";
import type { EngineAdapter } from "@kivobot/engine-kit";
import { FakeClock } from "../clock";
import type { Flags } from "../permissions";
import type { CoreStore, RunRecord } from "../ports";
import { type FakePorts, fakeSupervisorPorts } from "../supervisor";
import { createMemoryStore, type TestRuntime, testRuntime } from "../testing";
import { ScriptedAdapter } from "./scripted-engine";

// A runtime for the lifecycle tests: the in-memory store, a fake clock, fake supervisor
// ports, and a scripted engine on Mock A and Mock B. Mock C is not installed.

export const avatar = { shape: "crane", color: "teal" } as const;

export interface HarnessOptions {
  store?: CoreStore;
  clock?: FakeClock;
  ports?: FakePorts;
  settings?: SettingsPatch;
  flags?: Flags;
  /** Play the built-in mock scenarios instead of the scripted engine. */
  mock?: boolean;
  /** Carry the transition log over from an earlier harness (a restart). */
  transitions?: Array<[RunStatus, RunStatus]>;
  lastStatus?: Map<string, RunStatus>;
  extra?: Record<string, EngineAdapter>;
}

export interface Harness extends TestRuntime {
  clock: FakeClock;
  ports: FakePorts;
  engine: ScriptedAdapter;
  engineB: ScriptedAdapter;
  events: AppEvent[];
  live: LiveEvent[];
  transitions: Array<[RunStatus, RunStatus]>;
  lastStatus: Map<string, RunStatus>;
  bot: ReturnType<TestRuntime["runtime"]["bots"]["create"]>;
  send(
    text: string,
    extra?: { botId?: string; sendNow?: boolean },
  ): ReturnType<TestRuntime["runtime"]["orchestrator"]["send"]>;
  newBot(name: string, connectionId?: string): Harness["bot"];
  status(runId: string): RunStatus | undefined;
  run(runId: string): RunRecord;
  /** Lets the orchestrator's pending promise steps run. */
  flush(): Promise<void>;
  until(check: () => boolean, label?: string): Promise<void>;
  chat(botId?: string): Item[];
  /**
   * A new runtime on the same store and clock, as after a daemon restart. `beforeStart` runs
   * between the old runtime's stop and the new one's start.
   */
  restart(options?: HarnessOptions, beforeStart?: () => void): Promise<Harness>;
  settings(patch: SettingsPatch): Settings;
}

export function harness(options: HarnessOptions = {}): Harness {
  const store = options.store ?? createMemoryStore();
  const clock = options.clock ?? new FakeClock();
  const ports = options.ports ?? fakeSupervisorPorts();
  const engine = new ScriptedAdapter();
  const engineB = new ScriptedAdapter();
  const adapters: Record<string, EngineAdapter> = options.mock
    ? { ...(options.extra ?? {}) }
    : { "mock-a": engine, "mock-b": engineB, ...(options.extra ?? {}) };
  const t = testRuntime({
    store,
    clock,
    delayScale: 0,
    adapters,
    overrides: { supervisor: ports, ...(options.flags ? { flags: options.flags } : {}) },
  });
  const events: AppEvent[] = [];
  const live: LiveEvent[] = [];
  const transitions = options.transitions ?? [];
  const lastStatus = options.lastStatus ?? new Map<string, RunStatus>();
  t.runtime.hub.subscribe({
    event: (_seq, event) => {
      events.push(event);
      if (event.type !== "run.updated") return;
      const before = lastStatus.get(event.run.id);
      if (before !== undefined && before !== event.run.status) {
        transitions.push([before, event.run.status]);
      }
      lastStatus.set(event.run.id, event.run.status);
    },
    live: (event) => live.push(event),
  });
  if (options.settings) t.runtime.setSettings(options.settings);
  t.runtime.start();
  const existing = store.bots.list().find((b) => b.name === "Kivo");
  const bot = existing ?? t.runtime.bots.create({ name: "Kivo", avatar, connectionId: "mock-a" });
  let n = 0;
  const h: Harness = {
    ...t,
    clock,
    ports,
    engine,
    engineB,
    events,
    live,
    transitions,
    lastStatus,
    bot,
    send: (text, extra = {}) =>
      t.runtime.orchestrator.send({
        botId: extra.botId ?? bot.id,
        text,
        clientId: `c${++n}-${clock.now()}`,
        ...(extra.sendNow ? { sendNow: true } : {}),
      }),
    newBot: (name, connectionId = "mock-b") =>
      t.runtime.bots.create({ name, avatar, connectionId }),
    status: (runId) => store.runs.get(runId)?.status,
    run: (runId) => {
      const record = store.runs.get(runId);
      if (!record) throw new Error(`no run ${runId}`);
      return record;
    },
    async flush() {
      for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    },
    async until(check, label = "condition") {
      for (let i = 0; i < 400; i++) {
        if (check()) return;
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      throw new Error(`timed out waiting for ${label}`);
    },
    chat: (botId = bot.id) => store.items.history(botId, { limit: 200, mainChatOnly: true }).items,
    async restart(next = {}, beforeStart) {
      await t.runtime.stop();
      beforeStart?.();
      return harness({ store, clock, transitions, lastStatus, ...next });
    },
    settings: (patch) => t.runtime.setSettings(patch),
  };
  return h;
}
