import type { Connection } from "@kivobot/contracts";
import type {
  EngineAdapter,
  EngineEvent,
  EngineSession,
  ProbeResult,
  SessionContext,
  TurnInput,
} from "@kivobot/engine-kit";

// A fake engine that a test drives one event at a time, for the run lifecycle tests.
// The mock engine plays whole scenarios; this one waits for the test.

class Channel implements AsyncIterable<EngineEvent> {
  private items: EngineEvent[] = [];
  private waiting: ((r: IteratorResult<EngineEvent>) => void) | null = null;
  closed = false;

  push(event: EngineEvent): void {
    if (this.closed) return;
    if (this.waiting) {
      const resolve = this.waiting;
      this.waiting = null;
      resolve({ value: event, done: false });
    } else {
      this.items.push(event);
    }
    if (event.type === "turn_end") this.close();
  }

  close(): void {
    this.closed = true;
    if (this.waiting && this.items.length === 0) {
      const resolve = this.waiting;
      this.waiting = null;
      resolve({ value: undefined, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<EngineEvent> {
    return {
      next: () => {
        const item = this.items.shift();
        if (item) return Promise.resolve({ value: item, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => {
          this.waiting = resolve;
        });
      },
    };
  }
}

export class ScriptedSession implements EngineSession {
  readonly turns: TurnInput[] = [];
  readonly approvals: Array<{ requestId: string; decision: string; message?: string }> = [];
  readonly answers: Array<{ requestId: string; answers: Record<string, string[]> }> = [];
  interrupts = 0;
  disposed = false;
  /** When true, `interrupt()` ends the turn as interrupted, the way a real engine does. */
  honoursInterrupt = true;
  private channel: Channel | null = null;
  private exited = false;

  constructor(
    readonly ctx: SessionContext,
    private readonly group: number | null,
  ) {}

  /** The process group, like the Claude adapter's sessions. */
  pgid(): number | null {
    return this.group;
  }

  engineSessionId(): string | null {
    return this.ctx.resumeId ?? `scripted-${this.ctx.botId}`;
  }

  get inTurn(): boolean {
    return this.channel !== null && !this.channel.closed;
  }

  runTurn(input: TurnInput): AsyncIterable<EngineEvent> {
    this.turns.push(input);
    this.channel = new Channel();
    if (this.turns.length === 1) {
      this.channel.push({ type: "session", engineSessionId: this.engineSessionId() ?? "" });
    }
    return this.channel;
  }

  emit(event: EngineEvent): void {
    this.channel?.push(event);
  }

  end(status: "completed" | "interrupted" | "failed" = "completed", code?: string): void {
    this.emit({
      type: "turn_end",
      status,
      ...(code ? { error: { code, message: `The turn failed: ${code}.` } } : {}),
    });
  }

  /** The engine process dies: the turn fails with `engine_exited`, then the exit is reported. */
  crash(code = 1): void {
    this.end("failed", "engine_exited");
    this.exit(code);
  }

  /** The process exits without ending the turn. */
  exit(code = 1): void {
    if (this.exited) return;
    this.exited = true;
    this.ctx.onExit({ kind: "exited", code, signal: null });
  }

  async respondApproval(requestId: string, decision: string, message?: string): Promise<void> {
    this.approvals.push({ requestId, decision, ...(message === undefined ? {} : { message }) });
  }

  async answerQuestion(requestId: string, answers: Record<string, string[]>): Promise<void> {
    this.answers.push({ requestId, answers });
  }

  async interrupt(): Promise<void> {
    this.interrupts++;
    if (this.honoursInterrupt && this.inTurn) this.end("interrupted");
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.channel?.close();
    if (!this.exited) {
      this.exited = true;
      this.ctx.onExit({ kind: "disposed" });
    }
  }
}

export class ScriptedAdapter implements EngineAdapter {
  readonly kind = "mock" as const;
  readonly sessions: ScriptedSession[] = [];
  /** The process group each new session reports, or null for none. */
  nextGroup: number | null = null;
  private gate: Promise<void> | null = null;

  async probe(): Promise<ProbeResult> {
    throw new Error("not used");
  }

  async listModels(_connection: Connection) {
    return [];
  }

  signInCommand() {
    return null;
  }

  /** Makes `openSession` wait until the returned function is called. */
  holdOpen(): () => void {
    let release: () => void = () => {};
    this.gate = new Promise((resolve) => {
      release = () => {
        this.gate = null;
        resolve();
      };
    });
    return release;
  }

  async openSession(ctx: SessionContext): Promise<EngineSession> {
    if (this.gate) await this.gate;
    const session = new ScriptedSession(ctx, this.nextGroup);
    this.sessions.push(session);
    return session;
  }

  last(): ScriptedSession {
    const session = this.sessions.at(-1);
    if (!session) throw new Error("no session was opened");
    return session;
  }
}
