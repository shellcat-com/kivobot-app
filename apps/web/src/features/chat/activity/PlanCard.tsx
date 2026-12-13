import type { PlanItem } from "@kivobot/contracts";
import { cn } from "@kivobot/ui";
import { Circle, CircleCheck, CircleDot } from "lucide-react";
import { t } from "../../../copy/en";

/** The bot's plan. Each step shows its state as an icon and a word for screen readers. */
export function PlanCard(props: { item: PlanItem }) {
  const { steps } = props.item;
  const done = steps.filter((s) => s.status === "done").length;
  return (
    <section
      data-testid="plan"
      aria-label={t("chat.plan.title")}
      className="flex max-w-(--reading-width) flex-col gap-2 rounded-card bg-surface-2 p-3"
    >
      <header className="flex items-baseline justify-between gap-2">
        <h3 className="text-body font-semibold">{t("chat.plan.title")}</h3>
        <span className="text-caption text-muted tabular-nums">
          {t("chat.plan.progress", { done, total: steps.length })}
        </span>
      </header>
      <ol className="flex flex-col gap-1">
        {steps.map((step, i) => {
          const Icon =
            step.status === "done" ? CircleCheck : step.status === "active" ? CircleDot : Circle;
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: steps are identified by their place.
              key={i}
              data-status={step.status}
              className={cn(
                "flex items-start gap-2 text-small",
                step.status === "done" && "text-muted",
                step.status === "active" && "font-medium text-fg",
                step.status === "pending" && "text-muted",
              )}
            >
              <Icon
                className={cn(
                  "mt-0.5 size-4 shrink-0",
                  step.status === "done"
                    ? "text-success"
                    : step.status === "active"
                      ? "text-fg"
                      : "text-faint",
                )}
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span className="sr-only">{t(`chat.plan.${step.status}`)}: </span>
              <span>{step.text}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
