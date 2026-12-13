import { cn } from "@kivobot/ui";

// T49's reply table look, shared by Markdown tables, `csv` blocks, and a chart's table (T52).

/** The box a table scrolls sideways in. It takes focus, so the keyboard can scroll it too. */
export const TABLE_BOX =
  "max-w-full overflow-x-auto rounded-card border border-border focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";

export const TABLE =
  "w-full border-collapse text-small [overflow-wrap:normal] [&_tbody_tr:last-child]:border-b-0";

export const THEAD = "bg-surface-3";

export const TR = "border-border border-b";

export function thClass(numeric: boolean): string {
  return cn(
    "px-(--reply-cell-x) py-(--reply-cell-y) font-semibold whitespace-nowrap",
    numeric ? "text-right tabular-nums" : "text-left",
  );
}

export function tdClass(numeric: boolean): string {
  return cn(
    "px-(--reply-cell-x) py-(--reply-cell-y) align-top",
    numeric && "text-right tabular-nums",
  );
}

/** A row's own label, as the first cell of a chart's table. */
export const TD_LABEL = "px-(--reply-cell-x) py-(--reply-cell-y) text-left align-top font-normal";
