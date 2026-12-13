import type { QuestionAnswers, QuestionPrompt } from "@kivobot/contracts";
import { notFound } from "../errors";
import type { EventHub } from "../events";
import type { Clock, CoreStore } from "../ports";
import { ACTIVE_STATUSES, type Orchestrator } from "../runs";
import type { Caller, ToolText, WaitOptions } from "./service";
import { type FollowUp, laterNote, type Waiter } from "./wait";

// A bot talking to the user (master plan 4.7): `ask_user` shows a question card and waits by
// the waiting rule, and `notify_user` sends a notice, at most one per 30 seconds per bot.

/** One `notify_user` per bot in this many milliseconds. */
export const NOTIFY_INTERVAL_MS = 30_000;

export interface AskInput {
  questions: Array<{
    text: string;
    options: string[];
    multi: boolean;
    /** M2, T52b. A second line for each option, in the same order. */
    details?: Array<string | null>;
    /** M2, T52b. The index of the option the bot recommends. */
    recommended?: number | null;
  }>;
}

export interface UserChannelDeps {
  store: CoreStore;
  hub: EventHub;
  clock: Clock;
  orchestrator: Orchestrator;
  waiter: Waiter;
}

export class UserChannel {
  private readonly lastNotice = new Map<string, number>();

  constructor(private readonly deps: UserChannelDeps) {}

  /** `ask_user`: the answer within 4 minutes, else a note, and a `reply` run when it comes. */
  async ask(caller: Caller, input: AskInput, options: WaitOptions = {}): Promise<ToolText> {
    const { store, orchestrator, waiter } = this.deps;
    if (!store.bots.get(caller.botId)) throw notFound("That bot");
    const run = caller.runId ? store.runs.get(caller.runId) : null;
    if (!run || run.botId !== caller.botId || !ACTIVE_STATUSES.includes(run.status)) {
      return {
        text: "No run of yours is active on this session, so the question cannot be shown now.",
        isError: true,
      };
    }
    const prompts: QuestionPrompt[] = input.questions.map((q, i) => {
      // Empty options are dropped; each option keeps its own detail and recommended mark.
      const kept = q.options
        .map((label, index) => ({ label: label.trim(), index }))
        .filter((o) => o.label.length > 0);
      const details = q.details ? kept.map((o) => q.details?.[o.index]?.trim() || null) : null;
      const recommended = kept.findIndex((o) => o.index === q.recommended);
      return {
        id: `q${i + 1}`,
        text: q.text.trim(),
        options: kept.map((o) => o.label),
        multi: q.multi,
        ...(details?.some((d) => d !== null) ? { details } : {}),
        ...(recommended >= 0 ? { recommended } : {}),
      };
    });
    const { question, outcome } = orchestrator.openToolQuestion(run.id, prompts);
    const waited = await waiter.waitOrLater(
      {
        botId: caller.botId,
        runId: run.id,
        ref: question.id,
        ...(options.holdMs === undefined ? {} : { holdMs: options.holdMs }),
        ...(options.signal ? { signal: options.signal } : {}),
      },
      outcome,
      (card, late): FollowUp | null => {
        if (card.status === "answered") {
          const answers = formatAnswers(prompts, card.answers);
          return late
            ? {
                text: `The user answered the question you asked earlier.\n\n${answers}`,
                contextLine:
                  "This is the user's late answer to your ask_user question. Do not ask it again.",
              }
            : { text: answers };
        }
        return late
          ? null
          : {
              text: "The question was closed without an answer. Do not ask it again now.",
              isError: true,
            };
      },
    );
    if (!waited.late) {
      const result = waited.outcome ?? { text: "No answer.", isError: true };
      return { text: result.text, isError: result.isError ?? false };
    }
    return { text: laterNote("The user's answer"), isError: false };
  }

  /** `notify_user`: a `notice` event with the bot's name, the title, and one line. */
  notify(botId: string, input: { title: string; text: string }): ToolText {
    const { store, hub, clock } = this.deps;
    const bot = store.bots.get(botId);
    if (!bot) throw notFound("That bot");
    const now = clock.now();
    const last = this.lastNotice.get(botId);
    if (last !== undefined && now - last < NOTIFY_INTERVAL_MS) {
      const wait = Math.ceil((NOTIFY_INTERVAL_MS - (now - last)) / 1000);
      return {
        text: `Not sent: you sent a notification less than 30 seconds ago. Wait ${wait} seconds, or put this in your reply instead.`,
        isError: true,
      };
    }
    this.lastNotice.set(botId, now);
    const title = oneLine(input.title);
    const line = oneLine(input.text);
    hub.commit((emit) => {
      emit({ type: "notice", level: "info", text: `${bot.name}: ${title}. ${line}` });
    });
    return { text: "Sent.", isError: false };
  }
}

function formatAnswers(prompts: QuestionPrompt[], answers: QuestionAnswers): string {
  return prompts
    .map((p) => {
      const picked = answers[p.id] ?? [];
      return `Question: ${p.text}\nAnswer: ${picked.length > 0 ? picked.join(", ") : "(no answer)"}`;
    })
    .join("\n\n");
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
