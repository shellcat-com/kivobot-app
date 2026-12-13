import type { Question, QuestionAnswers, QuestionPrompt } from "@kivobot/contracts";
import { Badge, Button, cn } from "@kivobot/ui";
import { Ban, Check, Clock } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";
import { t } from "../../../copy/en";
import { useApprovals, useBot } from "../../../hooks";
import { composerApi } from "../composer/store";
import { useQuestion } from "../state";
import { CardFrame, type CardVariant } from "./CardFrame";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** The letter for an option, or null past Z. */
export function letterFor(index: number): string | null {
  return LETTERS[index] ?? null;
}

/** Picks or unpicks an option. A single-choice question holds one answer. */
export function pick(
  answers: QuestionAnswers,
  questionId: string,
  option: string,
  multi: boolean,
): QuestionAnswers {
  const current = answers[questionId] ?? [];
  const next = multi
    ? current.includes(option)
      ? current.filter((o) => o !== option)
      : [...current, option]
    : [option];
  return { ...answers, [questionId]: next };
}

export interface ShownOption {
  /** The option's words. An answer is keyed by them. */
  label: string;
  /** Its second line, or null. */
  detail: string | null;
  recommended: boolean;
}

/**
 * A question's options in the order the card shows and letters them (T52): the one the bot
 * recommends first, then the rest in the bot's order.
 */
export function shownOptions(
  q: Pick<QuestionPrompt, "options" | "details" | "recommended">,
): ShownOption[] {
  const all = q.options.map((label, i) => ({
    label,
    detail: q.details?.[i] ?? null,
    recommended: q.recommended === i,
  }));
  const first = all.findIndex((o) => o.recommended);
  if (first <= 0) return all;
  return [all[first] as ShownOption, ...all.filter((_, i) => i !== first)];
}

export function isComplete(
  question: Pick<Question, "questions">,
  answers: QuestionAnswers,
): boolean {
  return question.questions.every((q) => (answers[q.id]?.length ?? 0) > 0);
}

/**
 * One to four questions with lettered options. Pressing a letter while the card has focus
 * picks that option in the question that has focus, or in the first one without an answer.
 * The last letter, "Something else", moves focus to the message box. A single question with
 * one choice sends as soon as an option is picked.
 */
export function QuestionCard(props: { questionId: string; variant?: CardVariant }) {
  const variant = props.variant ?? "inline";
  const card = useQuestion(props.questionId);
  const bot = useBot(card?.botId ?? null);
  const { answer } = useApprovals();
  const [answers, setAnswers] = useState<QuestionAnswers>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const groups = useRef<Map<string, HTMLFieldSetElement>>(new Map());
  if (!card) return null;

  const open = card.status === "pending" || card.status === "with_bot";
  // A pending card is answered where it is pinned. A card the bot is answering stays usable here.
  const interactive =
    variant !== "nested" &&
    ((card.status === "pending" && variant === "pinned") ||
      (card.status === "with_bot" && variant === "inline"));
  const instant = card.questions.length === 1 && card.questions[0]?.multi === false;

  const send = async (value: QuestionAnswers) => {
    setBusy(true);
    setError(null);
    try {
      await answer(card.id, value);
    } catch (e) {
      setError(
        t("chat.question.couldNotAnswer", { reason: e instanceof Error ? e.message : String(e) }),
      );
    } finally {
      setBusy(false);
    }
  };

  const choose = (questionId: string, option: string, multi: boolean) => {
    if (busy) return;
    const next = pick(answers, questionId, option, multi);
    setAnswers(next);
    if (instant) void send(next);
  };

  const somethingElse = () => composerApi(card.botId).focus();

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!interactive || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key.length !== 1 || !/[a-z]/i.test(event.key)) return;
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, [contenteditable='true']")) return;
    const inside = card.questions.find((q) => groups.current.get(q.id)?.contains(target));
    const question =
      inside ?? card.questions.find((q) => (answers[q.id]?.length ?? 0) === 0) ?? card.questions[0];
    if (!question) return;
    const index = LETTERS.indexOf(event.key.toUpperCase());
    if (index < 0) return;
    const options = shownOptions(question);
    if (index < options.length) {
      event.preventDefault();
      choose(question.id, (options[index] as ShownOption).label, question.multi);
    } else if (index === question.options.length) {
      event.preventDefault();
      somethingElse();
    }
  };

  const shown = open ? answers : (card.answers ?? {});
  // One question is the card's title. Several get a count, since each shows its own text.
  const single = card.questions.length === 1;
  return (
    <CardFrame
      data-testid={variant === "pinned" ? "pinned-question-card" : "question-card"}
      landmark={variant === "pinned"}
      data-status={card.status}
      data-card-id={card.id}
      kind={single ? t("chat.question.label") : null}
      title={
        single
          ? (card.questions[0]?.text ?? "")
          : t("chat.question.several", { n: card.questions.length })
      }
      helperLabel={card.helperLabel}
      needsYou={card.status === "pending"}
      onKeyDown={onKeyDown}
    >
      {card.status === "with_bot" ? (
        <p className="text-small text-muted" data-testid="question-with-bot">
          {t("chat.question.botAnswering", { name: bot?.name ?? "" })}
        </p>
      ) : null}
      {interactive ? (
        <>
          {card.questions.map((q) => (
            <fieldset
              key={q.id}
              ref={(el) => {
                if (el) groups.current.set(q.id, el);
                else groups.current.delete(q.id);
              }}
              className="flex flex-col gap-1"
            >
              <legend
                className={cn(
                  "pb-1 text-small",
                  card.questions.length === 1 ? "sr-only" : "font-medium text-fg",
                )}
              >
                {q.text}
                {q.multi ? (
                  <span className="text-muted"> · {t("chat.question.multiHint")}</span>
                ) : null}
              </legend>
              {shownOptions(q).map((option, i) => {
                const on = shown[q.id]?.includes(option.label) ?? false;
                return (
                  <button
                    key={option.label}
                    type="button"
                    aria-pressed={on}
                    aria-keyshortcuts={letterFor(i) ?? undefined}
                    data-testid="question-option"
                    data-recommended={option.recommended ? "true" : undefined}
                    onClick={() => choose(q.id, option.label, q.multi)}
                    className={cn(
                      "flex min-h-(--control-height) gap-3 rounded-control px-2 py-1 text-left hover:bg-surface-3",
                      option.detail ? "items-start" : "items-center",
                      on && "bg-surface-3",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "inline-flex size-6 shrink-0 items-center justify-center rounded-control border text-caption",
                        on ? "border-fg bg-fg text-bg" : "border-border-control text-muted",
                      )}
                    >
                      {on ? <Check className="size-3.5" strokeWidth={2} /> : letterFor(i)}
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className={cn(on && "font-medium")}>{option.label}</span>
                        {option.recommended ? (
                          <Badge>{t("botTools.question.recommended")}</Badge>
                        ) : null}
                      </span>
                      {option.detail ? (
                        <span
                          className="text-small text-muted"
                          data-testid="question-option-detail"
                        >
                          {option.detail}
                        </span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                aria-keyshortcuts={letterFor(q.options.length) ?? undefined}
                onClick={somethingElse}
                className="flex min-h-(--control-height) items-center gap-3 rounded-control px-2 py-1 text-left text-muted hover:bg-surface-3"
              >
                <span
                  aria-hidden="true"
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded-control border border-border-control text-caption"
                >
                  {letterFor(q.options.length)}
                </span>
                <span>
                  {t("chat.question.somethingElse")}
                  <span className="sr-only">. {t("chat.question.somethingElseHint")}</span>
                </span>
              </button>
            </fieldset>
          ))}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {instant ? null : (
              <Button
                variant="primary"
                busy={busy}
                disabled={!isComplete(card, answers)}
                disabledReason={t("chat.question.pickAll")}
                onClick={() => void send(answers)}
              >
                {t("chat.question.send")}
              </Button>
            )}
            <span className="text-caption text-faint">{t("chat.question.letterHint")}</span>
          </div>
        </>
      ) : card.status === "pending" && variant === "inline" ? null : (
        <ul className="flex flex-col gap-1 text-small">
          {card.questions.map((q) => {
            const picked = shown[q.id] ?? [];
            return (
              <li key={q.id}>
                {card.questions.length > 1 ? <span className="text-muted">{q.text} </span> : null}
                {open ? (
                  <span className="text-muted">
                    {shownOptions(q)
                      .map((o, i) => `${letterFor(i)}. ${o.label}`)
                      .join("  ")}
                  </span>
                ) : (
                  <span className="font-medium">
                    {picked.length > 0 ? picked.join(", ") : t("chat.question.noAnswer")}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {card.status === "pending" && variant === "inline" ? (
        <p className="text-small text-muted">{t("chat.waitingAbove")}</p>
      ) : null}
      {!open ? <QuestionResult card={card} botName={bot?.name ?? ""} /> : null}
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
    </CardFrame>
  );
}

function QuestionResult(props: { card: Question; botName: string }) {
  const { card } = props;
  const [Icon, text] =
    card.status === "answered"
      ? [
          Check,
          card.answeredBy === "bot"
            ? t("chat.question.answeredByBot", { name: props.botName })
            : t("chat.question.answeredByYou"),
        ]
      : card.status === "expired"
        ? [Clock, t("chat.question.expired")]
        : [Ban, t("chat.question.cancelled")];
  return (
    <p className="flex items-center gap-1.5 text-small text-muted" data-testid="card-result">
      <Icon
        className={cn(
          "size-4 shrink-0",
          card.status === "answered" ? "text-success" : "text-muted",
        )}
        strokeWidth={1.5}
        aria-hidden="true"
      />
      {text}
    </p>
  );
}
