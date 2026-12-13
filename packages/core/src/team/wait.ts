import type { Clock, Logger, RunRecord, TimerId } from "../ports";
import type { ContextProvider, Orchestrator } from "../runs";

// The waiting rule of master plan 4.7, in one function that every waiting tool uses:
// `team_ask`, `ask_user`, `team_create_bot`, and later routines (T12), apps (T20), and
// helpers (T25).
//
// 1. The run is marked as waiting, so it holds no slot (4.5).
// 2. The call is held for at most 4 minutes.
// 3. The run is marked active again.
// 4. An answer in time goes through the tool's follow-up and back in the call.
// 5. A later answer goes through the same follow-up, and its outcome is queued to the bot as
//    a `reply` run.

/** The longest a KivoBot tool call is held (ADR 0022). */
export const WAIT_LIMIT_MS = 4 * 60_000;

export interface WaitContext {
  botId: string;
  /** The run that made the call. It is marked as waiting while the call is held. */
  runId: string;
  /**
   * How long to hold the call. Default and maximum: 4 minutes. 0 returns at once, for
   * `wait: false` and for an engine that cannot hold a call (master plan 4.4).
   */
  holdMs?: number;
  /** The call was given up, such as when the engine closed the request. The hold ends. */
  signal?: AbortSignal;
  /** The reply run's `triggerRef`: the card, the team message, or whatever was waited on. */
  ref?: string | null;
}

/** What a follow-up made of the answer: the tool's result now, or the reply run's text later. */
export interface FollowUp {
  text: string;
  /** The call's result is an error. Ignored for a late answer. */
  isError?: boolean;
  /** A line for the reply run's hidden context block (master plan 4.12). */
  contextLine?: string;
}

/**
 * Turns the answer into an outcome. It runs once: in the call when the answer came in time
 * (`late` false), or after the call returned when it came later (`late` true). null means
 * there is nothing to tell the bot, such as a card that was cancelled; for a late answer no
 * reply run is queued.
 */
export type FollowUpFn<T> = (value: T, late: boolean) => FollowUp | null | Promise<FollowUp | null>;

export type WaitResult =
  | { late: false; outcome: FollowUp | null }
  /** The answer will come later. Tell the bot with `laterNote`. */
  | { late: true };

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

export interface WaiterDeps {
  orchestrator: Pick<
    Orchestrator,
    "markWaiting" | "markActive" | "startRun" | "whenEnded" | "groupOf"
  >;
  clock: Clock;
  log: Logger;
}

/** The note a waiting tool returns when the answer will come later. */
export function laterNote(what: string): string {
  return `${what} will come later, as a new message to you. Do not ask again. Finish your turn now.`;
}

export class Waiter {
  /** Context lines for reply runs that are queued and have not started. */
  private readonly lines = new Map<string, string[]>();

  constructor(private readonly deps: WaiterDeps) {}

  /** For `Orchestrator.addContextProvider`: the line a reply run carries. */
  readonly contextProvider: ContextProvider = (run: RunRecord) => {
    const lines = this.lines.get(run.id);
    if (!lines) return null;
    this.lines.delete(run.id);
    return { lines };
  };

  /** The waiting rule. See the top of this file. */
  async waitOrLater<T>(
    ctx: WaitContext,
    answer: Promise<T>,
    followUp: FollowUpFn<T>,
  ): Promise<WaitResult> {
    const { orchestrator, clock } = this.deps;
    const holdMs = Math.max(0, Math.min(ctx.holdMs ?? WAIT_LIMIT_MS, WAIT_LIMIT_MS));
    const state: { settled: Settled<T> | null } = { settled: null };
    const watched = answer.then(
      (value) => {
        state.settled = { ok: true, value };
      },
      (error: unknown) => {
        state.settled = { ok: false, error };
      },
    );

    if (holdMs > 0 && !ctx.signal?.aborted) {
      const waiting = orchestrator.markWaiting(ctx.runId);
      let timer: TimerId | null = null;
      let onAbort: (() => void) | null = null;
      await new Promise<void>((resolve) => {
        timer = clock.setTimeout(resolve, holdMs);
        void watched.then(resolve);
        // A run that ended waits on nothing: the hold ends with it.
        void orchestrator.whenEnded(ctx.runId).then(resolve);
        onAbort = resolve;
        ctx.signal?.addEventListener("abort", onAbort, { once: true });
      });
      if (timer !== null) clock.clearTimeout(timer);
      if (onAbort) ctx.signal?.removeEventListener("abort", onAbort);
      if (waiting) orchestrator.markActive(ctx.runId);
    }

    const now = state.settled;
    if (now?.ok) return { late: false, outcome: await followUp(now.value, false) };
    if (now) return { late: false, outcome: { text: messageOf(now.error), isError: true } };

    void watched.then(() => this.deliverLate(ctx, state.settled, followUp));
    return { late: true };
  }

  private async deliverLate<T>(
    ctx: WaitContext,
    settled: Settled<T> | null,
    followUp: FollowUpFn<T>,
  ): Promise<void> {
    if (!settled?.ok) {
      if (settled) {
        this.deps.log.warn("wait.late_answer_failed", {
          botId: ctx.botId,
          message: messageOf(settled.error),
        });
      }
      return;
    }
    let outcome: FollowUp | null;
    try {
      outcome = await followUp(settled.value, true);
    } catch (error) {
      this.deps.log.warn("wait.follow_up_failed", { botId: ctx.botId, message: messageOf(error) });
      return;
    }
    if (!outcome) return;
    this.queueReply(ctx.botId, outcome, ctx.ref ?? null, this.deps.orchestrator.groupOf(ctx.runId));
  }

  /**
   * Queues a `reply` run with the outcome's text. Returns its id, or null when it could not.
   * `groupId`: the group chat of the turn that waited, so the reply goes on there (M2, T41).
   */
  queueReply(
    botId: string,
    outcome: FollowUp,
    ref: string | null,
    groupId: string | null = null,
  ): string | null {
    try {
      const run = this.deps.orchestrator.startRun({
        botId,
        trigger: "reply",
        request: outcome.text,
        triggerRef: ref,
        ...(groupId ? { groupId } : {}),
      });
      // The run reads its context when its turn starts, which is always after this.
      if (outcome.contextLine) this.lines.set(run.id, [outcome.contextLine]);
      return run.id;
    } catch (error) {
      // The bot was deleted while it waited.
      this.deps.log.warn("wait.reply_not_queued", { botId, message: messageOf(error) });
      return null;
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
