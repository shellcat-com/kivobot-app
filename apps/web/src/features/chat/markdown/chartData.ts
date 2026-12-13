import { t } from "../../../copy/en";

// The `chart` fenced block (M2, T52): its JSON shape, the check that gives a plain reason when
// the shape is wrong, and the numbers the drawing needs (the value scale and which labels fit).
// Pure functions, so the tests need no DOM.

export const CHART_LIMITS = {
  title: 80,
  labels: 60,
  series: 4,
  seriesName: 40,
  unit: 20,
} as const;

export interface ChartSeries {
  name: string;
  values: number[];
}

export interface ChartSpec {
  type: "bar" | "line";
  title: string | null;
  x: string[];
  series: ChartSeries[];
  unit: string | null;
}

export type ChartParse = { ok: true; chart: ChartSpec } | { ok: false; reason: string };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const fail = (reason: string): ChartParse => ({ ok: false, reason });

/** Reads a chart block. A wrong shape gives one reason, in words a person can act on. */
export function parseChart(code: string): ChartParse {
  let raw: unknown;
  try {
    raw = JSON.parse(code);
  } catch {
    return fail(t("botTools.chart.reason.json"));
  }
  if (!isObject(raw)) return fail(t("botTools.chart.reason.object"));
  const { type, title, x, series, unit } = raw;
  if (type !== "bar" && type !== "line") return fail(t("botTools.chart.reason.type"));
  if (title !== undefined && title !== null) {
    if (typeof title !== "string") return fail(t("botTools.chart.reason.title"));
    if (title.length > CHART_LIMITS.title) {
      return fail(t("botTools.chart.reason.titleLong", { n: CHART_LIMITS.title }));
    }
  }
  if (unit !== undefined && unit !== null) {
    if (typeof unit !== "string" || unit.length > CHART_LIMITS.unit) {
      return fail(t("botTools.chart.reason.unit", { n: CHART_LIMITS.unit }));
    }
  }
  if (
    !Array.isArray(x) ||
    x.length < 1 ||
    x.length > CHART_LIMITS.labels ||
    !x.every((l) => typeof l === "string" || typeof l === "number")
  ) {
    return fail(t("botTools.chart.reason.labels", { n: CHART_LIMITS.labels }));
  }
  if (!Array.isArray(series) || series.length < 1 || series.length > CHART_LIMITS.series) {
    return fail(t("botTools.chart.reason.series", { n: CHART_LIMITS.series }));
  }
  const out: ChartSeries[] = [];
  for (const [i, s] of series.entries()) {
    const name = isObject(s) && typeof s.name === "string" ? s.name.trim() : "";
    if (!isObject(s) || name === "" || name.length > CHART_LIMITS.seriesName) {
      return fail(t("botTools.chart.reason.seriesName", { n: i + 1 }));
    }
    const values = s.values;
    if (
      !Array.isArray(values) ||
      values.length !== x.length ||
      !values.every((v) => typeof v === "number" && Number.isFinite(v))
    ) {
      return fail(t("botTools.chart.reason.values", { name, n: x.length }));
    }
    out.push({ name, values: values as number[] });
  }
  return {
    ok: true,
    chart: {
      type,
      title: typeof title === "string" && title.trim() !== "" ? title.trim() : null,
      x: x.map(String),
      series: out,
      unit: typeof unit === "string" && unit.trim() !== "" ? unit.trim() : null,
    },
  };
}

export interface Scale {
  min: number;
  max: number;
  ticks: number[];
}

/** A step of 1, 2, 2.5, or 5 times a power of ten, at least `raw`. */
function niceStep(raw: number): number {
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (m * power >= raw - 1e-12) return m * power;
  }
  return 10 * power;
}

/**
 * The value axis: it always holds zero, so bars start from it, and it ends on round ticks,
 * about `count` of them. All values equal (or a single value) still gives a usable axis.
 */
export function scaleFor(values: readonly number[], count = 5): Scale {
  let lo = Math.min(0, ...values);
  let hi = Math.max(0, ...values);
  if (lo === hi) hi = lo + 1;
  const step = niceStep((hi - lo) / Math.max(1, count - 1));
  lo = Math.floor(lo / step + 1e-9) * step;
  hi = Math.ceil(hi / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v / step) * step);
  return { min: lo, max: hi, ticks };
}

/** About how wide a Caption character is, in px. Kept on the wide side so labels never touch. */
export const CAPTION_CHAR_PX = 7.5;
/** The space kept clear between two x labels. */
export const LABEL_GAP_PX = 8;
/** A longer x label is cut with an ellipsis on the axis. The table shows it whole. */
export const LABEL_MAX_CHARS = 14;

export function shortLabel(label: string): string {
  return label.length > LABEL_MAX_CHARS ? `${label.slice(0, LABEL_MAX_CHARS - 1)}…` : label;
}

/**
 * Which x labels the axis shows: every `step`-th one, counted from the first, so that no two
 * shown labels overlap at this plot width. A label is centred on its slot, so the test is the
 * widest shown label against the distance between two shown slots.
 */
export function labelStep(labels: readonly string[], plotWidth: number): number {
  const n = labels.length;
  if (n <= 1 || plotWidth <= 0) return 1;
  const widest = Math.max(...labels.map((l) => shortLabel(l).length)) * CAPTION_CHAR_PX;
  const slot = plotWidth / n;
  return Math.max(1, Math.ceil((widest + LABEL_GAP_PX) / slot));
}

const PLAIN = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const COMPACT = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** A value as the table and the screen reader get it: 1,234.5. */
export function formatValue(value: number): string {
  return PLAIN.format(value);
}

/** A tick on the value axis: 1.2K past ten thousand, so the axis stays narrow. */
export function formatTick(value: number): string {
  return Math.abs(value) >= 10_000 ? COMPACT.format(value) : PLAIN.format(value);
}
