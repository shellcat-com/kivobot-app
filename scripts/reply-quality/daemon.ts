// Starts a scratch kivobotd for the harness and talks to it over the WebSocket (master plan
// 6.2), following scripts/demo-seed.ts. The daemon always runs on a data folder inside
// .kivobot-dev/ and is stopped by pid at the end.

import { join } from "node:path";
import type { AppEvent, LiveEvent, RpcMethod } from "../../packages/contracts/src/index";
import { assertScratchDataDir } from "./policy";

export const ROOT = join(import.meta.dir, "..", "..");

type Waiter = { resolve: (v: unknown) => void; reject: (e: Error) => void };

export class Client {
  private nextId = 1;
  private readonly pending = new Map<number, Waiter>();
  private readonly eventListeners = new Set<(e: AppEvent) => void>();
  private readonly liveListeners = new Set<(e: LiveEvent) => void>();
  private constructor(private readonly ws: WebSocket) {}

  static async connect(origin: string, cookie: string): Promise<Client> {
    const ws = new WebSocket(`${origin.replace("http", "ws")}/ws`, {
      headers: { origin, cookie },
    } as unknown as string[]);
    const client = new Client(ws);
    ws.addEventListener("message", (msg) => client.onFrame(JSON.parse(String(msg.data))));
    ws.addEventListener("close", () => {
      for (const w of client.pending.values()) w.reject(new Error("The daemon closed the socket."));
      client.pending.clear();
    });
    await new Promise<void>((ok, fail) => {
      ws.addEventListener("open", () => ok(), { once: true });
      ws.addEventListener("error", () => fail(new Error("The daemon refused the connection.")), {
        once: true,
      });
    });
    return client;
  }

  call<T>(m: RpcMethod, p: unknown): Promise<T> {
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ t: "req", id, m, p }));
    return new Promise<T>((ok, fail) => {
      this.pending.set(id, { resolve: ok as (v: unknown) => void, reject: fail });
    });
  }

  onEvent(fn: (e: AppEvent) => void): () => void {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }

  onLive(fn: (e: LiveEvent) => void): () => void {
    this.liveListeners.add(fn);
    return () => this.liveListeners.delete(fn);
  }

  close(): void {
    this.ws.close();
  }

  private onFrame(frame: { t: string; id?: number; ok?: boolean; r?: unknown; e?: unknown }) {
    if (frame.t === "evt") {
      for (const fn of this.eventListeners) fn(frame.e as AppEvent);
      return;
    }
    if (frame.t === "live") {
      for (const fn of this.liveListeners) fn(frame.e as LiveEvent);
      return;
    }
    if (frame.t !== "res" || frame.id === undefined) return;
    const waiter = this.pending.get(frame.id);
    if (!waiter) return;
    this.pending.delete(frame.id);
    if (frame.ok) waiter.resolve(frame.r);
    else {
      const e = frame.e as { code?: string; message?: string } | undefined;
      waiter.reject(new Error(`${e?.code}: ${e?.message}`));
    }
  }
}

export interface ScratchDaemon {
  pid: number;
  client: Client;
  stop(): Promise<void>;
}

/**
 * Starts kivobotd on `port` with the scratch data and workspace folders, signs in with the
 * launch key, and subscribes to events. Refuses a data folder outside .kivobot-dev/.
 */
export async function startDaemon(opts: {
  dataDir: string;
  workspaceDir: string;
  port: number;
  logFile: string;
  /** Dev mode with only the mock engines, to try the harness. */
  mock?: boolean;
}): Promise<ScratchDaemon> {
  const dataDir = assertScratchDataDir(opts.dataDir, ROOT);
  const daemon = Bun.spawn(["bun", "run", join(ROOT, "apps/daemon/src/main.ts")], {
    cwd: ROOT,
    env: {
      ...process.env,
      KIVOBOT_PORT: String(opts.port),
      KIVOBOT_DATA_DIR: dataDir,
      KIVOBOT_WORKSPACE_DIR: opts.workspaceDir,
      KIVOBOT_OPEN: "0",
      ...(opts.mock ? { KIVOBOT_DEV: "1", KIVOBOT_ENGINES: "none" } : { KIVOBOT_DEV: "0" }),
      // The daemon stops by itself if the harness dies without stopping it.
      KIVOBOT_EXIT_WITH_PARENT: "1",
      KIVOBOT_PARENT_PID: String(process.pid),
    },
    stdout: "pipe",
    stderr: Bun.file(opts.logFile),
  });

  const stop = async () => {
    if (daemon.exitCode === null && !daemon.killed) daemon.kill("SIGTERM");
    const timer = setTimeout(() => daemon.kill("SIGKILL"), 15_000);
    await daemon.exited;
    clearTimeout(timer);
  };

  try {
    let printed = "";
    const reader = daemon.stdout.getReader();
    const decoder = new TextDecoder();
    let launch: URL | null = null;
    const deadline = Date.now() + 60_000;
    while (launch === null) {
      if (Date.now() > deadline) throw new Error("The daemon did not start within a minute.");
      const { value, done } = await reader.read();
      if (done) throw new Error(`The daemon stopped while starting.\n${printed}`);
      printed += decoder.decode(value, { stream: true });
      if (/already running/i.test(printed)) {
        throw new Error("Another KivoBot already runs on this data folder.");
      }
      const match = /Open (http:\/\/\S+)/.exec(printed);
      if (match?.[1]) launch = new URL(match[1]);
    }
    void (async () => {
      // Keep the pipe drained so the daemon never blocks on a full buffer.
      for (;;) if ((await reader.read()).done) return;
    })();

    const origin = launch.origin;
    const res = await fetch(`${origin}/auth/exchange`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ key: launch.hash.replace("#k=", "") }),
    });
    if (res.status !== 200) throw new Error(`Sign-in to the daemon failed with ${res.status}.`);
    const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const client = await Client.connect(origin, cookie);
    const snapshot = await client.call<{ lastSeq: number }>("app.snapshot", {});
    await client.call("app.subscribe", { sinceSeq: snapshot.lastSeq });
    return {
      pid: daemon.pid,
      client,
      stop: async () => {
        client.close();
        await stop();
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** True while a process with this pid exists. */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
