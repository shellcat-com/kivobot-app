import type { ReasoningItem } from "@kivobot/contracts";
import { ChevronRight } from "lucide-react";
import { t } from "../../../copy/en";

/** The bot's thinking, folded away. Opens to the text. */
export function ReasoningRow(props: { item: ReasoningItem }) {
  const { item } = props;
  return (
    <details data-testid="reasoning" className="group/reasoning text-small text-muted">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-control py-1 pr-2 hover:text-fg [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="size-4 transition-transform duration-(--duration-press) group-open/reasoning:rotate-90 motion-reduce:transition-none"
          strokeWidth={1.5}
          aria-hidden="true"
        />
        {item.streaming ? t("chat.reasoning") : t("chat.reasoningDone")}
      </summary>
      <p className="mt-1 border-border border-l-2 pl-3 whitespace-pre-wrap [overflow-wrap:anywhere]">
        {item.text}
      </p>
    </details>
  );
}
