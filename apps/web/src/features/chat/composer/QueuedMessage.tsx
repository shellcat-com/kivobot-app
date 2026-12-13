import type { UserMessageItem } from "@kivobot/contracts";
import { IconButton } from "@kivobot/ui";
import { Clock, X } from "lucide-react";
import { useState } from "react";
import { t } from "../../../copy/en";
import { removeQueued, useRunRecord } from "../state";

/**
 * A message that waits for the bot to finish. It sits under the active reply and can be
 * removed, which cancels its run before it starts.
 */
export function QueuedMessage(props: { item: UserMessageItem }) {
  const { item } = props;
  const run = useRunRecord(item.runId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const removed = run?.status === "cancelled" && run.startedAt === null;
  return (
    <div data-testid="queued-message" className="flex flex-col items-end gap-1">
      <div className="flex max-w-[min(85%,var(--reading-width))] items-start gap-1 rounded-card border border-border border-dashed py-1.5 pr-1 pl-3">
        <p className="min-w-0 flex-1 py-0.5 whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">
          {item.text}
        </p>
        {item.runId !== null && !removed ? (
          <IconButton
            label={t("chat.removeQueued")}
            busy={busy}
            onClick={async () => {
              if (item.runId === null) return;
              setBusy(true);
              setError(null);
              try {
                await removeQueued(item.runId);
              } catch (e) {
                setError(
                  t("chat.couldNotRemove", { reason: e instanceof Error ? e.message : String(e) }),
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            <X className="size-4" strokeWidth={1.5} aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
      <span className="inline-flex items-center gap-1 text-caption text-faint">
        <Clock className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
        {removed ? t("chat.removedFromQueue") : t("chat.queued")}
      </span>
      {error ? (
        <span role="alert" className="text-caption text-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}
