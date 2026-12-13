import type {
  Connection,
  ConnectionUsage,
  LimitWindow,
  UsageSummary as UsageSummaryData,
} from "@kivobot/contracts";
import { cn, Skeleton, StatusDot } from "@kivobot/ui";
import { t } from "../../copy/en";
import { useConnectionStatus, useConnections, useSettings, useUsage } from "../../hooks";
import { providerName } from "../connections/status";
import { useMinuteTick } from "./time";
import {
  type LimitTone,
  limitsNow,
  limitView,
  resetShort,
  resetText,
  stateTone,
  type TimeFormat,
  totalsText,
  windowName,
  windowTone,
} from "./usageFormat";

const BAR_FILL: Record<LimitTone, string> = {
  neutral: "bg-accent",
  warning: "bg-warning",
  danger: "bg-danger",
};

const DOT_TONE = { neutral: "success", warning: "warning", danger: "danger" } as const;

/** One window as a thin bar: "5-hour ▓▓▓▓░░ 62% · 3:00 PM". */
function WindowBar(props: { window: LimitWindow; now: number; time: TimeFormat }) {
  const w = props.window;
  const used = Math.round(w.usedPercent);
  const name = windowName(w.windowMinutes);
  const reset = resetShort(w.resetsAt, props.now, props.time);
  const label = [
    t("yourMenu.usage.windowLabel", {
      window: name,
      used: t("yourMenu.usage.used", { n: used }),
    }),
    resetText(w.resetsAt, props.now, props.time),
  ]
    .filter(Boolean)
    .join(". ");
  return (
    <div
      role="img"
      aria-label={label}
      data-testid="usage-window"
      className="grid grid-cols-[--spacing(14)_1fr_auto] items-center gap-x-2.5"
    >
      <span className="truncate text-caption text-muted">{name}</span>
      <span className="relative h-1.5 overflow-hidden rounded-full bg-surface-3">
        <span
          className={cn("absolute inset-y-0 left-0 rounded-full", BAR_FILL[windowTone(used)])}
          style={{ width: `${Math.max(used, used > 0 ? 3 : 0)}%` }}
        />
      </span>
      <span className="flex min-w-26 items-baseline justify-end gap-1.5 text-caption tabular-nums">
        <span className="font-medium text-fg">{used}%</span>
        {reset ? <span className="truncate text-faint">{reset}</span> : null}
      </span>
    </div>
  );
}

/** One provider: its name, today's runs, and what is known about its limits. */
function ProviderUsage(props: {
  usage: ConnectionUsage;
  connection?: Connection;
  now: number;
  time: TimeFormat;
}) {
  const { connection, now, time } = props;
  // The summary may be minutes old: a window that has reset since shows empty.
  const usage = props.usage.limits
    ? { ...props.usage, limits: limitsNow(props.usage.limits, now) }
    : props.usage;
  const view = limitView(usage, connection);
  const name = connection ? providerName(connection) : usage.connectionId;
  return (
    <div
      className="flex flex-col gap-1.5 py-2"
      data-testid="usage-provider"
      data-connection-id={usage.connectionId}
    >
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="min-w-0 truncate text-small font-medium text-fg">{name}</span>
        <span className="ml-auto shrink-0 text-caption text-faint tabular-nums">
          {usage.today.runs > 0 ? totalsText(usage.today) : null}
        </span>
      </div>
      {view.kind === "windows" && usage.limits ? (
        usage.limits.windows.map((w) => (
          // The daemon merges windows by their length, so each length appears once.
          <WindowBar key={w.windowMinutes ?? "unknown"} window={w} now={now} time={time} />
        ))
      ) : view.kind === "state" && usage.limits ? (
        <StatusDot
          tone={DOT_TONE[stateTone(view.state)]}
          label={[
            t(`yourMenu.usage.state.${view.state}`),
            resetText(usage.limits.resetsAt, now, time),
          ]
            .filter(Boolean)
            .join(" · ")}
          className="text-caption text-muted"
        />
      ) : view.kind === "none" ? (
        <span className="text-caption text-faint">{view.text}</span>
      ) : null}
    </div>
  );
}

/**
 * The usage summary near the top of Your menu (T32): per connected provider, what its engine
 * last said about its limits, and today's runs and tokens. The full table is in Settings later.
 */
export function UsageSummary() {
  const { usage, error } = useUsage();
  const { byId } = useConnections();
  const { connection } = useConnectionStatus();
  const { settings } = useSettings();
  const now = useMinuteTick();
  return (
    <UsageSummaryView
      usage={usage}
      // Offline with nothing loaded, the summary cannot come: say so instead of loading.
      error={error || (connection !== "open" && usage === null)}
      connections={byId}
      now={now}
      timeZone={settings?.timeZone}
    />
  );
}

/** The summary drawn from plain values, so it can be shown and tested without the store. */
export function UsageSummaryView(props: {
  usage: UsageSummaryData | null;
  error: boolean;
  connections: Record<string, Connection>;
  now: number;
  /** The user's time zone from Settings, for reset times. */
  timeZone?: string;
}) {
  const { usage, error, now } = props;
  const time: TimeFormat = props.timeZone ? { timeZone: props.timeZone } : {};
  const byId = props.connections;
  return (
    <div className="px-3 pt-2.5 pb-1">
      <div className="flex items-baseline gap-2 pb-0.5">
        <span className="text-caption font-medium text-muted">{t("yourMenu.usage.title")}</span>
        {usage ? (
          <span className="ml-auto text-caption text-faint tabular-nums" data-testid="usage-today">
            {t("yourMenu.usage.today")} · {totalsText(usage.today)}
          </span>
        ) : null}
      </div>
      {usage === null ? (
        error ? (
          <p className="py-2 text-caption text-faint">{t("yourMenu.usage.unavailable")}</p>
        ) : (
          <div className="flex flex-col gap-2 py-2" aria-busy="true">
            <span className="sr-only">{t("yourMenu.usage.loading")}</span>
            <Skeleton className="h-3 w-1/3" />
            <Skeleton className="h-1.5 w-full" />
          </div>
        )
      ) : usage.connections.length === 0 ? (
        <p className="py-2 text-caption text-faint">{t("yourMenu.usage.noProviders")}</p>
      ) : (
        <div className="flex flex-col divide-y divide-border">
          {usage.connections.map((c) => (
            <ProviderUsage
              key={c.connectionId}
              usage={c}
              connection={byId[c.connectionId]}
              now={now}
              time={time}
            />
          ))}
        </div>
      )}
    </div>
  );
}
