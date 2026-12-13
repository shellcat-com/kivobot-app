import type { ToolCallItem } from "@kivobot/contracts";
import { cn } from "@kivobot/ui";
import { ChevronRight, CircleDashed } from "lucide-react";
import { useId, useState } from "react";
import { t } from "../../../copy/en";
import { type ActivitySummary, summarizeActivity } from "../logic/rows";
import { ToolCard } from "./ToolCard";

/** "Ran 2 commands, edited 1 file", from the counts. */
export function activityLine(summary: ActivitySummary): string {
  const parts = summary.parts.map(({ kind, count }) =>
    t(`chat.activity.${kind}.${count === 1 ? "one" : "other"}`, { n: count }),
  );
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Consecutive tool calls on one line. It opens to a card per call. */
export function ActivityGroup(props: { tools: ToolCallItem[] }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const summary = summarizeActivity(props.tools);
  const problems = [
    summary.failed > 0 ? t("chat.activity.failedCount", { n: summary.failed }) : null,
    summary.denied > 0 ? t("chat.activity.deniedCount", { n: summary.denied }) : null,
  ].filter(Boolean);
  return (
    <div data-testid="activity-group" className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(!open)}
        className="flex min-h-(--control-height) max-w-full items-center gap-2 self-start rounded-control py-1 pr-2 text-left text-small text-muted hover:text-fg"
      >
        <ChevronRight
          className={cn(
            "size-4 shrink-0 transition-transform duration-(--duration-press) motion-reduce:transition-none",
            open && "rotate-90",
          )}
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <span className="min-w-0">
          <span data-testid="activity-summary">{activityLine(summary)}</span>
          {problems.length > 0 ? <span>, {problems.join(", ")}</span> : null}
        </span>
        {summary.running ? (
          <span className="inline-flex min-w-0 items-center gap-1 text-fg">
            <CircleDashed className="size-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
            <span className="truncate">
              {t("chat.activity.now", { title: summary.running.title })}
            </span>
          </span>
        ) : null}
      </button>
      {open ? (
        <div id={bodyId} className="flex flex-col gap-1.5 pl-6">
          {props.tools.map((tool) => (
            <ToolCard key={tool.id} item={tool} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
