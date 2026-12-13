// One turn with a bot: send a message, answer its cards by the harness's rules, stop it at the
// time or tool call limit, and keep what happened for the record.

import { homedir } from "node:os";
import type {
  AppEvent,
  Approval,
  Bot,
  Item,
  Question,
  Run,
} from "../../packages/contracts/src/index";
import type { Client } from "./daemon";
import { decideApproval } from "./policy";
import { type AnswerRecord, addUsage, emptyUsage, type RunNote, type Usage } from "./record";
import { DEFAULT_QUESTION_ANSWER } from "./tasks";

const TERMINAL = new Set(["completed", "failed", "cancelled", "interrupted", "expired"]);

export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  const m = Math.floor(s / 60);
  return m > 0 ? `${m} min ${s % 60} s` : `${s} s`;
}

export function log(line: string): void {
  console.log(line);
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---- Watching one bot through a turn ----

export interface TurnOptions {
  bot: Bot;
  folder: string;
  timeLimitMs: number;
  /** The tool call limit, or null for none. */
  toolLimit: number | null;
  label: string;
  /** What to answer on a question card. */
  questionAnswer: string;
  /** Scorer bots deny every card. */
  denyAllCards: boolean;
}

interface TurnState {
  runIds: string[];
  runs: Map<string, Run>;
  botMessageIds: Set<string>;
  toolCallIds: Set<string>;
  firstTokenAt: number | null;
  approvals: AnswerRecord["approvals"];
  questions: AnswerRecord["questions"];
  extraQuestions: number;
  stoppedBy: "time" | "tools" | null;
  startedAt: number;
}

/** Sends messages to one bot and handles its cards until each run ends. */
export class Turn {
  readonly state: TurnState;
  private readonly seenCards = new Set<string>();
  private readonly off: Array<() => void> = [];

  constructor(
    private readonly client: Client,
    private readonly opts: TurnOptions,
  ) {
    this.state = {
      runIds: [],
      runs: new Map(),
      botMessageIds: new Set(),
      toolCallIds: new Set(),
      firstTokenAt: null,
      approvals: [],
      questions: [],
      extraQuestions: 0,
      stoppedBy: null,
      startedAt: Date.now(),
    };
    this.off.push(client.onEvent((e) => this.onEvent(e)));
    this.off.push(
      client.onLive((e) => {
        if (e.type === "item.delta" && this.state.botMessageIds.has(e.itemId)) this.firstToken();
      }),
    );
  }

  close(): void {
    for (const off of this.off) off();
  }

  private firstToken(): void {
    if (this.state.firstTokenAt === null) this.state.firstTokenAt = Date.now();
  }

  private onEvent(e: AppEvent): void {
    const botId = this.opts.bot.id;
    if (e.type === "run.updated" && e.run.botId === botId) {
      this.state.runs.set(e.run.id, e.run);
      return;
    }
    if ((e.type === "item.added" || e.type === "item.updated") && e.item.botId === botId) {
      this.onItem(e.item);
      return;
    }
    if (e.type === "approval.updated" && e.approval.botId === botId) {
      void this.onApproval(e.approval);
      return;
    }
    if (e.type === "question.updated" && e.question.botId === botId) {
      void this.onQuestion(e.question);
    }
  }

  private onItem(item: Item): void {
    if (item.kind === "bot_message") {
      this.state.botMessageIds.add(item.id);
      if (item.text.length > 0) this.firstToken();
    } else if (item.kind === "tool_call") {
      this.state.toolCallIds.add(item.id);
    }
  }

  private async onApproval(approval: Approval): Promise<void> {
    if (approval.status !== "pending" || this.seenCards.has(approval.id)) return;
    this.seenCards.add(approval.id);
    const verdict = this.opts.denyAllCards
      ? { decision: "deny" as const, reason: "a scorer changes nothing" }
      : decideApproval(approval, this.opts.folder, homedir());
    this.state.approvals.push({
      toolKind: approval.toolKind,
      detail: approval.detail.slice(0, 4000),
      decision: verdict.decision,
      reason: verdict.reason,
    });
    log(
      `${this.opts.label}: ${verdict.decision === "deny" ? "denied" : "allowed once"} ${approval.toolKind} (${verdict.reason})`,
    );
    try {
      await this.client.call("approvals.respond", {
        id: approval.id,
        decision: verdict.decision,
        ...(verdict.decision === "deny"
          ? { message: `Not allowed in this test: ${verdict.reason}.` }
          : {}),
      });
    } catch (error) {
      log(`${this.opts.label}: could not answer an approval card: ${errorText(error)}`);
    }
  }

  private async onQuestion(question: Question): Promise<void> {
    if (question.status !== "pending" || this.seenCards.has(question.id)) return;
    this.seenCards.add(question.id);
    const answer = this.opts.questionAnswer;
    if (answer === DEFAULT_QUESTION_ANSWER) this.state.extraQuestions += 1;
    const answers: Record<string, string[]> = {};
    for (const q of question.questions) {
      answers[q.id] = [answer];
      this.state.questions.push({ text: q.text, answer, via: "card" });
    }
    log(`${this.opts.label}: answered a question card`);
    try {
      await this.client.call("questions.answer", { id: question.id, answers });
    } catch (error) {
      log(`${this.opts.label}: could not answer a question card: ${errorText(error)}`);
    }
  }

  /** Sends one message and waits until its run ends, the time limit, or the tool limit. */
  async send(text: string): Promise<Run> {
    const { client, opts } = this;
    const { run } = await client.call<{ run: Run }>("chat.send", {
      botId: opts.bot.id,
      text,
      clientId: crypto.randomUUID(),
    });
    this.state.runIds.push(run.id);
    if (!this.state.runs.has(run.id)) this.state.runs.set(run.id, run);
    let lastProgress = Date.now();
    for (;;) {
      const now = this.state.runs.get(run.id) ?? run;
      if (TERMINAL.has(now.status)) return now;
      const elapsed = Date.now() - this.state.startedAt;
      const overTime = elapsed > opts.timeLimitMs;
      const overTools = opts.toolLimit !== null && this.state.toolCallIds.size > opts.toolLimit;
      if ((overTime || overTools) && this.state.stoppedBy === null) {
        this.state.stoppedBy = overTime ? "time" : "tools";
        log(
          `${opts.label}: stopped at the ${overTime ? "time limit" : `limit of ${opts.toolLimit} tool calls`}`,
        );
        await client.call("chat.stop", { botId: opts.bot.id }).catch(() => undefined);
      }
      if (this.state.stoppedBy !== null && elapsed > opts.timeLimitMs + 90_000) {
        throw new Error(`${opts.label}: the run did not stop within 90 s of chat.stop.`);
      }
      if (Date.now() - lastProgress >= 20_000) {
        lastProgress = Date.now();
        log(`${opts.label}: working (${duration(elapsed)})`);
      }
      await Bun.sleep(500);
    }
  }

  /** The items of every run this turn started, in order. */
  async items(): Promise<Item[]> {
    const out: Item[] = [];
    for (const id of this.state.runIds) {
      const got = await this.client.call<{ run: Run; items: Item[] }>("runs.get", { id });
      this.state.runs.set(id, got.run);
      out.push(...got.items);
    }
    return out;
  }

  runNotes(): RunNote[] {
    return this.state.runIds.map((id) => {
      const r = this.state.runs.get(id);
      return {
        id,
        status: r?.status ?? "unknown",
        error: r?.error ? `${r.error.code}: ${r.error.message}` : null,
        model: r?.model ?? null,
        usage: r?.usage ?? null,
      };
    });
  }

  usage(): Usage {
    const u = emptyUsage();
    for (const note of this.runNotes()) addUsage(u, note.usage);
    return u;
  }
}
