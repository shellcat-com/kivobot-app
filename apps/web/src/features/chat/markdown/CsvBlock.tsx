import { useMemo } from "react";
import { t } from "../../../copy/en";
import { parseCsv } from "../../pages/csv";
import { numericColumns } from "./blocks";
import { TABLE, TABLE_BOX, THEAD, TR, tdClass, thClass } from "./tableStyle";

// A `csv` fenced block (M2, T52): a table in T49's style. The first row is the header. Up to
// CSV_LIMITS rows and columns show, with a line that says how many more there are.

export const CSV_LIMITS = { rows: 200, columns: 20 } as const;

export function CsvBlock(props: { code: string }) {
  const table = useMemo(
    () => parseCsv(props.code, CSV_LIMITS.rows, CSV_LIMITS.columns),
    [props.code],
  );
  const numeric = useMemo(() => numericColumns(table.rows), [table]);
  const more: string[] = [];
  if (table.totalRows > table.rows.length) {
    more.push(t("botTools.chart.csvRows", { shown: table.rows.length, total: table.totalRows }));
  }
  if (table.totalColumns > table.header.length) {
    more.push(
      t("botTools.chart.csvColumns", { shown: table.header.length, total: table.totalColumns }),
    );
  }
  return (
    <div className="flex flex-col gap-1" data-testid="csv-block">
      <section
        aria-label={t("botTools.chart.csvLabel")}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
        tabIndex={0}
        data-testid="reply-table"
        className={TABLE_BOX}
      >
        <table className={TABLE}>
          <thead className={THEAD}>
            <tr className={TR}>
              {table.header.map((cell, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: columns never move.
                <th key={i} scope="col" className={thClass(numeric.has(i))}>
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, r) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows never move.
              <tr key={r} className={TR}>
                {table.header.map((_, c) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: columns never move.
                  <td key={c} className={tdClass(numeric.has(c))}>
                    {row[c] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {more.length > 0 ? (
        <p className="text-caption text-muted tabular-nums" data-testid="csv-more">
          {more.join(" ")}
        </p>
      ) : null}
    </div>
  );
}
