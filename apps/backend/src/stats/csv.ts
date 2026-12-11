/** A CSV cell: text, a number, a boolean, or empty (null/undefined). */
export type Cell = string | number | boolean | null | undefined;

/**
 * Text starting with = + - @ | (after spaces), or with a tab or CR, can run as a formula when a
 * spreadsheet opens the file (OWASP "CSV injection"). Only text is escaped: numbers come from the app.
 */
const FORMULA_START = /^(?:[\t\r]|\s*[=+\-@|])/;

/** One RFC 4180 cell: quoted when it holds a comma, quote or line break; formula-like text gets a leading '. */
export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Rows to CSV text: CRLF line endings, a final CRLF, no byte-order mark. */
export function csvText(rows: Cell[][]): string {
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
