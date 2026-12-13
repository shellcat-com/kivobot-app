import type { LimitReachedItem } from "@kivobot/contracts";
import { Button } from "@kivobot/ui";
import { Gauge } from "lucide-react";
import { useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { CardFrame } from "../chat/cards/CardFrame";
import type { ItemRendererProps } from "../chat/registry";
import { shell } from "../shell/store";
import { dollars } from "./money";

function decided(item: LimitReachedItem): string | null {
  switch (item.status) {
    case "raised":
      return t("spending.card.raised");
    case "ran_once":
      return t("spending.card.ranOnce");
    case "reset":
      return t("spending.card.reset");
    case "cancelled":
      return t("spending.card.cancelled");
    default:
      return null;
  }
}

/**
 * The `limit_reached` card (T39): a run on a provider billed per token waits because a
 * spending limit was reached. Raise limit opens Settings → Usage; the run starts once it fits.
 */
export function LimitCard({ item, context }: ItemRendererProps<"limit_reached">) {
  const [busy, setBusy] = useState<"run_once" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const done = decided(item);
  if (context.nested) {
    return (
      <p className="flex items-center gap-2 text-small text-muted" data-testid="limit-card-line">
        <Gauge className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
        {t("spending.card.line", { provider: item.providerLabel })}
      </p>
    );
  }
  const answer = async (response: "run_once" | "cancel") => {
    setBusy(response);
    setError(null);
    try {
      await call("limits.respond", { itemId: item.id, response });
    } catch (e) {
      setError(t("spending.card.failed", { reason: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(null);
    }
  };
  return (
    <CardFrame
      title={t("spending.card.title")}
      kind={t("spending.card.kind")}
      helperLabel={null}
      needsYou={item.status === "pending"}
      data-testid="limit-card"
      data-status={item.status}
    >
      <p className="text-body">
        {t(`spending.card.body.${item.scope}`, {
          provider: item.providerLabel,
          spent: dollars(item.spentUsd),
          limit: dollars(item.limitUsd),
        })}
      </p>
      {done ? null : <p className="text-small text-muted">{t("spending.card.note")}</p>}
      {done ? (
        <p className="text-small text-muted" data-testid="limit-card-decided">
          {done}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" onClick={() => shell().openSettings("usage")}>
            {t("spending.card.raise")}
          </Button>
          <Button
            busy={busy === "run_once"}
            disabled={busy !== null}
            onClick={() => answer("run_once")}
          >
            {t("spending.card.runOnce")}
          </Button>
          <Button
            variant="text"
            busy={busy === "cancel"}
            disabled={busy !== null}
            onClick={() => answer("cancel")}
          >
            {t("spending.card.cancel")}
          </Button>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
    </CardFrame>
  );
}
