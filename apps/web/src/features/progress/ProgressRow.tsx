import { cn } from "@kivobot/ui";
import { t } from "../../copy/en";
import type { ItemRendererProps } from "../chat/registry";
import { progressLine } from "./line";

/**
 * The bot's progress line in the chat (M2, T52): one line of text and, while there is a
 * count, a thin bar under it. Nothing moves: the bar's width changes with each update, with
 * no transition, so reduced motion loses nothing.
 */
export function ProgressRow({ item }: ItemRendererProps<"progress">) {
  const line = progressLine(item);
  return (
    <div
      data-testid="progress-item"
      data-state={item.state}
      className="flex max-w-(--reading-width) flex-col gap-1.5"
    >
      <p
        className={cn(
          "text-small tabular-nums [overflow-wrap:anywhere]",
          line.ended ? "text-muted" : "text-fg",
        )}
      >
        <span className="sr-only">{t("botTools.progress.label")}: </span>
        {line.text}
      </p>
      {line.done !== null && item.total !== null ? (
        <div
          role="progressbar"
          aria-label={t("botTools.progress.label")}
          aria-valuemin={0}
          aria-valuemax={item.total}
          aria-valuenow={Math.round(line.done * item.total)}
          aria-valuetext={line.text}
          className="h-1 w-full max-w-64 overflow-hidden rounded-full bg-surface-3"
        >
          <div
            data-testid="progress-bar"
            className="h-full rounded-full bg-accent"
            style={{ width: `${Math.round(line.done * 100)}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}
