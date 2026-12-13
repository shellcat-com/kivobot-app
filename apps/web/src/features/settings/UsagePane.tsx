import type { UsageDay, UsageHistory, UsageTotals } from "@kivobot/contracts";
import { Button, cn, Skeleton } from "@kivobot/ui";
import { useCallback, useEffect, useId, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import {
  refreshUsage,
  useBots,
  useConnectionStatus,
  useConnections,
  useSettings,
  useUsage,
} from "../../hooks";
import { providerName } from "../connections/status";
import { useMinuteTick } from "../shell/time";
import { UsageSummaryView } from "../shell/UsageSummary";
import { compactNumber, totalsText } from "../shell/usageFormat";
import { SpendingLimits } from "../spending/SpendingLimits";
import { settingsCardClass } from "./SettingsRow";

/** Row titles, for the search box. */
export const USAGE_ROWS = [
  t("usagePane.limits"),
  t("usagePane.chart"),
  t("usagePane.perBot"),
  t("usagePane.perProvider"),
];

export type Metric = "runs" | "tokens";

export function metricOf(totals: UsageTotals, metric: Metric): number {
  return metric === "runs" ? totals.runs : totals.inputTokens + totals.outputTokens;
}

/** Each day's bar as a share of the busiest day, 0 to 1. */
export function barShares(days: UsageDay[], metric: Metric): number[] {
  const values = days.map((d) => metricOf(d.totals, metric));
  const top = Math.max(0, ...values);
  return values.map((v) => (top === 0 ? 0 : v / top));
}

/** "Nov 23", in the user's time zone's calendar (the day key is already in it). */
export function dayLabel(day: string, locale?: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/**
 * "$0.12", "at least $0.12" when some runs reported no cost, or a dash when none did. Plan
 * and free programs often report no cost at all.
 */
export function costText(totals: UsageTotals, locale?: string): string {
  if (totals.costUsd === null) return t("usagePane.costUnknown");
  const money = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: totals.costUsd < 1 ? 3 : 2,
  }).format(totals.costUsd);
  return partialCost(totals) ? t("usagePane.atLeast", { cost: money }) : money;
}

/** Some runs reported a cost and some didn't: the sum is a floor. */
export function partialCost(totals: UsageTotals): boolean {
  return totals.costUsd !== null && totals.costRuns < totals.runs;
}

/** Totals added up, for a table's footer: the rows it shows, no more. */
export function sumTotals(rows: UsageTotals[]): UsageTotals {
  const out: UsageTotals = { runs: 0, inputTokens: 0, outputTokens: 0, costUsd: null, costRuns: 0 };
  for (const r of rows) {
    out.runs += r.runs;
    out.inputTokens += r.inputTokens;
    out.outputTokens += r.outputTokens;
    out.costRuns += r.costRuns;
    if (r.costUsd !== null) out.costUsd = (out.costUsd ?? 0) + r.costUsd;
  }
  return out;
}

function CostNote(props: { totals: UsageTotals[] }) {
  if (!props.totals.some(partialCost)) return null;
  return <p className="px-1 text-caption text-muted">{t("usagePane.atLeastNote")}</p>;
}

function useHistory() {
  const [history, setHistory] = useState<UsageHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { connection } = useConnectionStatus();
  // usage.updated comes when a run ends or a provider reports limits: the history moved too.
  const { usage } = useUsage();
  const load = useCallback(() => {
    setError(null);
    call("usage.history", {}).then(setHistory, (e: unknown) =>
      setError(e instanceof Error ? e.message : String(e)),
    );
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload when the summary changes.
  useEffect(() => {
    if (connection === "open") load();
  }, [connection, load, usage]);
  return { history, error, retry: load };
}

/** The bars of the last 30 days. One series, so no legend: the title names it. */
function DayChart(props: { history: UsageHistory; metric: Metric }) {
  const { history, metric } = props;
  const [asTable, setAsTable] = useState(false);
  const tableId = useId();
  const shares = barShares(history.days, metric);
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover === null ? null : history.days[hover];
  const what = metric === "runs" ? t("usagePane.runs") : t("usagePane.tokens");
  const peak = Math.max(0, ...history.days.map((d) => metricOf(d.totals, metric)));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-5 items-baseline justify-between gap-2 text-caption">
        <span className="text-muted tabular-nums" data-testid="usage-chart-readout">
          {shown
            ? `${dayLabel(shown.day)} · ${totalsText(shown.totals)}`
            : t("usagePane.peak", {
                value: metric === "runs" ? String(peak) : compactNumber(peak),
              })}
        </span>
      </div>
      <div
        role="img"
        aria-label={t("usagePane.chartLabel", { what })}
        className="relative flex h-32 items-end gap-0.5 border-border border-b"
        data-testid="usage-chart"
        onMouseLeave={() => setHover(null)}
      >
        {shares.map((share, i) => {
          const day = history.days[i];
          if (!day) return null;
          const value = metricOf(day.totals, metric);
          return (
            <div
              key={day.day}
              aria-hidden="true"
              // The hit area is the whole column, wider and taller than the bar.
              className="flex h-full min-w-0 flex-1 items-end"
              onMouseEnter={() => setHover(i)}
            >
              <div
                className={cn(
                  "w-full rounded-t-[4px] transition-opacity duration-(--duration-press) motion-reduce:transition-none",
                  value > 0 ? "bg-accent" : "bg-transparent",
                  hover !== null && hover !== i && "opacity-55",
                )}
                // A day with runs always shows at least a sliver.
                style={{ height: value > 0 ? `max(2px, ${share * 100}%)` : 0 }}
                data-day={day.day}
                data-value={value}
              />
            </div>
          );
        })}
      </div>
      <div className="flex justify-between text-caption text-faint tabular-nums" aria-hidden="true">
        <span>{dayLabel(history.from)}</span>
        <span>{dayLabel(history.to)}</span>
      </div>
      {/* The same numbers as a table: always there for a screen reader, shown on request. */}
      <Button
        variant="text"
        className="self-start"
        aria-expanded={asTable}
        aria-controls={tableId}
        data-testid="usage-show-table"
        onClick={() => setAsTable((on) => !on)}
      >
        {asTable ? t("usagePane.hideTable") : t("usagePane.showTable")}
      </Button>
      <table
        id={tableId}
        className={asTable ? "w-full text-small tabular-nums" : "sr-only"}
        data-testid="usage-day-table"
      >
        <caption className="sr-only">{t("usagePane.tableCaption")}</caption>
        <thead className="text-caption text-faint">
          <tr>
            <th scope="col" className="py-1.5 pr-3 text-left font-medium">
              {t("usagePane.day")}
            </th>
            <th scope="col" className="px-3 py-1.5 text-right font-medium">
              {t("usagePane.runs")}
            </th>
            <th scope="col" className="px-3 py-1.5 text-right font-medium">
              {t("usagePane.tokensIn")}
            </th>
            <th scope="col" className="px-3 py-1.5 text-right font-medium">
              {t("usagePane.tokensOut")}
            </th>
            <th scope="col" className="py-1.5 pl-3 text-right font-medium">
              {t("usagePane.cost")}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {[...history.days].reverse().map((d) => (
            <tr key={d.day}>
              <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                {dayLabel(d.day)}
              </th>
              <td className="px-3 py-1.5 text-right">{d.totals.runs}</td>
              <td className="px-3 py-1.5 text-right">{compactNumber(d.totals.inputTokens)}</td>
              <td className="px-3 py-1.5 text-right">{compactNumber(d.totals.outputTokens)}</td>
              <td className="py-1.5 pl-3 text-right">{costText(d.totals)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MetricToggle(props: { metric: Metric; onChange: (m: Metric) => void }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a pair of toggle buttons, not a form fieldset.
    <div
      role="group"
      aria-label={t("usagePane.show")}
      className="flex rounded-control bg-(--field) p-0.5"
    >
      {(["runs", "tokens"] as const).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={props.metric === m}
          data-testid={`usage-metric-${m}`}
          onClick={() => props.onChange(m)}
          className={cn(
            "h-7 rounded-[5px] px-2.5 text-small",
            props.metric === m
              ? "bg-(--card) font-medium text-fg shadow-(--card-edge)"
              : "text-muted hover:text-fg",
          )}
        >
          {m === "runs" ? t("usagePane.showRuns") : t("usagePane.showTokens")}
        </button>
      ))}
    </div>
  );
}

/** A table of totals with a name per row. Scrolls sideways inside its card on a phone. */
function TotalsTable(props: {
  /** The table's name. Its card scrolls sideways on a phone, so the keyboard can reach it. */
  label: string;
  nameHeader: string;
  rows: Array<{ id: string; name: string; totals: UsageTotals }>;
  testId: string;
}) {
  const num = "px-3 py-2 text-right tabular-nums";
  // The footer adds up the rows shown, so it always matches them.
  const total = sumTotals(props.rows.map((r) => r.totals));
  return (
    <section
      className={cn(
        "overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
        settingsCardClass,
      )}
      aria-label={props.label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
      tabIndex={0}
    >
      <table className="w-full min-w-120 text-small" data-testid={props.testId}>
        <thead className="text-caption text-faint">
          <tr>
            <th scope="col" className="px-4 py-2 text-left font-medium">
              {props.nameHeader}
            </th>
            <th scope="col" className={cn(num, "font-medium")}>
              {t("usagePane.runs")}
            </th>
            <th scope="col" className={cn(num, "font-medium")}>
              {t("usagePane.tokensIn")}
            </th>
            <th scope="col" className={cn(num, "font-medium")}>
              {t("usagePane.tokensOut")}
            </th>
            <th scope="col" className={cn(num, "pr-4 font-medium")}>
              {t("usagePane.cost")}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border border-border border-t">
          {props.rows.map((row) => (
            <tr key={row.id}>
              <th scope="row" className="max-w-48 truncate px-4 py-2 text-left font-normal text-fg">
                {row.name}
              </th>
              <td className={num}>{row.totals.runs}</td>
              <td className={num}>{compactNumber(row.totals.inputTokens)}</td>
              <td className={num}>{compactNumber(row.totals.outputTokens)}</td>
              <td className={cn(num, "pr-4")}>{costText(row.totals)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-border border-t font-medium">
          <tr>
            <th scope="row" className="px-4 py-2 text-left font-medium">
              {t("usagePane.total")}
            </th>
            <td className={num}>{total.runs}</td>
            <td className={num}>{compactNumber(total.inputTokens)}</td>
            <td className={num}>{compactNumber(total.outputTokens)}</td>
            <td className={cn(num, "pr-4")}>{costText(total)}</td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

function Section(props: {
  title: string;
  help?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-end justify-between gap-2 px-1">
        <div className="flex min-w-0 flex-col">
          <h3 className="text-section font-semibold">{props.title}</h3>
          {props.help ? <p className="text-small text-muted">{props.help}</p> : null}
        </div>
        {props.actions}
      </div>
      {props.children}
    </section>
  );
}

/**
 * Usage: each program's limits as Your menu shows them, then the last 30 days as one bar
 * chart, then totals per bot and per program.
 */
export function UsagePane() {
  const { usage, error: usageError } = useUsage();
  const { byId } = useConnections();
  const { bots } = useBots();
  const { connection } = useConnectionStatus();
  const { settings } = useSettings();
  const now = useMinuteTick();
  const { history, error, retry } = useHistory();
  const [metric, setMetric] = useState<Metric>("runs");

  useEffect(() => {
    if (connection === "open") void refreshUsage();
  }, [connection]);

  const botName = (id: string) => bots.find((b) => b.id === id)?.name ?? t("usagePane.deletedBot");
  const programName = (id: string) => {
    const c = byId[id];
    return c ? providerName(c) : t("usagePane.removedProvider");
  };

  return (
    <div className="flex flex-col gap-6">
      <Section title={t("usagePane.limits")} help={t("usagePane.limitsHelp")}>
        <div className={settingsCardClass} data-testid="usage-limits">
          <UsageSummaryView
            usage={usage}
            error={usageError || (connection !== "open" && usage === null)}
            connections={byId}
            now={now}
            timeZone={settings?.timeZone}
          />
        </div>
      </Section>

      <SpendingLimits />

      {error ? (
        <div role="alert" className="flex items-center gap-2 px-1 text-small text-danger">
          <span className="min-w-0 flex-1">{t("usagePane.failed", { reason: error })}</span>
          <Button variant="text" onClick={retry}>
            {t("usagePane.retry")}
          </Button>
        </div>
      ) : history === null ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <span className="sr-only">{t("usagePane.loading")}</span>
          <Skeleton className="h-4 w-1/4" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : (
        <>
          <Section
            title={t("usagePane.chart")}
            help={t("usagePane.chartHelp")}
            actions={<MetricToggle metric={metric} onChange={setMetric} />}
          >
            <div className={cn("px-4 pt-3 pb-3", settingsCardClass)}>
              <DayChart history={history} metric={metric} />
            </div>
          </Section>
          {history.total.runs === 0 ? (
            <p className="px-1 text-small text-muted" data-testid="usage-none">
              {t("usagePane.none")}
            </p>
          ) : (
            <>
              <Section title={t("usagePane.perBot")} help={t("usagePane.perBotHelp")}>
                <TotalsTable
                  label={t("usagePane.perBot")}
                  testId="usage-by-bot"
                  nameHeader={t("usagePane.bot")}
                  rows={history.bots.map((b) => ({
                    id: b.botId,
                    name: botName(b.botId),
                    totals: b.totals,
                  }))}
                />
                <CostNote totals={history.bots.map((b) => b.totals)} />
              </Section>
              <Section title={t("usagePane.perProvider")} help={t("usagePane.perProviderHelp")}>
                <TotalsTable
                  label={t("usagePane.perProvider")}
                  testId="usage-by-provider"
                  nameHeader={t("usagePane.provider")}
                  rows={history.connections.map((c) => ({
                    id: c.connectionId,
                    name: programName(c.connectionId),
                    totals: c.totals,
                  }))}
                />
                <CostNote totals={history.connections.map((c) => c.totals)} />
              </Section>
            </>
          )}
        </>
      )}
    </div>
  );
}
