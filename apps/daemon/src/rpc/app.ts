import { freemem, type as osType, release, totalmem } from "node:os";
import { dirname, join } from "node:path";
import { type DoctorReport, PROTOCOL_VERSION } from "@kivobot/contracts";
import { groupsOf } from "@kivobot/core/groups";
import { MemoryService } from "@kivobot/core/memory";
import { memoryPressureLevel } from "@kivobot/engine-kit/platform";
import { tildePath, VERSION } from "../config";
import { connectionsOf } from "./connections";
import type { HandlerMap, RpcContext } from "./types";

// app.*: the snapshot, the event subscription, settings, the doctor report, and Stop all.

export const handlers: HandlerMap = {
  "app.snapshot": (_params, ctx) => {
    // T41: the group chats, with their roster rows.
    const snapshot = { ...ctx.runtime.snapshot(), groups: groupsOf(ctx.runtime).service.list() };
    // T40: each row with its launch settings, newest version, and update command.
    const service = connectionsOf(ctx.runtime);
    if (!service) return snapshot;
    return { ...snapshot, connections: snapshot.connections.map((c) => service.decorate(c)) };
  },
  "app.subscribe": (params, ctx) => ctx.subscribe(params.sinceSeq),
  "app.setSettings": (params, ctx) => {
    const { runtime, config } = ctx;
    const before = runtime.settings();
    const settings = runtime.setSettings(params);
    // The shared USER.md carries the user's name (master plan 4.8).
    if (settings.userName !== before.userName) {
      new MemoryService({
        dataDir: config.dataDir,
        store: runtime.store,
        hub: runtime.hub,
        clock: runtime.clock,
        settings: () => runtime.settings(),
        log: runtime.log,
      }).setUserName(before.userName, settings.userName);
    }
    // The first run just ended: the primary bot asks what it should own (J1).
    if (settings.onboardingDone && !before.onboardingDone)
      runtime.bots.greetUser(settings.userName);
    return settings;
  },
  "app.doctor": (_params, ctx) => doctorReport(ctx),
  "app.stopAll": (_params, ctx) => ({ stopped: ctx.runtime.orchestrator.stopAll() }),
};

/** sysctl on macOS, /proc/pressure on Linux, none on Windows (T55). */
function pressureLevel(): number | null {
  try {
    return memoryPressureLevel();
  } catch {
    return null;
  }
}

/** Versions, paths, connection states, and processes. No name, email, or token (master plan 7.5). */
export function doctorReport(ctx: RpcContext): DoctorReport {
  const { store, runtime, config } = ctx;
  const settings = runtime.settings();
  const queue = runtime.orchestrator.queueState();
  const now = Date.now();
  return {
    app: { version: VERSION, protocol: PROTOCOL_VERSION },
    runtime: { bun: Bun.version, os: `${osType()} ${release()}`, arch: process.arch },
    paths: {
      dataDir: tildePath(config.dataDir),
      database: tildePath(store.path),
      logs: tildePath(join(dirname(store.path), "logs")),
    },
    database: { ok: store.integrityOk(), sizeBytes: store.sizeBytes() },
    memory: {
      totalMb: Math.round(totalmem() / 1_048_576),
      freeMb: Math.round(freemem() / 1_048_576),
      pressureLevel: pressureLevel(),
    },
    connections: store.connections.list().map((c) => ({
      id: c.id,
      label: c.label,
      kind: c.kind,
      state: c.state,
      version: c.version,
      binaryPath: c.binaryPath === null ? null : tildePath(c.binaryPath),
    })),
    processes: store.engineProcesses.list().map((p) => ({
      pid: p.pid,
      botId: p.botId,
      connectionId: p.connectionId,
      startedAt: p.startedAt,
      memoryMb: null,
    })),
    queue: {
      active: queue.active,
      queued: queue.queued,
      maxConcurrent: settings.maxConcurrentRuns,
      paused: settings.paused,
    },
    nextRoutines: store.routines
      .listAll()
      .filter((r) => r.enabled && r.nextRunAt !== null && Date.parse(r.nextRunAt) >= now)
      .sort((a, b) => (a.nextRunAt ?? "").localeCompare(b.nextRunAt ?? ""))
      .slice(0, 5)
      .map((r) => ({
        routineId: r.id,
        botId: r.botId,
        name: r.name,
        nextRunAt: r.nextRunAt ?? "",
      })),
  };
}
