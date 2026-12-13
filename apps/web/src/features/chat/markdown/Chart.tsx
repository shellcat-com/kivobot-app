import { Button, cn } from "@kivobot/ui";
import { type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { t } from "../../../copy/en";
import { CodeBlock } from "./CodeBlock";
import {
  CAPTION_CHAR_PX,
  type ChartSpec,
  formatTick,
  formatValue,
  LABEL_GAP_PX,
  labelStep,
  parseChart,
  scaleFor,
  shortLabel,
} from "./chartData";
import { TABLE, TABLE_BOX, TD_LABEL, THEAD, TR, tdClass, thClass } from "./tableStyle";

// A `chart` block (M2, T52): our own SVG, no chart library. Colours come from --chart-1 to
// --chart-4, the legend names each series in words and gives it its own marker, and a table
// with the same numbers is always there for a screen reader and one click away for anyone.

/** Used before the box is measured, and when it cannot be (tests, print). */
const DEFAULT_WIDTH = 560;
const MIN_WIDTH = 200;
const PLOT_HEIGHT = 180;
const TOP = 8;
/** Room under the plot for the x labels. */
const BOTTOM = 24;
const MARKERS = ["circle", "square", "triangle", "diamond"] as const;
type Marker = (typeof MARKERS)[number];

const color = (i: number) => `var(--chart-${(i % 4) + 1})`;

function MarkerShape(props: { kind: Marker; x: number; y: number; r: number; fill: string }) {
  const { kind, x, y, r, fill } = props;
  switch (kind) {
    case "circle":
      return <circle cx={x} cy={y} r={r} fill={fill} />;
    case "square":
      return <rect x={x - r} y={y - r} width={r * 2} height={r * 2} fill={fill} />;
    case "triangle":
      return (
        <path
          d={`M${x} ${y - r * 1.2}L${x + r * 1.15} ${y + r}L${x - r * 1.15} ${y + r}Z`}
          fill={fill}
        />
      );
    case "diamond":
      return (
        <path
          d={`M${x} ${y - r * 1.3}L${x + r * 1.3} ${y}L${x} ${y + r * 1.3}L${x - r * 1.3} ${y}Z`}
          fill={fill}
        />
      );
  }
}

/** The box's width in px, kept up to date as it changes. */
function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const w = Math.floor(el.clientWidth);
      if (w > 0) setWidth(Math.max(MIN_WIDTH, w));
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

function Plot(props: { chart: ChartSpec; width: number }) {
  const { chart, width } = props;
  const scale = useMemo(() => scaleFor(chart.series.flatMap((s) => s.values)), [chart]);
  const tickLabels = scale.ticks.map(formatTick);
  const tickWidth = Math.max(...tickLabels.map((l) => l.length)) * CAPTION_CHAR_PX;
  const shownLabels = chart.x.map(shortLabel);
  const half = (Math.max(...shownLabels.map((l) => l.length)) * CAPTION_CHAR_PX) / 2;
  const left = Math.ceil(Math.max(tickWidth + LABEL_GAP_PX, half));
  const right = Math.ceil(Math.max(LABEL_GAP_PX, half));
  const plotWidth = Math.max(1, width - left - right);
  const n = chart.x.length;
  const slot = plotWidth / n;
  const step = labelStep(chart.x, plotWidth);
  const height = TOP + PLOT_HEIGHT + BOTTOM;
  const y = (v: number) => TOP + (PLOT_HEIGHT * (scale.max - v)) / (scale.max - scale.min);
  const zero = y(0);
  const cx = (i: number) => left + slot * (i + 0.5);

  let marks: ReactNode;
  if (chart.type === "bar") {
    const group = slot * 0.72;
    const bar = group / chart.series.length;
    marks = chart.series.map((s, si) => (
      <g key={s.name} fill={color(si)}>
        {s.values.map((v, i) => {
          const top = Math.min(y(v), zero);
          return (
            <rect
              // biome-ignore lint/suspicious/noArrayIndexKey: a value's place is its identity.
              key={i}
              x={left + slot * i + (slot - group) / 2 + bar * si}
              y={top}
              width={Math.max(1, bar - (chart.series.length > 1 ? 1 : 0))}
              height={Math.max(v === 0 ? 0 : 1, Math.abs(y(v) - zero))}
            >
              <title>{`${s.name}, ${chart.x[i]}: ${formatValue(v)}`}</title>
            </rect>
          );
        })}
      </g>
    ));
  } else {
    // Markers only while there is room for them, and always for a single value.
    const markers = n === 1 || slot >= 10;
    marks = chart.series.map((s, si) => (
      <g key={s.name}>
        {n > 1 ? (
          <polyline
            points={s.values.map((v, i) => `${cx(i)},${y(v)}`).join(" ")}
            fill="none"
            stroke={color(si)}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ) : null}
        {markers
          ? s.values.map((v, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a value's place is its identity.
              <g key={i}>
                <MarkerShape
                  kind={MARKERS[si % 4] as Marker}
                  x={cx(i)}
                  y={y(v)}
                  r={3.5}
                  fill={color(si)}
                />
                <title>{`${s.name}, ${chart.x[i]}: ${formatValue(v)}`}</title>
              </g>
            ))
          : null}
      </g>
    ));
  }

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      data-testid="chart-svg"
      className="block max-w-full overflow-visible"
    >
      <g className="text-caption font-medium tabular-nums fill-muted">
        {scale.ticks.map((tick, i) => (
          <g key={tick}>
            <line
              x1={left}
              x2={width - right}
              y1={y(tick)}
              y2={y(tick)}
              className={tick === 0 ? "stroke-border-control" : "stroke-border"}
              strokeWidth={1}
            />
            <text x={left - LABEL_GAP_PX} y={y(tick)} dy="0.32em" textAnchor="end">
              {tickLabels[i]}
            </text>
          </g>
        ))}
      </g>
      {marks}
      <g className="text-caption font-medium tabular-nums fill-muted" data-testid="chart-x-labels">
        {shownLabels.map((label, i) =>
          i % step === 0 ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: labels can repeat; their place is their identity.
            <text key={i} x={cx(i)} y={TOP + PLOT_HEIGHT + 16} textAnchor="middle">
              {label}
            </text>
          ) : null,
        )}
      </g>
    </svg>
  );
}

function Legend(props: { chart: ChartSpec }) {
  const { chart } = props;
  return (
    <ul
      aria-hidden="true"
      className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted"
      data-testid="chart-legend"
    >
      {chart.series.map((s, si) => (
        <li key={s.name} className="flex items-center gap-1.5">
          <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden="true" className="shrink-0">
            {chart.type === "line" ? (
              <MarkerShape kind={MARKERS[si % 4] as Marker} x={6} y={6} r={3.5} fill={color(si)} />
            ) : (
              <rect x={1} y={1} width={10} height={10} rx={2} fill={color(si)} />
            )}
          </svg>
          {s.name}
        </li>
      ))}
    </ul>
  );
}

/** The same numbers as a table: one row per label, one column per series. */
function ChartTable(props: { chart: ChartSpec; hidden?: boolean; caption: string }) {
  const { chart } = props;
  const table = (
    <table
      className={props.hidden ? undefined : TABLE}
      data-testid={props.hidden ? "chart-sr-table" : "chart-table"}
    >
      <caption className="sr-only">{props.caption}</caption>
      <thead className={props.hidden ? undefined : THEAD}>
        <tr className={props.hidden ? undefined : TR}>
          <th scope="col" className={props.hidden ? undefined : thClass(false)}>
            {t("botTools.chart.labelColumn")}
          </th>
          {chart.series.map((s) => (
            <th key={s.name} scope="col" className={props.hidden ? undefined : thClass(true)}>
              {chart.unit ? `${s.name} (${chart.unit})` : s.name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {chart.x.map((label, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: labels can repeat; their place is their identity.
          <tr key={i} className={props.hidden ? undefined : TR}>
            <th scope="row" className={props.hidden ? undefined : TD_LABEL}>
              {label}
            </th>
            {chart.series.map((s) => (
              <td key={s.name} className={props.hidden ? undefined : tdClass(true)}>
                {formatValue(s.values[i] ?? 0)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
  if (props.hidden) return <div className="sr-only">{table}</div>;
  return (
    <section
      aria-label={props.caption}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
      tabIndex={0}
      className={TABLE_BOX}
    >
      {table}
    </section>
  );
}

function DrawnChart(props: { chart: ChartSpec }) {
  const { chart } = props;
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const [asTable, setAsTable] = useState(false);
  const titleId = useId();
  const kind = chart.type === "bar" ? t("botTools.chart.bar") : t("botTools.chart.line");
  const caption = chart.title ? `${kind}: ${chart.title}` : kind;
  return (
    <figure
      className="my-0 flex min-w-0 flex-col gap-2 rounded-card bg-surface-1 p-3"
      data-testid="chart"
      data-chart-type={chart.type}
      aria-labelledby={titleId}
    >
      <figcaption className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span
          id={titleId}
          className={cn("text-body", chart.title ? "font-semibold text-fg" : "sr-only")}
        >
          {chart.title ?? kind}
          {chart.title ? <span className="sr-only"> ({kind})</span> : null}
        </span>
        <Button
          variant="text"
          onClick={() => setAsTable((v) => !v)}
          data-testid="chart-toggle"
          className="ml-auto"
        >
          {asTable ? t("botTools.chart.showChart") : t("botTools.chart.showTable")}
        </Button>
      </figcaption>
      {asTable ? (
        <ChartTable chart={chart} caption={caption} />
      ) : (
        <>
          {chart.unit ? (
            <p className="text-caption text-muted" aria-hidden="true">
              {t("botTools.chart.unit", { unit: chart.unit })}
            </p>
          ) : null}
          <div ref={box} className="min-w-0">
            <Plot chart={chart} width={width} />
          </div>
          <Legend chart={chart} />
          <ChartTable chart={chart} caption={caption} hidden />
        </>
      )}
    </figure>
  );
}

/**
 * A `chart` fenced block. A valid one is drawn. An invalid one shows its code and the reason,
 * except while the reply still streams: the JSON is not finished yet, so only the code shows.
 */
export function ChartBlock(props: { code: string; streaming?: boolean }) {
  const parsed = useMemo(() => parseChart(props.code), [props.code]);
  if (parsed.ok) return <DrawnChart chart={parsed.chart} />;
  return (
    <div className="flex flex-col gap-1" data-testid="chart-invalid">
      <CodeBlock code={props.code} language="chart" />
      {props.streaming ? null : (
        <p className="text-small text-muted" data-testid="chart-error">
          {t("botTools.chart.invalid", { reason: parsed.reason })}
        </p>
      )}
    </div>
  );
}
