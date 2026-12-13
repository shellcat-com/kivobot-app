import type { BoardColumn as Column } from "@kivobot/contracts";
import { cn } from "@kivobot/ui";
import type { HTMLAttributes, ReactNode } from "react";
import { useId } from "react";
import { t } from "../../copy/en";

/**
 * One column of the board: a labelled region with its name and count, then its cards. It
 * scrolls on its own, so a long Done today list does not move the other columns.
 */
export function BoardColumn(props: {
  column: Column;
  count: number;
  /** In tabs mode the tab already names the column, so the heading is for screen readers. */
  hideHeading?: boolean;
  /** Pointer and focus handlers that hold the column still while it is in use. */
  holdProps?: Pick<
    HTMLAttributes<HTMLElement>,
    "onPointerEnter" | "onPointerLeave" | "onFocus" | "onBlur"
  >;
  children: ReactNode;
}) {
  const headingId = useId();
  const name = t(`board.columns.${props.column}`);
  return (
    <section
      aria-labelledby={headingId}
      data-testid={`board-column-${props.column}`}
      data-count={props.count}
      // Takes focus from a script only: when the focused card's run leaves the board.
      tabIndex={-1}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-2"
      {...props.holdProps}
    >
      <h2
        id={headingId}
        className={cn(
          "flex shrink-0 items-center gap-2 px-1 text-caption font-medium text-muted",
          props.hideHeading && "sr-only",
        )}
      >
        <span>{name}</span>
        <span
          className={cn(
            "inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-surface-3 px-1.5 tabular-nums",
            props.column === "needs_you" && props.count > 0 && "bg-warning text-ink-on-fill",
          )}
          data-testid="board-column-count"
        >
          <span className="sr-only">, </span>
          {props.count}
        </span>
      </h2>
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable] pr-1">
        {props.count === 0 ? (
          <p className="px-1 py-2 text-small text-muted">
            {t(`board.columnEmpty.${props.column}`)}
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0 pb-2">{props.children}</ul>
        )}
      </div>
    </section>
  );
}
