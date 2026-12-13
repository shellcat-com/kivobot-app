import type { UserMessageItem } from "@kivobot/contracts";
import { cn } from "@kivobot/ui";
import { useId } from "react";
import { t } from "../../../copy/en";
import { timeLabel } from "../logic/format";
import type { ChatRenderContext } from "../registry";
import { useRunRecord } from "../state";
import { useExpanded } from "./expanded";
import { LAYOUT_MAX_CHARS, LAYOUT_MAX_LINES } from "./layout";
import { MessageActions } from "./MessageActions";

/** A message of your own folds when it is longer than 12 lines or 1,200 characters (T49). */
export function foldsMessage(text: string): boolean {
  return text.length > LAYOUT_MAX_CHARS || text.split(/\r?\n/).length > LAYOUT_MAX_LINES;
}

/**
 * The user's own message, at the right. A long one shows its first lines with a still fade
 * and "Show more". The whole text is always in the page, for search and copy.
 */
export function UserMessage(props: { item: UserMessageItem; context: ChatRenderContext }) {
  const { item } = props;
  // A message taken out of the queue keeps its place but never ran.
  const run = useRunRecord(item.runId);
  const removed = run?.status === "cancelled" && run.startedAt === null;
  const folds = foldsMessage(item.text);
  // Kept outside the row, so it survives the row leaving the page as the chat scrolls.
  const open = useExpanded((s) => s.open[item.id] === true);
  const toggle = useExpanded((s) => s.toggle);
  const textId = useId();
  const folded = folds && !open;
  return (
    <div data-testid="user-message" className="group/message flex flex-col items-end gap-1">
      <span className="sr-only">
        {t("chat.you")}, {timeLabel(item.createdAt)}
      </span>
      <div className="flex max-w-[min(85%,var(--reading-width))] flex-col items-start rounded-card bg-surface-3 px-3 py-2">
        <p
          id={textId}
          data-folded={folded ? "true" : undefined}
          className={cn(
            "whitespace-pre-wrap [overflow-wrap:anywhere]",
            folded &&
              "max-h-[calc(var(--message-fold-lines)*1lh)] overflow-hidden [mask-image:linear-gradient(to_bottom,black_60%,transparent)]",
          )}
        >
          {item.text}
        </p>
        {folds ? (
          <button
            type="button"
            data-testid="show-more"
            aria-expanded={open}
            aria-controls={textId}
            onClick={() => toggle(item.id)}
            className="mt-1 rounded-control text-small font-medium text-muted underline-offset-2 hover:text-fg hover:underline"
          >
            {open ? t("replies.showLess") : t("replies.showMore")}
          </button>
        ) : null}
      </div>
      {removed ? (
        <span className="text-caption text-faint" data-testid="removed-from-queue">
          {t("chat.removedFromQueue")}
        </span>
      ) : null}
      <MessageActions item={item} context={props.context} align="end" />
    </div>
  );
}
