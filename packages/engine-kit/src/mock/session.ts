import type { Question } from "@kivobot/contracts";
import type { EngineEvent, EngineSession, SessionContext, TurnInput } from "../types";
import { McpClient } from "./mcp-client";
import { parseMockCommand } from "./parse";
import {
  type MockApprovalRequest,
  MockCrashed,
  type MockDecision,
  MockFailed,
  MockInterrupted,
  type Scenario,
  type ScenarioContext,
} from "./scenario";

export interface MockSessionOptions {
  label: string;
  scenarios: readonly Scenario[];
  /** The scenario for a message without `/mock`. */
  defaultScenario: string;
  /** Multiplies every wait. 0 runs without waiting. */
  delayScale: number;
}

type Waiter<T> = { resolve: (value: T) => void; reject: (error: Error) => void };

/** An async queue that one reader drains with `for await`. */
class EventQueue implements AsyncIterable<EngineEvent> {
  private items: EngineEvent[] = [];
  private waiting: ((r: IteratorResult<EngineEvent>) => void) | null = null;
  private closed = false;

  push(event: EngineEvent): void {
    if (this.closed) return;
    if (this.waiting) {
      const resolve = this.waiting;
      this.waiting = null;
      resolve({ value: event, done: false });
    } else {
      this.items.push(event);
    }
  }

  close(): void {
    this.closed = true;
    if (this.waiting) {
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

interface Turn {
  abort: AbortController;
  approvals: Map<string, Waiter<MockDecision>>;
  questions: Map<string, Waiter<Record<string, string[]>>>;
}

export class MockSession implements EngineSession {
  private engineId: string;
  private announced = false;
  private turn: Turn | null = null;
  private ended = false;
  private nextRequest = 1;
  private nextCall = 1;

  constructor(
    private readonly ctx: SessionContext,
    private readonly options: MockSessionOptions,
  ) {
    this.engineId = ctx.resumeId ?? `mock-session-${crypto.randomUUID()}`;
  }

  engineSessionId(): string | null {
    return this.announced ? this.engineId : null;
  }

  runTurn(input: TurnInput): AsyncIterable<EngineEvent> {
    if (this.ended) throw new Error("This mock session has ended.");
    if (this.turn) throw new Error("A turn is already running in this mock session.");
    const queue = new EventQueue();
    const turn: Turn = { abort: new AbortController(), approvals: new Map(), questions: new Map() };
    this.turn = turn;

    if (!this.announced) {
      this.announced = true;
      queue.push({ type: "session", engineSessionId: this.engineId });
    }

    const command = parseMockCommand(input.text);
    const scenario =
      this.options.scenarios.find(
        (s) => s.name === (command?.name ?? this.options.defaultScenario),
      ) ?? unknownScenario(command?.name ?? "", this.options.scenarios);
    const context = this.scenarioContext(input, command?.args ?? [], queue, turn);

    void (async () => {
      let crashed: MockCrashed | null = null;
      try {
        await scenario.run(context);
        if (turn.abort.signal.aborted) throw new MockInterrupted();
        queue.push({ type: "turn_end", status: "completed" });
      } catch (error) {
        if (error instanceof MockInterrupted) {
          queue.push({ type: "turn_end", status: "interrupted" });
        } else if (error instanceof MockCrashed) {
          crashed = error;
          queue.push({
            type: "turn_end",
            status: "failed",
            error: {
              code: "engine_exited",
              message: `The engine stopped unexpectedly (exit code ${error.code}).`,
            },
          });
        } else if (error instanceof MockFailed) {
          queue.push({
            type: "turn_end",
            status: "failed",
            error: { code: error.code, message: error.message },
          });
        } else {
          const message = error instanceof Error ? error.message : String(error);
          queue.push({
            type: "turn_end",
            status: "failed",
            error: { code: "mock_error", message },
          });
        }
      } finally {
        this.turn = null;
        queue.close();
        if (crashed) {
          this.ended = true;
          this.ctx.onExit({ kind: "exited", code: crashed.code, signal: null });
        }
      }
    })();

    return queue;
  }

  async respondApproval(
    requestId: string,
    decision: "allow" | "allow_always" | "deny",
    message?: string,
  ): Promise<void> {
    const waiter = this.turn?.approvals.get(requestId);
    if (!waiter) throw new Error(`No open approval request ${requestId}.`);
    this.turn?.approvals.delete(requestId);
    waiter.resolve(message === undefined ? { decision } : { decision, message });
  }

  async answerQuestion(requestId: string, answers: Record<string, string[]>): Promise<void> {
    const waiter = this.turn?.questions.get(requestId);
    if (!waiter) throw new Error(`No open question ${requestId}.`);
    this.turn?.questions.delete(requestId);
    waiter.resolve(answers);
  }

  async interrupt(): Promise<void> {
    const turn = this.turn;
    if (!turn) return;
    turn.abort.abort();
    for (const waiter of turn.approvals.values()) waiter.reject(new MockInterrupted());
    for (const waiter of turn.questions.values()) waiter.reject(new MockInterrupted());
    turn.approvals.clear();
    turn.questions.clear();
  }

  async dispose(): Promise<void> {
    if (this.ended) return;
    await this.interrupt();
    this.ended = true;
    this.ctx.onExit({ kind: "disposed" });
  }

  private scenarioContext(
    input: TurnInput,
    args: string[],
    queue: EventQueue,
    turn: Turn,
  ): ScenarioContext {
    const scale = this.options.delayScale;
    const signal = turn.abort.signal;
    const sleep = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        if (signal.aborted) return reject(new MockInterrupted());
        const timer = setTimeout(
          () => {
            signal.removeEventListener("abort", onAbort);
            resolve();
          },
          Math.max(0, ms * scale),
        );
        const onAbort = () => {
          clearTimeout(timer);
          reject(new MockInterrupted());
        };
        signal.addEventListener("abort", onAbort, { once: true });
      });
    const emit: ScenarioContext["emit"] = (event) => {
      if (signal.aborted) throw new MockInterrupted();
      queue.push(event);
    };
    const stream = async (
      kind: "text" | "reasoning",
      text: string,
      options: { chunk?: number; delayMs?: number } = {},
    ) => {
      const words = text.split(/(?<=\s)/);
      const chunk = options.chunk ?? 3;
      for (let i = 0; i < words.length; i += chunk) {
        emit({ type: `${kind}_delta`, text: words.slice(i, i + chunk).join("") });
        await sleep(options.delayMs ?? 40);
      }
      emit({ type: `${kind}_done`, text });
    };
    let mcp: McpClient | null = null;

    return {
      text: input.text,
      args,
      context: input.context,
      attachments: input.attachments ?? [],
      session: {
        botId: this.ctx.botId,
        cwd: this.ctx.cwd,
        model: this.ctx.model,
        effort: this.ctx.effort,
        mode: this.ctx.mode,
        label: this.options.label,
      },
      emit,
      sleep,
      say: (text, options) => stream("text", text, options),
      think: (text, options) => stream("reasoning", text, options),
      requestApproval: (request: MockApprovalRequest) =>
        new Promise<MockDecision>((resolve, reject) => {
          const requestId = `mock-approval-${this.nextRequest++}`;
          turn.approvals.set(requestId, { resolve, reject });
          emit({ type: "approval_request", requestId, ...request });
        }),
      ask: (questions: Question["questions"]) =>
        new Promise<Record<string, string[]>>((resolve, reject) => {
          const requestId = `mock-question-${this.nextRequest++}`;
          turn.questions.set(requestId, { resolve, reject });
          emit({ type: "question_request", requestId, questions });
        }),
      mcp: {
        callTool: (name, toolArgs) => {
          mcp ??= new McpClient(this.ctx.mcp.url, this.ctx.mcp.token, { signal });
          return mcp.callTool(name, toolArgs);
        },
        listTools: () => {
          mcp ??= new McpClient(this.ctx.mcp.url, this.ctx.mcp.token, { signal });
          return mcp.listTools();
        },
      },
      crash: (code = 1) => {
        throw new MockCrashed(code);
      },
      fail: (code, message) => {
        throw new MockFailed(code, message);
      },
      callId: () => `mock-call-${this.nextCall++}`,
    };
  }
}

function unknownScenario(name: string, scenarios: readonly Scenario[]): Scenario {
  return {
    name: "unknown",
    summary: "Lists the scenarios.",
    async run(ctx) {
      const list = scenarios.map((s) => `- \`${s.name}\`: ${s.summary}`).join("\n");
      const opening =
        name === "help"
          ? "These are the mock scenarios."
          : `There is no mock scenario named "${name}".`;
      await ctx.say(`${opening} Send \`/mock <name>\` with one of these:\n\n${list}`);
    },
  };
}
