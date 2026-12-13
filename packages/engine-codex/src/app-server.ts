// Starts one `codex app-server` child in its own process group and connects the JSON-RPC
// client to its stdio. The probe, the model list, and every bot session use it.

import { type EngineProcess, spawnEngine } from "@kivobot/engine-kit/process";
import type { InitializeParams } from "./generated/InitializeParams";
import type { InitializeResponse } from "./generated/InitializeResponse";
import { RpcClient, type RpcClientOptions, type RpcMessage } from "./rpc";

export const CLIENT_INFO = { name: "kivobot", title: "KivoBot", version: "0.1.0" } as const;

export type Observer = (dir: "in" | "out", msg: RpcMessage) => void;

export interface AppServerOptions {
  /** The program and any arguments before `app-server`, usually just the codex binary. */
  command: string[];
  cwd: string;
  env: Record<string, string | undefined>;
  onNotification?: RpcClientOptions["onNotification"];
  onServerRequest?: RpcClientOptions["onServerRequest"];
  observe?: Observer;
  /** Called once, after stdout has closed and the process has exited. */
  onClosed?(code: number | null, signal: string | null): void;
  requestTimeoutMs?: number;
}

export interface AppServer {
  readonly proc: EngineProcess;
  readonly rpc: RpcClient;
  /** Resolves after stdout has closed and the process has exited. */
  readonly closed: Promise<{ code: number | null; signal: string | null }>;
  /** The last line Codex wrote to stderr, cut to 300 characters. */
  lastStderrLine(): string;
}

export function startAppServer(options: AppServerOptions): AppServer {
  let signal: string | null = null;
  let code: number | null = null;
  const proc = spawnEngine({
    argv: [...options.command, "app-server"],
    cwd: options.cwd,
    // spawnEngine removes the API-key variables (master plan 4.4, rule 2).
    env: options.env,
    onExit(exitCode, exitSignal) {
      code = exitCode;
      signal = exitSignal;
    },
  });
  const rpc = new RpcClient({
    write: (line) => proc.write(`${line}\n`),
    onNotification: options.onNotification,
    onServerRequest: options.onServerRequest,
    onMessage: options.observe,
    timeoutMs: options.requestTimeoutMs,
  });
  const pump = (async () => {
    try {
      for await (const line of proc.lines()) rpc.handleLine(line);
    } catch {
      // The pipe broke. The exit handling below reports it.
    }
  })();
  const closed = Promise.all([pump, proc.exited.catch(() => null)]).then(([, exitCode]) => {
    // Bun's exit callback can run after `exited` resolves. Take what `exited` gave, and the
    // signal from the process itself.
    code = code ?? exitCode;
    signal = signal ?? (proc.proc.signalCode === null ? null : String(proc.proc.signalCode));
    if (signal) code = null;
    rpc.close(
      signal
        ? `codex app-server stopped by ${signal}`
        : `codex app-server exited with code ${code}`,
    );
    options.onClosed?.(code, signal);
    return { code, signal };
  });
  return {
    proc,
    rpc,
    closed,
    lastStderrLine() {
      const lines = proc
        .stderrTail()
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      return (lines.at(-1) ?? "").slice(0, 300);
    },
  };
}

/** The handshake every connection starts with. */
export async function initialize(rpc: RpcClient, timeoutMs = 20_000): Promise<InitializeResponse> {
  const params: InitializeParams = {
    clientInfo: { ...CLIENT_INFO },
    capabilities: { experimentalApi: false, requestAttestation: false },
  };
  const result = await rpc.request<InitializeResponse>("initialize", params, timeoutMs);
  rpc.notify("initialized");
  return result;
}

/** Runs `fn` against a short-lived app-server and stops it afterwards. */
export async function withAppServer<T>(
  options: Omit<AppServerOptions, "onClosed">,
  fn: (rpc: RpcClient) => Promise<T>,
): Promise<T> {
  const server = startAppServer(options);
  try {
    await initialize(server.rpc);
    return await fn(server.rpc);
  } finally {
    server.rpc.close("done");
    await server.proc.kill(2000).catch(() => {});
  }
}
