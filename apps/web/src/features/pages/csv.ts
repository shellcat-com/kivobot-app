// A small CSV reader for page tables (M2, T50), after RFC 4180: fields split by commas, rows
// by CRLF or LF, a field in double quotes may hold commas, line breaks, and "" for a quote.
// It is lenient where files often are: a quote inside an unquoted field stays as text, and a
// last line without a line break is still a row. A byte order mark at the start is dropped.

export interface CsvTable {
  /** The first row. */
  header: string[];
  /** The rows after the header, at most `maxRows`, each cut to `maxColumns`. */
  rows: string[][];
  /** Every row after the header, counted to the end. */
  totalRows: number;
  /** The most fields any row had. */
  totalColumns: number;
}

/** Splits CSV text into rows of fields. Every row is read; `limit` caps the rows kept. */
export function parseCsvRows(
  text: string,
  limit = Number.POSITIVE_INFINITY,
): {
  rows: string[][];
  total: number;
  widest: number;
} {
  const rows: string[][] = [];
  let total = 0;
  let widest = 0;
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let fieldStarted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const endField = () => {
    row.push(field);
    field = "";
    fieldStarted = false;
  };
  const endRow = () => {
    endField();
    total += 1;
    if (row.length > widest) widest = row.length;
    if (rows.length < limit) rows.push(row);
    row = [];
  };
  for (; i < text.length; i++) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && !fieldStarted) {
      quoted = true;
      fieldStarted = true;
    } else if (ch === ",") {
      endField();
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else {
      field += ch;
      fieldStarted = true;
    }
  }
  if (fieldStarted || field !== "" || row.length > 0) endRow();
  return { rows, total, widest };
}

/** The table a CSV page shows: the header, then up to `maxRows` rows of `maxColumns`. */
export function parseCsv(text: string, maxRows: number, maxColumns: number): CsvTable {
  const { rows, total, widest } = parseCsvRows(text, maxRows + 1);
  const [header = [], ...body] = rows;
  const cut = (r: string[]) => r.slice(0, maxColumns);
  return {
    header: cut(header),
    rows: body.slice(0, maxRows).map(cut),
    totalRows: Math.max(0, total - 1),
    totalColumns: widest,
  };
}

/** True when every non-empty cell of a column is a number, so it lines up on the right. */
export function numericColumns(table: CsvTable): boolean[] {
  return table.header.map((_, c) => {
    let any = false;
    for (const row of table.rows) {
      const cell = (row[c] ?? "").trim();
      if (cell === "") continue;
      if (!/\d/.test(cell) || !/^[-+]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?%?$/.test(cell)) {
        return false;
      }
      any = true;
    }
    return any;
  });
}
