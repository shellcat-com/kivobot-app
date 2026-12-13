// The sign-in terminal (master plan 4.11 and 7.2). It runs the engine's own sign-in command in
// a pseudo-terminal (`Bun.Terminal`, spike Q5) and passes bytes both ways. The bytes are never
// parsed, logged, or stored: they go out as `terminal.data` live events, which are not stored.

import type { LiveEvent } from "@kivobot/contracts";
import { CoreError } from "@kivobot/core/errors";
import { newId } from "@kivobot/core/ids";
import type { Clock, Logger, TimerId } from "@kivobot/core/ports";

/** A sign-in terminal is killed after 10 minutes. */
export const TERMINAL_MAX_MS = 10 * 60 * 1000;
/** After SIGHUP, how long the command gets before SIGKILL. */
const KILL_GRACE_MS = 1_000;

export interface TerminalDeps {
  clock: Clock;
  log: Logger;
  /** Sends a live event. The daemon passes `hub.live`. */
  emit(event: LiveEvent): void;
  maxMs?: number;
}

export interface OpenTerminal {
  connectionId: string;
  argv: string[];
  env: Record<string, string>;
  cwd: string;
  cols?: number;
  rows?: number;
  /** Called once when the command has ended, for any reason. */
  onExit?(code: number): void;
}

interface Live {
  id: string;
  connectionId: string;
  proc: Bun.Subprocess;
  terminal: Bun.Terminal;
  timer: TimerId;
  closing: boolean;
  /** Resolves when the command has ended and `terminal.exit` has gone out. */
  done: Promise<void>;
}

export class TerminalService {
  private current: Live | null = null;
  private readonly maxMs: number;

  constructor(private readonly deps: TerminalDeps) {
    this.maxMs = deps.maxMs ?? TERMINAL_MAX_MS;
  }

  /** True while a sign-in terminal is open, or is closing and its command still runs. */
  isOpen(): boolean {
    return this.current !== null;
  }

  /** The open terminal's connection, or null. */
  openFor(): string | null {
    return this.current?.connectionId ?? null;
  }

  /**
   * Starts the command and returns the terminal id. Only one sign-in terminal runs at a time:
   * an older one is closed first, and the new one starts after the old command has ended.
   */
  async open(input: OpenTerminal): Promise<string> {
    while (this.current) await this.close(this.current.id);
    const id = newId(this.deps.clock.now());
    const decoder = new TextDecoder();
    let proc: Bun.Subprocess;
    try {
      proc = Bun.spawn(input.argv, {
        cwd: input.cwd,
        env: { ...input.env, TERM: "xterm-256color" },
        terminal: {
          cols: input.cols ?? 80,
          rows: input.rows ?? 24,
          data: (_t, bytes) => {
            const data = decoder.decode(bytes, { stream: true });
            if (data) this.deps.emit({ type: "terminal.data", terminalId: id, data });
          },
        },
      });
    } catch {
      this.deps.log.warn("terminal.start_failed", { connectionId: input.connectionId });
      throw new CoreError("engine_unavailable", "The sign-in command could not start.");
    }
    const terminal = proc.terminal;
    if (!terminal) {
      proc.kill("SIGKILL");
      throw new CoreError("internal", "The sign-in terminal could not open.");
    }
    const timer = this.deps.clock.setTimeout(() => {
      this.deps.log.info("terminal.timed_out", { terminalId: id });
      void this.close(id);
    }, this.maxMs);
    const live: Live = {
      id,
      connectionId: input.connectionId,
      proc,
      terminal,
      timer,
      closing: false,
      done: Promise.resolve(),
    };
    this.current = live;
    this.deps.log.info("terminal.opened", { terminalId: id, connectionId: input.connectionId });

    live.done = proc.exited.then((exitCode) => {
      const code = typeof exitCode === "number" ? exitCode : (proc.exitCode ?? 1);
      this.deps.clock.clearTimeout(live.timer);
      try {
        live.terminal.close();
      } catch {
        // Already closed.
      }
      if (this.current === live) this.current = null;
      this.deps.log.info("terminal.exited", { terminalId: id, code });
      this.deps.emit({ type: "terminal.exit", terminalId: id, code });
      input.onExit?.(code);
    });
    return id;
  }

  input(terminalId: string, data: string): void {
    this.get(terminalId).terminal.write(data);
  }

  resize(terminalId: string, cols: number, rows: number): void {
    this.get(terminalId).terminal.resize(cols, rows);
  }

  /**
   * Stops the command and its process group. Resolves when it has ended, after
   * `terminal.exit`. An unknown or ended terminal resolves at once.
   */
  close(terminalId: string): Promise<void> {
    const live = this.current?.id === terminalId ? this.current : null;
    if (!live) return Promise.resolve();
    if (live.closing) return live.done;
    live.closing = true;
    this.deps.clock.clearTimeout(live.timer);
    signal(live.proc.pid, "SIGHUP");
    const kill = setTimeout(() => {
      if (live.proc.exitCode === null && live.proc.signalCode === null) {
        signal(live.proc.pid, "SIGKILL");
      }
    }, KILL_GRACE_MS);
    void live.proc.exited.then(() => clearTimeout(kill));
    return live.done;
  }

  /** Closes the open terminal, if any. */
  closeAll(): Promise<void> {
    return this.current ? this.close(this.current.id) : Promise.resolve();
  }

  private get(terminalId: string): Live {
    const live = this.current;
    if (!live || live.id !== terminalId || live.closing) {
      throw new CoreError("not_found", "That sign-in terminal is closed.");
    }
    return live;
  }
}

/** Signals the process group, else the process. */
function signal(pid: number, sig: NodeJS.Signals): void {
  try {
    process.kill(-pid, sig);
  } catch {
    try {
      process.kill(pid, sig);
    } catch {
      // Already gone.
    }
  }
}
