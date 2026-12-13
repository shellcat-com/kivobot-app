import type { AllowScope, Approval, ApprovalDecision } from "@kivobot/contracts";
import { Button, Popover, PopoverClose } from "@kivobot/ui";
import { Ban, Check, Clock, TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { t } from "../../../copy/en";
import { useApprovals } from "../../../hooks";
import { appCardName } from "../logic/appCard";
import { coverageFor } from "../logic/coverage";
import { timeLabel } from "../logic/format";
import { isSaveCard } from "../logic/saveCard";
import { isSiteCard } from "../logic/siteCard";
import { useApproval } from "../state";
import { CardFrame, type CardVariant } from "./CardFrame";

function Mono(props: { children: ReactNode }) {
  return (
    <code className="rounded-control bg-surface-3 px-1 font-code text-code [overflow-wrap:anywhere]">
      {props.children}
    </code>
  );
}

/** What "Always allow" covers, in words, with the exact command or path in monospace. */
export function CoverageText(props: { approval: Pick<Approval, "toolKind" | "detail"> }) {
  const coverage = coverageFor(props.approval);
  if (coverage === null) return null;
  const [before, after = ""] = t(`chat.approval.covers.${coverage.words}`).split("{detail}");
  return (
    <>
      {before}
      <Mono>{coverage.detail}</Mono>
      {after}
    </>
  );
}

function ScopeChoice(props: {
  title: string;
  covers: string;
  approval: Approval;
  onPick: () => void;
}) {
  const [before, after = ""] = props.covers.split("{covers}");
  return (
    <PopoverClose asChild>
      <button
        type="button"
        onClick={props.onPick}
        className="flex w-full flex-col items-start gap-0.5 rounded-control px-2 py-1.5 text-left hover:bg-surface-3"
      >
        <span className="text-body font-medium">{props.title}</span>
        <span className="text-small text-muted">
          {before}
          <CoverageText approval={props.approval} />
          {after}
        </span>
      </button>
    </PopoverClose>
  );
}

function decidedLine(card: Approval): { icon: ReactNode; text: string } {
  const when = card.decidedAt ? ` · ${timeLabel(card.decidedAt)}` : "";
  const icon = (Icon: typeof Check, tone: string) => (
    <Icon className={`size-4 shrink-0 ${tone}`} strokeWidth={1.5} aria-hidden="true" />
  );
  const save = isSaveCard(card);
  switch (card.status) {
    case "allowed":
      return {
        icon: icon(Check, "text-success"),
        text: t(save ? "chat.approval.savedByYou" : "chat.approval.allowedByYou") + when,
      };
    case "denied":
      return {
        icon: icon(Ban, "text-danger"),
        text: t(save ? "chat.approval.notSavedByYou" : "chat.approval.deniedByYou") + when,
      };
    case "expired":
      return { icon: icon(Clock, "text-muted"), text: t("chat.approval.expired") };
    default:
      return { icon: icon(Ban, "text-muted"), text: t("chat.approval.cancelled") };
  }
}

/**
 * A request to do something risky. Pinned above the message box while pending, with Allow
 * once, Always allow, and Deny. In the transcript a pending card says where to answer it, and
 * a decided card says what was decided and by whom. It never takes focus by itself.
 */
export function ApprovalCard(props: { approvalId: string; variant?: CardVariant }) {
  const variant = props.variant ?? "inline";
  const card = useApproval(props.approvalId);
  const { respond } = useApprovals();
  const [busy, setBusy] = useState<ApprovalDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!card) return null;
  const pending = card.status === "pending";
  const interactive = pending && variant === "pinned";
  const save = isSaveCard(card);
  const site = isSiteCard(card);
  const app = appCardName(card);

  const decide = async (decision: ApprovalDecision, scope?: AllowScope) => {
    setBusy(decision);
    setError(null);
    try {
      await respond(card.id, decision, scope ? { scope } : {});
    } catch (e) {
      setError(
        t("chat.approval.couldNotAnswer", { reason: e instanceof Error ? e.message : String(e) }),
      );
    } finally {
      setBusy(null);
    }
  };

  const decided = pending ? null : decidedLine(card);
  // In the transcript a pending card is one short reminder; the full card is pinned.
  const reminder = pending && variant === "inline";
  return (
    <CardFrame
      data-testid={variant === "pinned" ? "pinned-approval-card" : "approval-card"}
      landmark={variant === "pinned"}
      data-status={card.status}
      data-card-id={card.id}
      kind={t("chat.approval.label")}
      title={card.title}
      helperLabel={card.helperLabel}
      needsYou={pending}
    >
      {reminder ? null : (
        <code
          data-testid="approval-detail"
          className="block rounded-control bg-surface-1 px-2 py-1.5 font-code text-code whitespace-pre-wrap [overflow-wrap:anywhere]"
        >
          {card.detail}
        </code>
      )}
      {card.warning && !reminder ? (
        <p className="flex items-start gap-1.5 text-small text-warning">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          <span>
            <span className="sr-only">{t("chat.approval.warning")}: </span>
            {card.warning}
          </span>
        </p>
      ) : null}
      {interactive ? (
        <div className="flex flex-wrap gap-2 pt-1">
          <Button
            variant="primary"
            busy={busy === "allow_once"}
            disabled={busy !== null && busy !== "allow_once"}
            onClick={() => void decide("allow_once")}
          >
            {save
              ? t("chat.approval.save")
              : site
                ? t("screen.card.allow")
                : t("chat.approval.allowOnce")}
          </Button>
          {card.canAlwaysAllow && coverageFor(card) !== null ? (
            <Popover
              label={t("chat.approval.chooseScope")}
              side="top"
              className="flex w-80 flex-col gap-1 p-2"
              trigger={
                <Button
                  busy={busy === "allow_always"}
                  disabled={busy !== null && busy !== "allow_always"}
                >
                  {t("chat.approval.allowAlways")}
                </Button>
              }
            >
              <p className="px-2 pt-1 pb-1 text-caption text-muted">
                {t("chat.approval.chooseScope")}
              </p>
              <ScopeChoice
                title={t("chat.approval.inThisChat")}
                covers={t("chat.approval.scopeChat")}
                approval={card}
                onPick={() => void decide("allow_always", "chat")}
              />
              <ScopeChoice
                title={
                  app === null
                    ? t("chat.approval.alwaysForBot")
                    : t("chat.approval.alwaysForApp", { app })
                }
                covers={
                  app === null
                    ? t("chat.approval.scopeBot")
                    : t("chat.approval.scopeApp", { app, covers: "{covers}" })
                }
                approval={card}
                onPick={() => void decide("allow_always", "bot")}
              />
            </Popover>
          ) : null}
          <Button
            busy={busy === "deny"}
            disabled={busy !== null && busy !== "deny"}
            onClick={() => void decide("deny")}
          >
            {save
              ? t("chat.approval.dontSave")
              : site
                ? t("screen.card.deny")
                : t("chat.approval.deny")}
          </Button>
        </div>
      ) : pending && variant === "inline" ? (
        <p className="text-small text-muted">{t("chat.waitingAbove")}</p>
      ) : decided ? (
        <p className="flex items-center gap-1.5 text-small text-muted" data-testid="card-result">
          {decided.icon}
          {decided.text}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
    </CardFrame>
  );
}
