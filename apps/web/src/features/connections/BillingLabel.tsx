import type { BillingKind } from "@kivobot/contracts";
import { Badge } from "@kivobot/ui";
import { CircleDollarSign, Gift, HardDrive, HelpCircle, Ticket } from "lucide-react";
import { t } from "../../copy/en";
import { billingText } from "./status";

const ICONS = {
  plan: Ticket,
  api_key: CircleDollarSign,
  free: Gift,
  local: HardDrive,
  unknown: HelpCircle,
} as const;

/** How a provider is paid for, in one line (master plan 4.11). */
export function BillingLabel(props: { billing: BillingKind; provider: string }) {
  const Icon = ICONS[props.billing];
  return (
    <span
      className="inline-flex items-start gap-2 text-small text-muted"
      data-testid="billing-label"
    >
      <Icon className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      <span>
        <span className="sr-only">{t("connections.billingPrefix")} </span>
        {billingText(props.billing, props.provider)}
      </span>
    </span>
  );
}

/** A model tag such as Free or Local. */
export function ModelTag(props: { tag: string }) {
  return (
    <Badge className="font-normal text-muted">{t(`connections.tag.${props.tag as "free"}`)}</Badge>
  );
}
