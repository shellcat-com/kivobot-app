// The billing label shown with a provider and with a model (master plan 4.11).

import type { BillingKind, Connection, ModelInfo } from "@kivobot/contracts";

export const BILLING_TEXT: Readonly<Record<BillingKind, string>> = {
  plan: "Uses your plan limits",
  api_key: "Billed per token to your API key",
  free: "Free model. The provider may keep or train on prompts",
  local: "Runs on this Mac. Nothing leaves it",
  unknown: "Check the provider for pricing",
};

export interface BillingLabel {
  kind: BillingKind;
  text: string;
}

/**
 * The label for a bot on this connection and model. A model's own tag wins: a free model on an
 * OpenCode connection is free, and a local one is local. Otherwise the connection's billing.
 * The plan text names the engine's plan, such as "Uses your Claude Code plan limits".
 */
export function billingLabelFor(
  connection: Pick<Connection, "billing" | "label">,
  model?: Pick<ModelInfo, "tags"> | null,
): BillingLabel {
  let kind: BillingKind = connection.billing;
  if (model?.tags.includes("free")) kind = "free";
  else if (model?.tags.includes("local")) kind = "local";
  else if (model?.tags.includes("paid") && kind === "unknown") kind = "api_key";
  const text = kind === "plan" ? `Uses your ${connection.label} plan limits` : BILLING_TEXT[kind];
  return { kind, text };
}
