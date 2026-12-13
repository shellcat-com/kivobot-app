import { cn } from "@kivobot/ui";
import { CircleAlert, Info, Lightbulb, type LucideIcon, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { t } from "../../../copy/en";
import type { CalloutKind } from "./blocks";

const ICONS: Record<CalloutKind, LucideIcon> = {
  note: Info,
  tip: Lightbulb,
  important: CircleAlert,
  warning: TriangleAlert,
};

/** A note box: a blockquote that starts with Note, Tip, Important, or Warning (T49). */
export function Callout(props: { kind: CalloutKind; children?: ReactNode }) {
  const Icon = ICONS[props.kind];
  const tone = props.kind === "warning" ? "text-warning" : "text-muted";
  return (
    <aside
      data-testid="callout"
      data-callout={props.kind}
      className="flex flex-col gap-1 rounded-card bg-surface-2 p-3 text-fg"
    >
      <p className={cn("flex items-center gap-2 text-caption font-semibold", tone)}>
        <Icon className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
        {t(`replies.callout.${props.kind}`)}
      </p>
      <div className="flex flex-col gap-2">{props.children}</div>
    </aside>
  );
}
