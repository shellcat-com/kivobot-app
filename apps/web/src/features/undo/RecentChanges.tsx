import type { Change } from "@kivobot/contracts";
import { Button, Skeleton } from "@kivobot/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { onLive } from "../../client/live";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useConnectionStatus } from "../../hooks";
import { dayLabel, timeLabel } from "../chat/logic/format";
import { SettingsGroupCard, SettingsRow } from "../settings/SettingsRow";
import { undoChange } from "./ChangeNotices";

/** "Today, 9:41 AM". */
export function changedAt(iso: string, now = new Date()): string {
  const day = dayLabel(iso, now, {
    today: t("undo.recent.today"),
    yesterday: t("undo.recent.yesterday"),
  });
  return t("undo.recent.at", { day, time: timeLabel(iso) });
}

function ChangeRow(props: { change: Change; onUndone: () => void }) {
  const { change } = props;
  const [busy, setBusy] = useState(false);
  // The Undo button goes once it worked; focus stays on this row's status, not the page.
  const statusRef = useRef<HTMLSpanElement>(null);
  const [refocus, setRefocus] = useState(false);
  useEffect(() => {
    if (refocus && change.undoneAt !== null) {
      statusRef.current?.focus();
      setRefocus(false);
    }
  }, [refocus, change.undoneAt]);
  const status = change.undoneAt !== null ? t("undo.recent.undone") : change.blocked;
  return (
    <SettingsRow
      plain
      title={change.title}
      help={
        <span data-testid="change-help" ref={statusRef} tabIndex={-1}>
          {changedAt(change.createdAt)}
          {status ? ` · ${status}` : ""}
        </span>
      }
    >
      {change.canUndo ? (
        <Button
          busy={busy}
          aria-label={t("undo.recent.undoLabel", { title: change.title })}
          data-testid="change-undo"
          onClick={async () => {
            setBusy(true);
            const ok = await undoChange(change);
            setBusy(false);
            if (ok) setRefocus(true);
            props.onUndone();
          }}
        >
          {t("undo.recent.undo")}
        </Button>
      ) : null}
    </SettingsRow>
  );
}

/** Settings → Data → Recent changes: the KivoBot actions of the last 7 days, with Undo. */
export function RecentChanges() {
  const { connection } = useConnectionStatus();
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    call("changes.recent", {}).then(
      (r) => setChanges(r.changes),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  }, []);
  useEffect(() => {
    if (connection === "open") load();
  }, [connection, load]);
  useEffect(
    () =>
      onLive((event) => {
        if (event.type === "change.recorded") load();
      }),
    [load],
  );
  return (
    <SettingsGroupCard title={t("undo.recent.title")} help={t("undo.recent.help")}>
      <div data-testid="recent-changes" className="contents">
        {error ? (
          <SettingsRow
            plain
            title={t("undo.recent.title")}
            help={
              <span role="alert" className="text-danger">
                {t("undo.recent.failed", { reason: error })}
              </span>
            }
          >
            <Button variant="text" onClick={load}>
              {t("undo.recent.retry")}
            </Button>
          </SettingsRow>
        ) : changes === null ? (
          <SettingsRow
            plain
            title={t("undo.recent.title")}
            help={<Skeleton className="h-4 w-64" />}
          >
            <span className="sr-only">{t("undo.recent.loading")}</span>
          </SettingsRow>
        ) : changes.length === 0 ? (
          <SettingsRow plain title={t("undo.recent.empty")} />
        ) : (
          changes.map((c) => <ChangeRow key={c.id} change={c} onUndone={load} />)
        )}
      </div>
    </SettingsGroupCard>
  );
}
