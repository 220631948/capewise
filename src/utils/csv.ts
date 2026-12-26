/**
 * ============================================================
 * FILE: src/utils/csv.ts
 * PURPOSE:
 *   Shared pure CSV escaping and serialization utility used across
 *   both browser client exports and the Node Express server (`server.ts`).
 *
 * RESPONSIBILITIES:
 *   - Escape individual CSV cells with explicit quoting modes
 *     (`conditional`, `always`, `non-empty`), null representation,
 *     optional JSON object stringification, and opt-in spreadsheet
 *     formula neutralization
 *   - Provide `sanitizeCsvCell(value)` as a named wrapper with
 *     `quote: 'always'` and `neutralizeFormulas: true`
 *   - Serialize header + row matrices into CSV strings with explicit
 *     UTF-8 BOM, line endings (`\n` or `\r\n`), header escaping,
 *     cell escaping, and empty-row trailing newline controls
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency, environment-agnostic leaf utility imported by
 *   frontend services, pages, map components, and `server.ts`.
 *
 * KEY ELEMENTS:
 *   - CsvQuoteMode, CsvLineEnding, EscapeCsvCellOptions, SerializeCsvOptions
 *   - escapeCsvCell(value, options)
 *   - sanitizeCsvCell(value)
 *   - serializeCsv(headers, rows, options)
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript; no browser globals or third-party packages)
 *
 * DATA FLOW:
 *   Input:
 *     Cell values or tabular header/row arrays with explicit serialization options
 *   Output:
 *     RFC 4180-compatible escaped CSV cell or complete CSV document string
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to consolidate ten duplicated CSV escaping and
 *     serialization helpers across eight client and server modules while
 *     preserving per-caller output contracts byte-for-byte.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of browser-only globals and third-party imports
 *     so both Vite client bundles and the esbuild server bundle import it cleanly.
 *   - Keep `neutralizeFormulas` disabled by default; opt in explicitly on
 *     server-side audit exports (`sanitizeCsvCell`) to avoid silent format drift.
 * ============================================================
 */

export type CsvQuoteMode = 'conditional' | 'always' | 'non-empty';

export type CsvLineEnding = '\n' | '\r\n';

export interface EscapeCsvCellOptions {
  /**
   * Controls when double quotes wrap the serialized cell:
   * - `'conditional'` (default): RFC 4180 minimal quoting (only when the cell contains `,`, `"`, `\n`, or `\r`).
   * - `'always'`: always wrap in double quotes, including null/undefined/empty values (`""`).
   * - `'non-empty'`: wrap non-empty serialized values in double quotes; leave empty values unquoted.
   */
  quote?: CsvQuoteMode;
  /** String representation used when `value` is `null` or `undefined`. Defaults to `''`. */
  nullValue?: string;
  /** When `true`, non-null objects are serialized using `JSON.stringify`. Defaults to `false`. */
  stringifyObjects?: boolean;
  /**
   * When `true`, prefixes cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r`
   * with a single quote (`'`) to neutralize spreadsheet formula injection.
   * Defaults to `false`.
   */
  neutralizeFormulas?: boolean;
}

export interface SerializeCsvOptions {
  /** Prepend UTF-8 BOM (`\uFEFF`) for Excel compatibility. Defaults to `false`. */
  bom?: boolean;
  /** Row delimiter (`'\n'` or `'\r\n'`). Defaults to `'\n'`. */
  lineEnding?: CsvLineEnding;
  /** Whether to escape header cells using `headerOptions` (or default conditional escaping). Defaults to `true`. */
  escapeHeaders?: boolean;
  /** Cell escaping options applied to header cells when `escapeHeaders` is `true`. */
  headerOptions?: EscapeCsvCellOptions;
  /**
   * Whether to escape each cell in `rows` with `escapeCsvCell(cell, cellOptions)`.
   * Set to `false` when rows contain pre-formatted cells with mixed per-column quoting.
   * Defaults to `true`.
   */
  escapeCells?: boolean;
  /** Cell escaping options applied to row cells when `escapeCells` is `true`. */
  cellOptions?: EscapeCsvCellOptions;
  /**
   * When `true` and `rows` is empty, appends `lineEnding` after the header row.
   * Defaults to `false`.
   */
  trailingNewlineWhenEmpty?: boolean;
}

const NEEDS_QUOTING_RE = /[",\n\r]/;
const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;

/**
 * Escapes a single CSV cell value according to explicit quoting, null,
 * object stringification, and formula neutralization options.
 */
export function escapeCsvCell(value: unknown, options: EscapeCsvCellOptions = {}): string {
  const {
    quote = 'conditional',
    nullValue = '',
    stringifyObjects = false,
    neutralizeFormulas = false,
  } = options;

  let raw: string;
  if (value === null || value === undefined) {
    raw = nullValue;
  } else if (stringifyObjects && typeof value === 'object') {
    raw = JSON.stringify(value) ?? nullValue;
  } else {
    raw = String(value);
  }

  const text = neutralizeFormulas && FORMULA_TRIGGER_RE.test(raw) ? `'${raw}` : raw;

  if (quote === 'always') {
    return `"${text.replace(/"/g, '""')}"`;
  }
  if (quote === 'non-empty') {
    return text.length === 0 ? '' : `"${text.replace(/"/g, '""')}"`;
  }
  if (NEEDS_QUOTING_RE.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Escapes a CSV cell with always-on double quoting and spreadsheet formula
 * neutralization (`=`, `+`, `-`, `@`, tab, CR).
 */
export function sanitizeCsvCell(value: unknown): string {
  return escapeCsvCell(value, { quote: 'always', neutralizeFormulas: true });
}

/**
 * Serializes a header row and tabular data rows into a CSV string with
 * explicit BOM, line ending, header escaping, and empty-row trailing newline options.
 */
export function serializeCsv(
  headers: readonly unknown[],
  rows: readonly (readonly unknown[])[],
  options: SerializeCsvOptions = {},
): string {
  const {
    bom = false,
    lineEnding = '\n',
    escapeHeaders = true,
    headerOptions,
    escapeCells = true,
    cellOptions,
    trailingNewlineWhenEmpty = false,
  } = options;

  const headerLine = headers
    .map((header) => (escapeHeaders ? escapeCsvCell(header, headerOptions) : String(header ?? '')))
    .join(',');

  const prefix = bom ? '\uFEFF' : '';

  if (rows.length === 0) {
    return prefix + headerLine + (trailingNewlineWhenEmpty ? lineEnding : '');
  }

  const dataLines = rows.map((row) =>
    row
      .map((cell) => (escapeCells ? escapeCsvCell(cell, cellOptions) : String(cell ?? '')))
      .join(','),
  );

  return prefix + [headerLine, ...dataLines].join(lineEnding);
}
