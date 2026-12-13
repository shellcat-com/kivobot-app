import type {
  Connection,
  LiveEvent,
  ModelInfo,
  RpcMethod,
  RpcParams,
  RpcResult,
} from "@kivobot/contracts";
import { emitLive } from "../client/live";
import { setSocket } from "../client/rpc";
import { type KivoSocket, RequestError } from "../client/socket";
import { useAppStore } from "../state/store";
import { fixtureConnections, fixtureModels } from "./connections";
import type { FixtureScenario } from "./flag";

// Answers `connections.*` and `terminal.*` from fixture data while the dev flag is on.
// Every other method goes to the daemon. The fixture rows sit in the store beside the
// daemon's own (the mock connections), so bots on a mock connection still really run.

type Handler = (params: never) => unknown;

interface FixtureState {
  connections: Map<string, Connection>;
  models: Record<string, ModelInfo[]>;
  terminals: Map<string, { connectionId: string; timers: ReturnType<typeof setTimeout>[] }>;
}

let state: FixtureState | null = null;

function fail(code: "not_found" | "invalid", message: string): never {
  throw new RequestError({ code, message });
}

function live(event: LiveEvent): void {
  useAppStore.getState().live(event);
  emitLive(event);
}

/** Puts the fixture rows into the store, over whatever the daemon sent for the same ids. */
function push(): void {
  if (!state) return;
  const rows = Object.fromEntries(state.connections);
  useAppStore.setState((s) => ({ connections: { ...s.connections, ...rows } }));
}

function connectionOrStore(id: string): Connection {
  const own = state?.connections.get(id);
  if (own) return own;
  const stored = useAppStore.getState().connections[id];
  if (!stored) fail("not_found", "That provider is not in the list.");
  return stored;
}

function save(connection: Connection): Connection {
  if (!state) return connection;
  if (state.connections.has(connection.id)) {
    state.connections.set(connection.id, connection);
    push();
  } else {
    // A daemon row (a mock). Keep the change on this page only.
    useAppStore.setState((s) => ({
      connections: { ...s.connections, [connection.id]: connection },
    }));
  }
  return connection;
}

function allConnections(real: Connection[]): Connection[] {
  const own = state ? [...state.connections.values()] : [];
  const ids = new Set(own.map((c) => c.id));
  return [...real.filter((c) => !ids.has(c.id)), ...own];
}

function startTerminal(connectionId: string): string {
  if (!state) fail("invalid", "Fixtures are off.");
  const id = `fixture-term-${connectionId}-${Date.now().toString(36)}`;
  const connection = connectionOrStore(connectionId);
  const write = (data: string, after: number) =>
    setTimeout(() => live({ type: "terminal.data", terminalId: id, data }), after);
  const timers = [
    write(`$ ${connection.label.toLowerCase().replace(/\s+/g, "")} login\r\n`, 300),
    write("Opening your browser to finish signing in.\r\n", 700),
    write("Waiting for the browser. Press Enter here when you are done.\r\n", 1100),
  ];
  state.terminals.set(id, { connectionId, timers });
  return id;
}

function finishTerminal(id: string, code: number): void {
  const term = state?.terminals.get(id);
  if (!state || !term) return;
  for (const timer of term.timers) clearTimeout(timer);
  state.terminals.delete(id);
  if (code === 0) {
    const connection = connectionOrStore(term.connectionId);
    save({
      ...connection,
      state: "connected",
      signInMethod: "plan",
      planLabel: connection.kind === "codex" ? "Plus plan" : connection.planLabel,
      billing: connection.billing === "unknown" ? "plan" : connection.billing,
      lastCheckedAt: new Date().toISOString(),
      error: null,
    });
  }
  live({ type: "terminal.exit", terminalId: id, code });
}

const handlers: Partial<Record<RpcMethod, Handler>> = {
  "connections.models": (p: RpcParams<"connections.models">) => {
    connectionOrStore(p.connectionId);
    return { models: state?.models[p.connectionId] ?? [] };
  },
  "connections.update": (p: RpcParams<"connections.update">) => {
    const c = connectionOrStore(p.id);
    return save({
      ...c,
      ...(p.enabled === undefined ? {} : { enabled: p.enabled }),
      ...(p.displayName === undefined ? {} : { displayName: p.displayName }),
      ...(p.binaryPathOverride === undefined ? {} : { binaryPathOverride: p.binaryPathOverride }),
    });
  },
  "connections.setModelPrefs": (p: RpcParams<"connections.setModelPrefs">) => {
    if (!state) return { models: [] };
    const list = state.models[p.connectionId] ?? [];
    if (!list.some((m) => m.id === p.modelId)) fail("not_found", "That model is not in the list.");
    state.models[p.connectionId] = list.map((m) =>
      m.id === p.modelId
        ? {
            ...m,
            ...(p.favorite === undefined ? {} : { favorite: p.favorite }),
            ...(p.hidden === undefined ? {} : { hidden: p.hidden }),
          }
        : m,
    );
    return { models: state.models[p.connectionId] };
  },
  "connections.signIn": (p: RpcParams<"connections.signIn">) => ({
    terminalId: startTerminal(p.connectionId),
  }),
  "connections.remove": (p: RpcParams<"connections.remove">) => {
    if (state?.connections.delete(p.connectionId)) {
      useAppStore.setState((s) => {
        const { [p.connectionId]: _gone, ...rest } = s.connections;
        return { connections: rest };
      });
    }
    return { ok: true };
  },
  "connections.add": (p: RpcParams<"connections.add">) => {
    if (!state) fail("invalid", "Fixtures are off.");
    const fresh = fixtureConnections("default").find((c) => (c.preset ?? c.id) === p.preset);
    if (!fresh) fail("invalid", "KivoBot does not know that provider.");
    state.connections.set(fresh.id, fresh);
    push();
    return fresh;
  },
  "terminal.input": (p: RpcParams<"terminal.input">) => {
    if (!state?.terminals.has(p.terminalId)) fail("not_found", "That terminal has closed.");
    if (p.data.includes("\r")) {
      live({ type: "terminal.data", terminalId: p.terminalId, data: "\r\nSigned in.\r\n" });
      setTimeout(() => finishTerminal(p.terminalId, 0), 300);
    } else if (p.data === "\u0003") {
      live({ type: "terminal.data", terminalId: p.terminalId, data: "^C\r\n" });
      setTimeout(() => finishTerminal(p.terminalId, 130), 100);
    } else {
      live({ type: "terminal.data", terminalId: p.terminalId, data: p.data });
    }
    return { ok: true };
  },
  "terminal.resize": () => ({ ok: true }),
  "terminal.close": (p: RpcParams<"terminal.close">) => {
    const term = state?.terminals.get(p.terminalId);
    if (term) for (const timer of term.timers) clearTimeout(timer);
    state?.terminals.delete(p.terminalId);
    return { ok: true };
  },
};

/** Methods that ask the daemon first, then add the fixture rows. */
async function merged<M extends RpcMethod>(
  socket: KivoSocket,
  method: M,
  params: RpcParams<M>,
): Promise<RpcResult<M>> {
  let real: Connection[] = [];
  try {
    const answer = (await socket.request("connections.list", {})) as { connections: Connection[] };
    real = answer.connections;
  } catch {
    real = Object.values(useAppStore.getState().connections);
  }
  if (method === "connections.refresh" && state) {
    const at = new Date().toISOString();
    for (const [id, c] of state.connections) {
      state.connections.set(id, { ...c, lastCheckedAt: c.state === "checking" ? null : at });
    }
    push();
  }
  void params;
  return { connections: allConnections(real) } as RpcResult<M>;
}

/**
 * Wraps the page's socket so fixture methods answer locally. Call once, after `startSync`.
 * Returns a function that puts the real socket back.
 */
export function installFixtures(socket: KivoSocket, scenario: FixtureScenario): () => void {
  state = {
    connections: new Map(fixtureConnections(scenario).map((c) => [c.id, c])),
    models: fixtureModels(),
    terminals: new Map(),
  };
  const wrapped = {
    request<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResult<M>> {
      if (method === "connections.list" || method === "connections.refresh") {
        return merged(socket, method, params);
      }
      const handler = handlers[method];
      if (!handler) return socket.request(method, params);
      try {
        return Promise.resolve(handler(params as never) as RpcResult<M>);
      } catch (error) {
        return Promise.reject(error);
      }
    },
  } as unknown as KivoSocket;
  setSocket(wrapped);
  push();
  // A full resync replaces the connections. Put the fixture rows back each time.
  const unsubscribe = useAppStore.subscribe((s, prev) => {
    if (s.connections === prev.connections || !state) return;
    if (
      [...state.connections.keys()].some((id) => s.connections[id] !== state?.connections.get(id))
    ) {
      push();
    }
  });
  return () => {
    unsubscribe();
    setSocket(socket);
    state = null;
  };
}

/** For tests: the fixture state is active. */
export function fixturesInstalled(): boolean {
  return state !== null;
}
