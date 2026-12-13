import type { Bot, Routine, RoutineRun } from "@kivobot/contracts";
import { Button, cn, Switch } from "@kivobot/ui";
import { ChevronRight, CirclePause, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { t } from "../../../copy/en";
import { useSettings } from "../../../hooks";
import { timeLabel, whenLabel } from "../../chat/logic/format";
import {
  type Load,
  routineActions,
  useOnline,
  usePanelRoutines,
  useRoutineHistory,
} from "../data/hooks";
import { codeWords, reasonOf, runStatusWord } from "../logic/words";
import { InlineError, ListSkeleton, ReadOnlyNote } from "../parts";
import { usePanel } from "../store";
import { RoutineEditor } from "./RoutineEditor";

const whenWords = (word: string, vars: Record<string, string | number>) =>
  t(`chat.when.${word}` as never, vars);

/** The Routines tab: the bot's routines, each with a switch, and the editor. */
export function RoutinesTab(props: { bot: Bot }) {
  const { bot } = props;
  const { routines, loading, error } = usePanelRoutines(bot.id);
  const { settings } = useSettings();
  const online = useOnline();
  const [notice, setNotice] = useState<string | null>(null);
  // The open editor and its draft live in the panel store, so they are still there after
  // a tab change, a closed panel, or a bot switch.
  const edit = usePanel((s) => s.routineEdits[bot.id]) ?? null;
  const setEdit = usePanel((s) => s.setRoutineEdit);
  const pending = usePanel((s) => s.pendingNewRoutine);
  const saved = edit?.routineId ? (routines.find((r) => r.id === edit.routineId) ?? null) : null;
  const gone = edit !== null && edit.routineId !== null && !saved && !loading && !error;

  // "New routine" from the command palette. The flag waits until this tab is showing.
  useEffect(() => {
    if (!pending || !usePanel.getState().takeNewRoutine()) return;
    if (online && !usePanel.getState().routineEdits[bot.id]) {
      setEdit(bot.id, { routineId: null, draft: null });
    }
  }, [pending, online, bot.id, setEdit]);

  // The routine being edited was deleted elsewhere.
  useEffect(() => {
    if (gone) setEdit(bot.id, null);
  }, [gone, bot.id, setEdit]);

  const tz = settings?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
  return (
    <>
      <RoutinesView
        botName={bot.name}
        routines={routines}
        loading={loading}
        error={error}
        online={online}
        notice={notice}
        onNew={() => setEdit(bot.id, { routineId: null, draft: null })}
        onEdit={(r) => setEdit(bot.id, { routineId: r.id, draft: null })}
        onNotice={setNotice}
      />
      {edit && (edit.routineId === null || saved) ? (
        <RoutineEditor
          key={edit.routineId ?? "new"}
          bot={bot}
          routine={saved}
          timeZone={saved ? saved.schedule.tz : tz}
          draft={edit.draft}
          onDraft={(draft) => setEdit(bot.id, { routineId: edit.routineId, draft })}
          onClose={() => setEdit(bot.id, null)}
          onSaved={(r) => {
            setEdit(bot.id, null);
            setNotice(t("panels.routines.savedRoutine", { name: r.name }));
          }}
        />
      ) : null}
    </>
  );
}

/** The list, from data alone, so every state can be drawn in a test. */
export function RoutinesView(props: {
  botName: string;
  routines: Routine[];
  loading: boolean;
  error: string | null;
  online: boolean;
  notice: string | null;
  onNew: () => void;
  onEdit: (routine: Routine) => void;
  onNotice: (text: string) => void;
  now?: Date;
}) {
  const newButton = (
    <Button
      variant="secondary"
      icon={<Plus className="size-4" strokeWidth={1.5} aria-hidden="true" />}
      disabled={!props.online || props.error !== null}
      disabledReason={props.online ? codeWords(props.error ?? "") : t("panels.offlineShort")}
      onClick={props.onNew}
      data-testid="routine-new"
    >
      {t("panels.routines.new")}
    </Button>
  );
  return (
    <div className="flex flex-col gap-4" data-testid="routines-tab">
      {props.online ? null : <ReadOnlyNote />}
      {props.loading ? (
        <ListSkeleton label={t("panels.routines.loading")} rows={3} testId="routines-loading" />
      ) : props.error ? (
        <InlineError
          text={t("panels.couldNotLoad", { reason: codeWords(props.error) })}
          testId="routines-error"
        />
      ) : props.routines.length === 0 ? (
        <div className="flex flex-col items-start gap-3" data-testid="routines-empty">
          <p className="text-small text-muted">
            {t("panels.routines.empty", { name: props.botName })}
          </p>
          {newButton}
        </div>
      ) : (
        <>
          <ul className="flex flex-col gap-2" data-testid="routines-list">
            {props.routines.map((r) => (
              <RoutineRow
                key={r.id}
                routine={r}
                online={props.online}
                onEdit={() => props.onEdit(r)}
                onNotice={props.onNotice}
                now={props.now}
              />
            ))}
          </ul>
          <div>{newButton}</div>
        </>
      )}
      <p className="text-caption text-muted">{t("panels.routines.awakeNote")}</p>
      <p role="status" className="sr-only">
        {props.notice ?? ""}
      </p>
    </div>
  );
}

/** "Paused", or the schedule in words with the next run. */
export function routineLine(routine: Routine, now: Date): { schedule: string; next: string } {
  if (!routine.enabled) return { schedule: t("panels.routines.paused"), next: "" };
  const next = routine.nextRunAt
    ? t("panels.routines.next", { when: whenLabel(routine.nextRunAt, now, whenWords) })
    : t("panels.routines.noNext");
  return { schedule: routine.scheduleText, next };
}

function RoutineRow(props: {
  routine: Routine;
  online: boolean;
  onEdit: () => void;
  onNotice: (text: string) => void;
  now: Date | undefined;
}) {
  const { routine } = props;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"toggle" | "run" | "delete" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const bodyId = useId();
  const line = routineLine(routine, props.now ?? new Date());

  const act = async (
    kind: "toggle" | "run" | "delete",
    work: () => Promise<unknown>,
    done?: string,
  ) => {
    setBusy(kind);
    setError(null);
    try {
      await work();
      if (done) props.onNotice(done);
      return true;
    } catch (e) {
      setError(t("panels.routines.couldNot", { reason: reasonOf(e) }));
      return false;
    } finally {
      setBusy(null);
    }
  };

  return (
    <li
      className="flex flex-col rounded-card bg-surface-2"
      data-testid="routine-row"
      data-enabled={routine.enabled}
    >
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-control text-left"
          data-testid="routine-open"
        >
          <ChevronRight
            className={cn(
              "size-4 shrink-0 text-muted transition-[rotate] duration-(--duration-popover)",
              open ? "rotate-90" : "",
            )}
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-body font-medium">{routine.name}</span>
            <span className="flex items-center gap-1 truncate text-small text-muted">
              {routine.enabled ? null : (
                <CirclePause className="size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
              )}
              <span className="truncate" data-testid="routine-schedule">
                {line.schedule}
              </span>
            </span>
            {line.next ? (
              <span className="truncate text-caption text-muted">{line.next}</span>
            ) : null}
          </span>
        </button>
        <Switch
          checked={routine.enabled}
          aria-label={t("panels.routines.enable", { name: routine.name })}
          disabled={!props.online || busy !== null}
          onCheckedChange={(enabled) =>
            void act("toggle", () => routineActions.update({ id: routine.id, enabled }))
          }
        />
      </div>
      {open ? (
        <div
          id={bodyId}
          className="flex flex-col gap-3 border-t border-border px-3 pt-2 pb-3"
          data-testid="routine-body"
        >
          <dl className="flex flex-col gap-2 text-small">
            <div>
              <dt className="text-caption text-muted">{t("panels.routines.instruction")}</dt>
              <dd className="whitespace-pre-wrap break-words">{routine.instruction}</dd>
            </div>
            <div>
              <dt className="text-caption text-muted">{t("panels.routines.schedule")}</dt>
              <dd>
                {routine.scheduleText}
                {routine.enabled ? "" : ` · ${t("panels.routines.paused")}`}
              </dd>
            </div>
            <div>
              <dt className="text-caption text-muted">{t("panels.routines.missed")}</dt>
              <dd>
                {routine.missedPolicy === "skip"
                  ? t("panels.routines.missedSkip")
                  : t("panels.routines.missedRunOnce")}
              </dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              icon={<Play className="size-4" strokeWidth={1.5} aria-hidden="true" />}
              busy={busy === "run"}
              disabled={!props.online}
              disabledReason={t("panels.offlineShort")}
              onClick={() =>
                void act(
                  "run",
                  () => routineActions.runNow(routine.id),
                  t("panels.routines.runNowDone", { name: routine.name }),
                ).then(() => setHistoryVersion((n) => n + 1))
              }
              data-testid="routine-run"
            >
              {t("panels.routines.runNow")}
            </Button>
            <Button
              variant="secondary"
              icon={<Pencil className="size-4" strokeWidth={1.5} aria-hidden="true" />}
              disabled={!props.online}
              disabledReason={t("panels.offlineShort")}
              onClick={props.onEdit}
              data-testid="routine-edit"
            >
              {t("panels.edit")}
            </Button>
            {confirmDelete ? (
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-small">
                  {t("panels.routines.deleteConfirm", { name: routine.name })}
                </span>
                <Button variant="text" onClick={() => setConfirmDelete(false)}>
                  {t("panels.cancel")}
                </Button>
                <Button
                  variant="danger"
                  busy={busy === "delete"}
                  onClick={() =>
                    void act(
                      "delete",
                      () => routineActions.remove(routine.id),
                      t("panels.routines.deleted", { name: routine.name }),
                    )
                  }
                  data-testid="routine-delete-confirm"
                >
                  {t("panels.delete")}
                </Button>
              </span>
            ) : (
              <Button
                variant="text"
                icon={
                  <Trash2 className="size-4 text-danger" strokeWidth={1.5} aria-hidden="true" />
                }
                disabled={!props.online}
                disabledReason={t("panels.offlineShort")}
                onClick={() => setConfirmDelete(true)}
                data-testid="routine-delete"
              >
                {t("panels.delete")}
              </Button>
            )}
          </div>
          <History routineId={routine.id} version={historyVersion} />
        </div>
      ) : null}
      {error ? (
        <div className="px-3 pb-2">
          <InlineError text={error} />
        </div>
      ) : null}
    </li>
  );
}

function History(props: { routineId: string; version: number }) {
  const load = useRoutineHistory(props.routineId, props.version);
  return (
    <section className="flex flex-col gap-1" aria-label={t("panels.routines.history")}>
      <h4 className="text-caption font-medium text-muted">{t("panels.routines.history")}</h4>
      <HistoryList load={load} />
    </section>
  );
}

export function HistoryList(props: { load: Load<RoutineRun[]> }) {
  const { load } = props;
  if (load.state === "loading")
    return <ListSkeleton label={t("panels.routines.historyLoading")} rows={2} />;
  if (load.state === "error") {
    return (
      <InlineError
        text={t("panels.couldNotLoad", { reason: codeWords(load.reason) })}
        onRetry={load.retry}
      />
    );
  }
  if (load.data.length === 0) {
    return <p className="text-small text-muted">{t("panels.routines.historyEmpty")}</p>;
  }
  return (
    <ol className="flex flex-col text-small" data-testid="routine-history">
      {load.data.map((run) => (
        <li key={run.id} className="flex items-baseline gap-2 py-0.5">
          <span className="w-36 shrink-0 text-muted tabular-nums">
            {new Date(run.firedAt).toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            })}{" "}
            {timeLabel(run.firedAt)}
          </span>
          <span className={cn(run.status === "failed" ? "text-danger" : "")}>
            {runStatusWord(run.status)}
          </span>
          {run.note ? <span className="truncate text-muted">{run.note}</span> : null}
        </li>
      ))}
    </ol>
  );
}
