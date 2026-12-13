import { cn } from "@kivobot/ui";
import { forwardRef, type HTMLAttributes, type ReactNode, useId } from "react";
import { t } from "../../../copy/en";

/** Where a card is drawn: in the transcript, pinned above the message box, or inside a helper's work. */
export type CardVariant = "inline" | "pinned" | "nested";

export interface CardFrameProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  title: ReactNode;
  /** The kind of card, read before the title by screen readers. null when the title says it. */
  kind: string | null;
  helperLabel: string | null;
  /** A pending card gets the warning edge that marks "needs you". */
  needsYou: boolean;
  /**
   * The card pinned above the message box is a named region, so it can be found from the
   * landmarks list. A card in the transcript is an article: the same card shows in both
   * places, and two regions with one name confuse a screen reader's list.
   */
  landmark?: boolean;
  children?: ReactNode;
}

/** The shared frame of approval and question cards (DESIGN.md: Card). */
export const CardFrame = forwardRef<HTMLElement, CardFrameProps>(function CardFrame(
  { title, kind, helperLabel, needsYou, landmark = false, className, children, ...rest },
  ref,
) {
  const titleId = useId();
  const Tag = landmark ? "section" : "article";
  return (
    <Tag
      ref={ref}
      aria-labelledby={titleId}
      className={cn(
        "flex max-w-(--reading-width) flex-col gap-2 rounded-card bg-surface-2 p-3 text-body text-fg",
        needsYou && "border-warning border-l-4",
        className,
      )}
      {...rest}
    >
      {helperLabel ? (
        <p className="text-caption text-muted" data-testid="card-helper-line">
          {t("chat.cardFromHelper", { label: helperLabel })}
        </p>
      ) : null}
      <h3 id={titleId} className="text-body font-semibold">
        {kind === null ? null : <span className="sr-only">{kind}: </span>}
        {title}
      </h3>
      {children}
    </Tag>
  );
});
