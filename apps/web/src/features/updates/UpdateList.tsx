import type { UpdateRow } from "@kivobot/contracts";
import { Button, cn, Skeleton } from "@kivobot/ui";
import { CircleAlert, CircleCheck, Package } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "../../copy/en";
import { useConnectionStatus } from "../../hooks";
import { CopyCommand } from "../connections/InstallSteps";
import { ProviderIcon } from "../connections/ProviderRow";
import { updateLine } from "../settings/AppUpdates";
import { type KivoBotUpdate, useKivoBotUpdate } from "./kivobot";
import {
  availableRows,
  cancelUpdates,
  checkUpdates,
  fullOutput,
  KIVOBOT_ROW,
  keepWaiting,
  SUCCESS_MS,
  startUpdates,
  useUpdates,
} from "./store";

// The rows of the Updates dialog and of Settings → Updates (M2, T51): KivoBot first, then
// each installed program, with its versions, how it was installed, and its Update button.

/** "2.1.4 → 2.2.0", "2.1.4 · Up to date", or "Version unknown". */
export function versionText(row: UpdateRow): string {
  const current = row.currentVersion;
  if (!current) return t("agentUpdates.versions.unknown");
  if (row.status === "up_to_date") return t("agentUpdates.versions.upToDate", { current });
  if (row.latestVersion && row.latestVersion !== current && row.status !== "done") {
    return t("agentUpdates.versions.newer", { current, latest: row.latestVersion });
  }
  return current;
}

type ButtonState = "update" | "waiting" | "updating" | "updated" | "tryAgain" | null;

export function buttonState(row: UpdateRow, starting: boolean): ButtonState {
  if (starting) return "waiting";
  switch (row.status) {
    case "available":
      return row.canUpdate ? "update" : null;
    case "waiting":
      return "waiting";
    case "running":
      return "updating";
    case "done":
      return "updated";
    case "failed":
    case "timed_out":
    case "cancelled":
      return row.canUpdate ? "tryAgain" : null;
    default:
      return null;
  }
}

const BUTTON_WIDTH = "w-full @min-[25rem]:w-32";

function UpdateButton(props: { row: UpdateRow; state: ButtonState; offline: boolean }) {
  const { row, state, offline } = props;
  if (state === null) return null;
  const label = t(`agentUpdates.button.${state}`);
  const acts = state === "update" || state === "tryAgain";
  return (
    <Button
      variant="secondary"
      className={cn(BUTTON_WIDTH, "shrink-0")}
      busy={state === "updating"}
      disabled={!acts || offline}
      disabledReason={offline ? t("agentUpdates.offlineReason") : undefined}
      icon={
        state === "updated" ? (
          <CircleCheck className="size-4 text-success" strokeWidth={1.5} aria-hidden="true" />
        ) : undefined
      }
      aria-label={acts ? t("agentUpdates.buttonLabel", { name: row.label }) : undefined}
      data-testid="update-button"
      data-state={state}
      onClick={() => {
        if (acts) void startUpdates([row.id]);
      }}
    >
      {label}
    </Button>
  );
}

/** The live output: the code font, 12 lines tall, following the end unless scrolled up. */
function OutputBox(props: { rowId: string; lines: string[] }) {
  const ref = useRef<HTMLElement>(null);
  const stick = useRef(true);
  const [full, setFull] = useState<string | null>(null);
  const [fullFailed, setFullFailed] = useState(false);
  const text = full ?? props.lines.join("\n");
  // A jump, never a smooth scroll, so reduced motion has nothing to remove.
  // biome-ignore lint/correctness/useExhaustiveDependencies: follows each new line.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [text]);
  return (
    <div className="flex flex-col gap-1.5">
      <section
        ref={ref}
        aria-label={t("agentUpdates.output")}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
        tabIndex={0}
        data-testid="update-output"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
        }}
        className="h-[calc(12*1.5em+var(--space-4))] overflow-auto rounded-control bg-surface-3 px-3 py-2 font-code text-code focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <pre className="font-code text-code leading-normal whitespace-pre-wrap break-all text-fg">
          {text || t("agentUpdates.noOutput")}
        </pre>
      </section>
      {full === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="text"
            className="-ml-3 text-muted"
            data-testid="update-show-all"
            onClick={() => {
              setFullFailed(false);
              fullOutput(props.rowId).then(setFull, () => setFullFailed(true));
            }}
          >
            {t("agentUpdates.showAll")}
          </Button>
          {fullFailed ? (
            <span role="alert" className="text-small text-danger">
              {t("agentUpdates.showAllFailed")}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function RowMessage(props: { row: UpdateRow }) {
  const { row } = props;
  const doneAt = useUpdates((s) => s.doneAt[row.id]);
  const [fresh, setFresh] = useState(
    () => doneAt !== undefined && Date.now() - doneAt < SUCCESS_MS,
  );
  useEffect(() => {
    if (doneAt === undefined) return;
    const left = SUCCESS_MS - (Date.now() - doneAt);
    if (left <= 0) {
      setFresh(false);
      return;
    }
    setFresh(true);
    const timer = setTimeout(() => setFresh(false), left);
    return () => clearTimeout(timer);
  }, [doneAt]);
  if (row.status === "done") {
    const version = row.currentVersion ?? row.latestVersion;
    return (
      <p
        className={cn("text-small", fresh ? "text-success" : "text-muted")}
        data-testid="update-message"
      >
        {version ? t("agentUpdates.updatedTo", { version }) : t("agentUpdates.button.updated")}
      </p>
    );
  }
  if (!row.message) return null;
  const bad = row.status === "failed" || row.status === "timed_out" || row.status === "needs_admin";
  return (
    <p
      className={cn("flex items-start gap-1.5 text-small", bad ? "text-danger" : "text-muted")}
      data-testid="update-message"
    >
      {bad ? (
        <CircleAlert className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
      ) : null}
      <span className="min-w-0">{row.message}</span>
    </p>
  );
}

function ProgramRow(props: { row: UpdateRow; offline: boolean; focus: boolean }) {
  const { row, offline } = props;
  const output = useUpdates((s) => s.output[row.id]);
  const starting = useUpdates((s) => s.starting.includes(row.id));
  const running = row.status === "running";
  const [shown, setShown] = useState(running);
  useEffect(() => {
    if (running) setShown(true);
  }, [running]);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (props.focus) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [props.focus]);
  // A failed row offers its output even after a reload: the full log is one click away.
  const canShow =
    running ||
    (output?.length ?? 0) > 0 ||
    ["failed", "timed_out", "needs_admin", "cancelled"].includes(row.status);
  const outputId = `update-output-${row.id}`;
  return (
    <li
      ref={ref}
      data-settings-row
      data-testid="update-row"
      data-row-id={row.id}
      data-status={row.status}
      data-focus={props.focus ? "true" : undefined}
      className={cn("flex flex-col gap-2 px-4 py-3", props.focus ? "bg-(--hover-wash)" : undefined)}
    >
      <div className="flex flex-col gap-3 @min-[25rem]:flex-row @min-[25rem]:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <ProviderIcon className="mt-0.5" />
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-body font-medium">{row.label}</span>
            <span className="text-small text-muted tabular-nums" data-testid="update-versions">
              {versionText(row)}
              <span className="text-faint"> · </span>
              {t(`agentUpdates.methods.${row.method}`)}
            </span>
          </div>
        </div>
        <UpdateButton row={row} state={buttonState(row, starting)} offline={offline} />
      </div>
      <div className="flex flex-col gap-2 @min-[25rem]:pl-8">
        <RowMessage row={row} />
        {row.status === "needs_admin" && row.command ? <CopyCommand command={row.command} /> : null}
        {canShow ? (
          <>
            <Button
              variant="text"
              className="-ml-3 self-start text-muted"
              aria-expanded={shown}
              aria-controls={outputId}
              data-testid="update-output-toggle"
              onClick={() => setShown((v) => !v)}
            >
              {shown ? t("agentUpdates.hideOutput") : t("agentUpdates.showOutput")}
            </Button>
            {shown ? (
              <div id={outputId}>
                <OutputBox rowId={row.id} lines={output ?? []} />
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </li>
  );
}

function KivoBotRow(props: { row: UpdateRow; app: KivoBotUpdate | null }) {
  const { row, app } = props;
  const status = app?.status ?? null;
  const version = status?.version ?? row.currentVersion;
  const latest = status?.available ?? null;
  const versions =
    latest && version && latest !== version
      ? t("agentUpdates.versions.newer", { current: version, latest })
      : (version ?? t("agentUpdates.versions.unknown"));
  let action: React.ReactNode = null;
  if (app && status) {
    const off = !status.address || status.blocked !== null;
    if (status.state === "available") {
      action = (
        <Button
          variant="secondary"
          className={BUTTON_WIDTH}
          busy={app.busy}
          disabled={off}
          data-testid="kivobot-install"
          onClick={app.install}
        >
          {t("agentUpdates.kivobot.install")}
        </Button>
      );
    } else if (status.state === "ready") {
      action = (
        <Button
          variant="secondary"
          className={BUTTON_WIDTH}
          busy={app.busy}
          data-testid="kivobot-restart"
          onClick={app.restart}
        >
          {t("agentUpdates.kivobot.restart")}
        </Button>
      );
    }
  }
  return (
    <li
      data-settings-row
      data-testid="update-row"
      data-row-id={KIVOBOT_ROW}
      className="flex flex-col gap-2 px-4 py-3"
    >
      <div className="flex flex-col gap-3 @min-[25rem]:flex-row @min-[25rem]:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <Package
            className="mt-0.5 size-5 shrink-0 text-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <div className="flex min-w-0 flex-col">
            <span className="text-body font-medium">{t("agentUpdates.kivobot.name")}</span>
            <span className="text-small text-muted tabular-nums" data-testid="update-versions">
              {versions}
              <span className="text-faint"> · </span>
              {t("agentUpdates.kivobot.method")}
            </span>
          </div>
        </div>
        {action}
      </div>
      {/* In the Mac app, the line waits for the app's answer. */}
      {app && !status ? null : (
        <p
          className="text-small text-muted @min-[25rem]:pl-8"
          aria-live="polite"
          data-testid="update-message"
        >
          {app && status ? updateLine(status) : t("agentUpdates.kivobot.browser")}
        </p>
      )}
    </li>
  );
}

function SkeletonRows() {
  return (
    <ul className="flex flex-col divide-y divide-border" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <li key={i} className="flex items-center gap-3 px-4 py-3">
          <Skeleton className="size-5" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-3 w-48" />
          </div>
          <Skeleton className="h-8 w-28" />
        </li>
      ))}
    </ul>
  );
}

/** "2 bots are working. New runs wait until updates finish." with its three choices. */
function WorkingPrompt() {
  const working = useUpdates((s) => s.working);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // The user's own click opened this, so focus may move to its first choice.
    if (working) ref.current?.focus();
  }, [working]);
  if (!working) return null;
  const n = working.bots.length;
  return (
    <section
      aria-labelledby="updates-working-text"
      className="flex flex-col gap-3 rounded-card bg-surface-2 p-4"
      data-testid="updates-working"
    >
      <p id="updates-working-text" className="text-body" aria-live="polite">
        {n === 1 ? t("agentUpdates.working.one") : t("agentUpdates.working.many", { n })}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button ref={ref} variant="primary" onClick={keepWaiting} data-testid="updates-when-done">
          {t("agentUpdates.working.whenDone")}
        </Button>
        <Button
          variant="secondary"
          onClick={() => void startUpdates(working.ids, true)}
          data-testid="updates-stop-and-update"
        >
          {t("agentUpdates.working.stop")}
        </Button>
        <Button
          variant="text"
          onClick={() => void cancelUpdates()}
          data-testid="updates-working-cancel"
        >
          {t("agentUpdates.working.cancel")}
        </Button>
      </div>
    </section>
  );
}

/** The time of the last check, as people say it. */
export function checkedText(iso: string | null, now = new Date()): string {
  if (!iso) return t("agentUpdates.neverChecked");
  const at = new Date(iso);
  const sameDay = at.toDateString() === now.toDateString();
  const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const when = sameDay
    ? time
    : `${at.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
  return t("agentUpdates.checkedAt", { time: when });
}

/** Rows and their states. */
export function UpdateList() {
  const { connection } = useConnectionStatus();
  const offline = connection !== "open";
  const rows = useUpdates((s) => s.rows);
  const loadError = useUpdates((s) => s.loadError);
  const checkError = useUpdates((s) => s.checkError);
  const startError = useUpdates((s) => s.startError);
  const jobId = useUpdates((s) => s.jobId);
  const focusRow = useUpdates((s) => s.focusRow);
  const app = useKivoBotUpdate();

  if (offline) {
    return (
      <p className="text-small text-muted" role="status" data-testid="updates-offline">
        {t("agentUpdates.offline", { reason: t("agentUpdates.offlineReason") })}
      </p>
    );
  }
  if (rows === null) {
    return (
      <div className="flex flex-col gap-2">
        <span className="sr-only" role="status">
          {t("agentUpdates.loading")}
        </span>
        {loadError ? (
          <p role="alert" className="text-small text-danger">
            {loadError}
          </p>
        ) : (
          <SkeletonRows />
        )}
      </div>
    );
  }
  const kivobot = rows.find((r) => r.id === KIVOBOT_ROW);
  const programs = rows.filter((r) => r.id !== KIVOBOT_ROW);
  const settled = programs.every((r) => r.status === "up_to_date" || r.status === "done");
  return (
    <div className="flex flex-col gap-3" data-testid="update-list">
      <WorkingPrompt />
      {checkError ? (
        <p
          role="alert"
          className="flex items-start gap-1.5 text-small text-danger"
          data-testid="updates-check-error"
        >
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>
            {checkError.startsWith("Could not check")
              ? checkError
              : t("agentUpdates.checkFailed", { reason: checkError })}
          </span>
        </p>
      ) : null}
      {startError ? (
        <p role="alert" className="text-small text-danger" data-testid="updates-start-error">
          {startError}
        </p>
      ) : null}
      {programs.length > 0 && settled && !jobId ? (
        <p className="text-small text-muted" role="status" data-testid="updates-all-current">
          {t("agentUpdates.empty")}
        </p>
      ) : null}
      <ul className="@container flex flex-col divide-y divide-border rounded-card bg-(--card) shadow-(--card-edge)">
        {kivobot ? <KivoBotRow row={kivobot} app={app} /> : null}
        {programs.map((row) => (
          <ProgramRow key={row.id} row={row} offline={offline} focus={focusRow === row.id} />
        ))}
      </ul>
      {programs.length === 0 ? (
        <p className="text-small text-muted">{t("agentUpdates.noPrograms")}</p>
      ) : null}
    </div>
  );
}

/** "Last checked 10:42 AM", Check now, Cancel updates, and Update all. */
export function UpdatesFooter() {
  const { connection } = useConnectionStatus();
  const offline = connection !== "open";
  const rows = useUpdates((s) => s.rows);
  const checkedAt = useUpdates((s) => s.checkedAt);
  const checking = useUpdates((s) => s.checking);
  const jobId = useUpdates((s) => s.jobId);
  const ready = availableRows(rows).filter((r) => r.canUpdate);
  const busy = (rows ?? []).some((r) => r.status === "running" || r.status === "waiting");
  return (
    <div className="flex flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 items-center gap-1">
        <span className="text-small text-muted tabular-nums" data-testid="updates-checked">
          {checking ? t("agentUpdates.checking") : checkedText(checkedAt)}
        </span>
        <Button
          variant="text"
          disabled={offline || checking}
          disabledReason={offline ? t("agentUpdates.offlineReason") : undefined}
          onClick={() => void checkUpdates()}
          data-testid="updates-check-now"
        >
          {t("agentUpdates.checkNow")}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {jobId && busy ? (
          <Button
            variant="secondary"
            onClick={() => void cancelUpdates()}
            data-testid="updates-cancel"
          >
            {t("agentUpdates.cancelUpdates")}
          </Button>
        ) : null}
        <Button
          variant="primary"
          disabled={offline || ready.length === 0}
          disabledReason={
            offline
              ? t("agentUpdates.offlineReason")
              : ready.length === 0
                ? t("agentUpdates.updateAllReason")
                : undefined
          }
          onClick={() => void startUpdates(ready.map((r) => r.id))}
          data-testid="updates-update-all"
        >
          {ready.length > 0
            ? t("agentUpdates.updateAll", { n: ready.length })
            : t("agentUpdates.updateAllNone")}
        </Button>
      </div>
    </div>
  );
}
