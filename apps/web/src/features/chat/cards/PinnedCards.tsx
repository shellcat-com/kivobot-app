import { forwardRef, type MouseEvent, useRef } from "react";
import { t } from "../../../copy/en";
import { ignoresClick, NO_CARD, nextGuard } from "../logic/cardGuard";
import { isQuestion, type PendingCard } from "../state";
import { ApprovalCard } from "./ApprovalCard";
import { QuestionCard } from "./QuestionCard";

/**
 * The card that needs the user, pinned above the message box. In the page it comes after the
 * message box, so it is the next Tab stop from there (master plan 10), and it is drawn above
 * it with `order`. Only the oldest card shows; the rest wait their turn.
 *
 * When one card is answered the next one appears in the same place. The second click of a
 * double-click would land on it, so a card that replaces another ignores pointer clicks for
 * a moment. The keyboard works at once.
 */
export const PinnedCards = forwardRef<HTMLDivElement, { cards: PendingCard[] }>(
  function PinnedCards({ cards }, ref) {
    const first = cards[0];
    const guard = useRef(NO_CARD);
    guard.current = nextGuard(guard.current, first?.id ?? null, performance.now());
    if (!first) return null;
    const onClickCapture = (event: MouseEvent) => {
      if (!ignoresClick(guard.current, event.detail, performance.now())) return;
      event.preventDefault();
      event.stopPropagation();
    };
    return (
      // The handler only drops stray pointer clicks; the buttons inside do the work.
      <div
        ref={ref}
        data-testid="pinned-cards"
        className="order-first flex flex-col gap-1 pb-2"
        onClickCapture={onClickCapture}
      >
        {isQuestion(first) ? (
          <QuestionCard key={first.id} questionId={first.id} variant="pinned" />
        ) : (
          <ApprovalCard key={first.id} approvalId={first.id} variant="pinned" />
        )}
        {cards.length > 1 ? (
          <p className="px-1 text-caption text-muted">
            {t("chat.moreCards", { n: cards.length - 1 })}
          </p>
        ) : null}
      </div>
    );
  },
);
