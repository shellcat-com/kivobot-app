import { AVATAR_SIZES, BOT_STATE_WORDS, BotAvatar, Button, cn } from "@kivobot/ui";
import { CircleAlert, Square } from "lucide-react";
import { useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useAppStore } from "../../hooks";
import { ApprovalCard, QuestionCard, revealRun } from "../chat";
import { shell } from "../shell/store";
import { duration, endedText, reasonText, sourceText } from "./format";
import { type BoardCard, isActive, ulidTime } from "./model";
import { useNow } from "./useBoard";

/** Avatar sizes from the design system: a helper's card, a card, and the empty state. */
export const [AVATAR_NESTED, AVATAR_CARD, AVATAR_EMPTY] = AVATAR_SIZES;

/** The live time line: how long the run has worked, queued, or waited for the user. */
function LiveTime(props: { card: BoardCard }) {
  const now = useNow(1000);
  const { run, column } = props.card;
  if (column === "needs_you") {
    // Card ids are ULIDs, so the oldest open card's id says when it started to wait.
    const first = [...props.card.approvalIds, ...props.card.questionIds].sort()[0];
    const since = (first ? ulidTime(first) : null) ?? Date.parse(run.startedAt ?? run.queuedAt);
    return <>{t("board.time.waitingForYou", { duration: duration(now - since) })}</>;
  }
  if (column === "waiting") {
    return <>{t("board.time.queued", { duration: duration(now - Date.parse(run.queuedAt)) })}</>;
  }
  const since = Date.parse(run.startedAt ?? run.queuedAt);
  return <>{t("board.time.running", { duration: duration(now - since) })}</>;
}

function TimeLine(props: { card: BoardCard; timeZone: string; paused: boolean }) {
  const { card } = props;
  if (card.column === "done") return <>{endedText(card.run, props.timeZone)}</>;
  if (card.withBotQuestionId !== null && card.column === "working") {
    return <>{t("board.time.withBot", { name: card.bot.name })}</>;
  }
  return (
    <>
      <LiveTime card={card} />
      {card.column === "waiting" && props.paused ? ` · ${t("board.queuedPaused")}` : null}
    </>
  );
}

export interface RunCardProps {
  card: BoardCard;
  /** Its place for the arrow keys: the column and the index in reading order. */
  pos: { column: string; index: number };
  /** The card whose open button takes Tab. Only one on the board. */
  tabStop: boolean;
  nested?: boolean;
  offline: boolean;
  paused: boolean;
  timeZone: string;
  animate: boolean;
  onOpen: (botId: string) => void;
  onFocusCard: (runId: string) => void;
  /** Renders the helpers under this card. */
  renderHelper?: (helper: BoardCard) => React.ReactNode;
}

/**
 * One run on the board (master plan 4.16): the bot's avatar with its live state, its name,
 * what started the run, the first line of the request, and the time. Needs you cards hold
 * the open approval or question; Working cards have Stop. The top of the card opens the
 * bot's chat.
 */
export function RunCard(props: RunCardProps) {
  const { card, nested = false } = props;
  const { run, bot } = card;
  const [stopping, setStopping] = useState(false);
  const reason = card.column === "done" ? reasonText(run) : null;
  const canStop = card.column === "working" && isActive(run);
  const isHelper = run.parentRunId !== null;

  const stop = () => {
    setStopping(true);
    // Always this run by its id. Stopping through the bot's chat could stop the next
    // queued run when this one ends first.
    call("runs.stop", { id: run.id })
      .catch((e: unknown) =>
        shell().notify(
          t("board.couldNotStop", { reason: e instanceof Error ? e.message : String(e) }),
        ),
      )
      .finally(() => setStopping(false));
  };

  return (
    <article
      data-testid="run-card"
      data-run-id={run.id}
      data-column={card.column}
      data-status={run.status}
      data-helper={isHelper ? "true" : undefined}
      className={cn(
        "flex flex-col gap-2 rounded-card p-3 [contain-intrinsic-size:auto_var(--space-12)] [content-visibility:auto]",
        nested
          ? "bg-surface-3 [--avatar-ring:var(--surface-3)]"
          : "bg-surface-2 [--avatar-ring:var(--surface-2)]",
      )}
    >
      <button
        type="button"
        data-card-open=""
        data-col={props.pos.column}
        data-idx={props.pos.index}
        data-run={run.id}
        tabIndex={props.tabStop ? 0 : -1}
        aria-label={t("board.openCard", { name: bot.name })}
        aria-describedby={`board-card-${run.id}`}
        onClick={() => {
          props.onOpen(bot.id);
          // The chat opens at this run. A helper's work sits in its bot's run, so that is shown.
          void revealRun(bot.id, run.parentRunId ?? run.id);
        }}
        onFocus={() => props.onFocusCard(run.id)}
        className={cn(
          "-m-1 flex min-w-0 items-start gap-2 rounded-control p-1 text-left",
          nested
            ? "hover:bg-surface-2 [&:hover]:[--avatar-ring:var(--surface-2)]"
            : "hover:bg-surface-3 [&:hover]:[--avatar-ring:var(--surface-3)]",
        )}
      >
        <BotAvatar
          shape={bot.avatar.shape}
          color={bot.avatar.color}
          state={bot.status.state}
          size={nested ? AVATAR_NESTED : AVATAR_CARD}
          isPrimary={bot.isPrimary}
          animate={props.animate}
          className="shrink-0"
        />
        <span id={`board-card-${run.id}`} className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="max-w-full shrink-0 truncate text-body font-semibold text-fg">
              {bot.name}
            </span>
            <span className="sr-only">, {BOT_STATE_WORDS[bot.status.state]}. </span>
            <span
              className="min-w-0 truncate text-caption text-muted"
              data-testid="run-card-source"
              title={sourceText(card.source)}
            >
              {sourceText(card.source)}
            </span>
          </span>
          <span
            className={cn("truncate text-body", card.title ? "text-fg" : "text-muted")}
            title={card.title || undefined}
            data-testid="run-card-title"
          >
            {card.title || t("board.noTitle")}
          </span>
          <span className="text-caption text-muted tabular-nums" data-testid="run-card-time">
            <TimeLine card={card} timeZone={props.timeZone} paused={props.paused} />
          </span>
        </span>
      </button>
      {reason ? (
        <p
          className="flex min-w-0 items-center gap-1.5 text-small text-danger"
          data-testid="run-card-reason"
        >
          <CircleAlert className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          <span className="truncate" title={reason}>
            {reason}
          </span>
        </p>
      ) : null}
      {card.column === "needs_you" ? (
        // Read only while the daemon is away: the fieldset turns every button in it off.
        <fieldset disabled={props.offline} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
          {card.approvalIds.map((id) => (
            <ApprovalCard key={id} approvalId={id} variant="pinned" />
          ))}
          {card.questionIds.map((id) => (
            <QuestionCard key={id} questionId={id} variant="pinned" />
          ))}
        </fieldset>
      ) : null}
      {canStop ? (
        <div className="flex">
          <Button
            variant="secondary"
            icon={<Square className="size-3.5" strokeWidth={1.5} aria-hidden="true" />}
            busy={stopping}
            disabled={props.offline}
            disabledReason={t("board.offline")}
            aria-label={t(isHelper ? "board.stopHelperLabel" : "board.stopLabel", {
              name: bot.name,
            })}
            onClick={stop}
            data-testid="run-card-stop"
          >
            {t("board.stop")}
          </Button>
        </div>
      ) : null}
      {card.helpers.length > 0 && props.renderHelper ? (
        <ul aria-label={t("board.helpers")} className="m-0 flex list-none flex-col gap-2 p-0 pl-3">
          {card.helpers.map((h) => (
            <li key={h.run.id}>{props.renderHelper?.(h)}</li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

/** Whether avatars move, from Settings. */
export function useAnimateAvatars(): boolean {
  return useAppStore((s) => s.settings?.animateAvatars ?? true);
}
