import type { WorkflowReviewItem } from "@kivobot/contracts";
import { WORKFLOW_LIMITS } from "@kivobot/contracts";
import { Button, Textarea } from "@kivobot/ui";
import { Workflow } from "lucide-react";
import { useId, useRef, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { CardFrame } from "../chat/cards/CardFrame";
import type { ItemRendererProps } from "../chat/registry";
import { shell } from "../shell/store";

// The `workflow_review` card (M2, T43): a workflow waits for the user to look at a step's
// reply. Approve goes on, Send back runs that step again with a note, Stop ends the run.

/** Longer replies show this much until the user asks for all of it. */
const PREVIEW_CHARS = 600;

function decided(item: WorkflowReviewItem): string | null {
  switch (item.status) {
    case "approved":
      return t("workflows.card.approved");
    case "sent_back":
      return t("workflows.card.sentBack", { note: item.note ?? "" });
    case "stopped":
      return t("workflows.card.stopped");
    default:
      return null;
  }
}

export function ReviewCard({ item, context }: ItemRendererProps<"workflow_review">) {
  const [busy, setBusy] = useState<"approve" | "send_back" | "stop" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");
  const [all, setAll] = useState(false);
  const noteId = useId();
  const sendBackRef = useRef<HTMLButtonElement>(null);
  const done = decided(item);

  if (context.nested) {
    return (
      <p className="flex items-center gap-2 text-small text-muted" data-testid="review-card-line">
        <Workflow className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
        {t("workflows.card.line", { number: item.stepNumber, name: item.workflowName })}
      </p>
    );
  }

  const answer = async (response: "approve" | "send_back" | "stop") => {
    setBusy(response);
    setError(null);
    try {
      await call("workflows.review", {
        itemId: item.id,
        response,
        ...(response === "send_back" ? { note: note.trim() } : {}),
      });
      setNoting(false);
    } catch (e) {
      setError(t("workflows.card.failed", { reason: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(null);
    }
  };

  const long = item.output.length > PREVIEW_CHARS;
  const shown = long && !all ? `${item.output.slice(0, PREVIEW_CHARS).trimEnd()}…` : item.output;

  return (
    <CardFrame
      title={t("workflows.card.title", { number: item.stepNumber })}
      kind={t("workflows.card.kind")}
      helperLabel={null}
      needsYou={item.status === "pending"}
      data-testid="review-card"
      data-status={item.status}
    >
      <p className="text-small text-muted">
        <button
          type="button"
          className="underline-offset-2 hover:underline focus-visible:underline"
          onClick={() => shell().openSettings("workflows")}
        >
          {t("workflows.card.from", { name: item.workflowName })}
        </button>
      </p>
      {item.instruction ? (
        <p className="text-body">{t("workflows.card.check", { instruction: item.instruction })}</p>
      ) : null}
      <div className="rounded-control bg-surface-3 px-3 py-2">
        <p className="text-small break-words whitespace-pre-wrap" data-testid="review-card-output">
          {shown}
        </p>
        {long ? (
          <Button variant="text" className="mt-1 -ml-2" onClick={() => setAll((v) => !v)}>
            {all ? t("workflows.card.showLess") : t("workflows.card.showAll")}
          </Button>
        ) : null}
      </div>
      {done ? (
        <p className="text-small text-muted" data-testid="review-card-decided">
          {done}
        </p>
      ) : noting ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (note.trim() !== "") void answer("send_back");
          }}
        >
          <label htmlFor={noteId} className="text-caption font-medium text-muted">
            {t("workflows.card.sendBackNote")}
          </label>
          <Textarea
            id={noteId}
            rows={3}
            autoFocus
            value={note}
            maxLength={WORKFLOW_LIMITS.note}
            placeholder={t("workflows.card.sendBackPlaceholder")}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setNoting(false);
                sendBackRef.current?.focus();
              }
            }}
            data-testid="review-card-note"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              variant="primary"
              busy={busy === "send_back"}
              disabled={busy !== null || note.trim() === ""}
              data-testid="review-card-send"
            >
              {t("workflows.card.send")}
            </Button>
            <Button
              type="button"
              variant="text"
              onClick={() => setNoting(false)}
              disabled={busy !== null}
            >
              {t("workflows.card.cancelNote")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            busy={busy === "approve"}
            disabled={busy !== null}
            onClick={() => void answer("approve")}
            data-testid="review-card-approve"
          >
            {t("workflows.card.approve")}
          </Button>
          <Button
            ref={sendBackRef}
            busy={busy === "send_back"}
            disabled={busy !== null}
            onClick={() => setNoting(true)}
            data-testid="review-card-send-back"
          >
            {t("workflows.card.sendBack")}
          </Button>
          <Button
            variant="text"
            busy={busy === "stop"}
            disabled={busy !== null}
            onClick={() => void answer("stop")}
            data-testid="review-card-stop"
          >
            {t("workflows.card.stop")}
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
