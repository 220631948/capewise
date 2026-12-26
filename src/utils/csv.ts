/**
 * ============================================================
 * FILE: src/utils/csv.ts
 * PURPOSE:
 *   Single-source CSV cell escaping, row serialization, and document assembly
 *   backed by immutable named dialect presets (`CSV_DIALECTS`). Eliminates
 *   duplicated inline CSV formatting across client exporters and `server.ts`.
 *
 * RESPONSIBILITIES:
 *   - Provide immutable dialect presets covering BOM, line endings, quoting,
 *     null rendering, JSON object serialization, and formula neutralization
 *   - Support per-cell quoting/null overrides for mixed-column exports
 *   - Export `sanitizeCsvCell` backed by `CSV_DIALECTS.FORMULA_SAFE_AUDIT_LF`
 *   - Remain strictly free of browser-only globals for Node/esbuild bundling
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by client services (`cadastreExportService`,
 *   `attributeTableService`, `openDataCatalogService`), utilities (`geoExport`),
 *   UI pages/components (`AnalyticsPage`, `ComparePage`,
 *   `ArcGisSpatialGeoprocessingHUD`), and the Express server (`server.ts`).
 *
 * KEY ELEMENTS:
 *   - CSV_DIALECTS: Frozen catalog of named `CsvDialect` presets
 *   - escapeCsvCell(), serializeCsvRow(), serializeCsv()
 *   - csvCell(), quotedCell(), unquotedCell(): Symbol-branded per-cell overrides
 *   - sanitizeCsvCell(): Formula-safe audit-log cell escaper
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript; zero DOM or Node-specific imports)
 *
 * DATA FLOW:
 *   Input:
 *     Header labels, tabular cell rows (raw values or per-cell overrides),
 *     and a `CsvDialect` preset from `CSV_DIALECTS`
 *   Output:
 *     RFC-compliant or preset-formatted CSV strings ready for HTTP or Blob output
 *
 * CHANGE NOTES:
 *   - Per-cell overrides use a private Symbol brand so plain JS objects in
 *     GeoJSON feature properties are never mistaken for override descriptors.
 *   - `FORMULA_SAFE_AUDIT_LF` neutralizes leading `=`, `+`, `-`, `@`, `\t`,
 *     and `\r` characters with a leading apostrophe before double-quoting.
 *
 * AI AGENT NOTES:
 *   - Never add DOM/window/Blob references here; `server.ts` imports this module
 *     and bundles it with `esbuild --platform=node`.
 *   - Keep `CSV_DIALECTS` plain frozen objects (no classes or inheritance).
 * ============================================================
 */

export type CsvQuoteMode = 'minimal' | 'always' | 'none';
export type CsvNullMode = 'empty' | 'quoted-empty';
export type CsvLineEnding = '\n' | '\r\n';

export interface CsvCellOptions {
  /**
   * Cell quoting strategy for non-null values:
   * - `'minimal'`: RFC 4180 conditional quoting (only when containing `,`, `"`, `\n`, or `\r`)
   * - `'always'`: always wrap in double quotes
   * - `'none'`: emit stringified value raw without quoting
   */
  readonly quoteMode: CsvQuoteMode;
  /** How `null` and `undefined` values are rendered (`''` vs `'""'`). */
  readonly nullMode: CsvNullMode;
  /** Whether non-null object values are serialized via `JSON.stringify`. */
  readonly stringifyObjects: boolean;
  /** Whether leading `=`, `+`, `-`, `@`, `\t`, or `\r` are prefixed with `'`. */
  readonly neutralizeFormulas: boolean;
}

export interface CsvDialect extends CsvCellOptions {
  /** Whether to prepend a UTF-8 BOM (`\uFEFF`) to serialized documents. */
  readonly bom: boolean;
  /** Row delimiter (`'\r\n'` or `'\n'`). */
  readonly lineEnding: CsvLineEnding;
  /** Quoting strategy applied to header cells in `serializeCsv`. */
  readonly headerQuoteMode: CsvQuoteMode;
}

export interface CsvSerializeOptions {
  /**
   * When `true` and `rows` is empty, emit `header + lineEnding` instead of
   * bare `header` (preserves historical `header + rows` contract).
   */
  readonly trailingNewlineOnEmpty?: boolean;
}

const CSV_CELL_OVERRIDE_BRAND = Symbol('CsvCellOverride');

export interface CsvCellOverride extends Partial<CsvCellOptions> {
  readonly [CSV_CELL_OVERRIDE_BRAND]: true;
  readonly value: unknown;
}

export type CsvCellValue = unknown | CsvCellOverride;

const NEEDS_QUOTING_RE = /[",\r\n]/;
const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;

/**
 * Immutable catalog of approved CSV export dialects.
 * Pick a preset rather than assembling ad-hoc BOM/quoting/line-ending flags.
 */
export const CSV_DIALECTS = Object.freeze({
  /** UTF-8 BOM + CRLF with RFC 4180 conditional quoting (cadastre, deals, import enrichment). */
  EXCEL_BOM_CRLF: Object.freeze<CsvDialect>({
    bom: true,
    lineEnding: '\r\n',
    quoteMode: 'minimal',
    headerQuoteMode: 'minimal',
    nullMode: 'empty',
    stringifyObjects: false,
    neutralizeFormulas: false,
  }),
  /** UTF-8 BOM + CRLF with quoted non-null cells and blank nulls (Open Data Portal catalog). */
  EXCEL_BOM_QUOTED_CRLF: Object.freeze<CsvDialect>({
    bom: true,
    lineEnding: '\r\n',
    quoteMode: 'always',
    headerQuoteMode: 'none',
    nullMode: 'empty',
    stringifyObjects: false,
    neutralizeFormulas: false,
  }),
  /** Standard RFC 4180 conditional quoting with LF line endings and no BOM (attribute tables, compare). */
  RFC4180_LF: Object.freeze<CsvDialect>({
    bom: false,
    lineEnding: '\n',
    quoteMode: 'minimal',
    headerQuoteMode: 'minimal',
    nullMode: 'empty',
    stringifyObjects: false,
    neutralizeFormulas: false,
  }),
  /** Standard RFC 4180 conditional quoting with CRLF line endings and no BOM (geoprocessing HUD). */
  RFC4180_CRLF: Object.freeze<CsvDialect>({
    bom: false,
    lineEnding: '\r\n',
    quoteMode: 'minimal',
    headerQuoteMode: 'minimal',
    nullMode: 'empty',
    stringifyObjects: false,
    neutralizeFormulas: false,
  }),
  /** Always-quoted non-null data cells with JSON object stringification and LF line endings (GeoJSON, Analytics). */
  QUOTED_DATA_LF: Object.freeze<CsvDialect>({
    bom: false,
    lineEnding: '\n',
    quoteMode: 'always',
    headerQuoteMode: 'none',
    nullMode: 'empty',
    stringifyObjects: true,
    neutralizeFormulas: false,
  }),
  /** Formula-safe audit log export: neutralizes spreadsheet formulas, always quotes all cells, LF line endings. */
  FORMULA_SAFE_AUDIT_LF: Object.freeze<CsvDialect>({
    bom: false,
    lineEnding: '\n',
    quoteMode: 'always',
    headerQuoteMode: 'minimal',
    nullMode: 'quoted-empty',
    stringifyObjects: false,
    neutralizeFormulas: true,
  }),
});

export type CsvDialectName = keyof typeof CSV_DIALECTS;

function isCsvCellOverride(value: unknown): value is CsvCellOverride {
  return (
    typeof value === 'object' &&
    value !== null &&
    CSV_CELL_OVERRIDE_BRAND in value
  );
}

/** Wraps a cell value with explicit per-cell serialization overrides. */
export function csvCell(
  value: unknown,
  overrides: Partial<CsvCellOptions>,
): CsvCellOverride {
  return {
    [CSV_CELL_OVERRIDE_BRAND]: true,
    value,
    ...overrides,
  };
}

/** Shorthand override for an always-quoted column in a mixed-column CSV row. */
export function quotedCell(
  value: unknown,
  nullMode: CsvNullMode = 'quoted-empty',
): CsvCellOverride {
  return csvCell(value, { quoteMode: 'always', nullMode });
}

/** Shorthand override for an unquoted numeric/coordinate/id column in a quoted-data CSV row. */
export function unquotedCell(value: unknown): CsvCellOverride {
  return csvCell(value, { quoteMode: 'none', nullMode: 'empty' });
}

/** Escapes a single CSV cell according to the supplied dialect/cell options (and any per-cell override). */
export function escapeCsvCell(
  value: CsvCellValue,
  options: CsvCellOptions,
): string {
  const effective: CsvCellOptions = isCsvCellOverride(value)
    ? {
        quoteMode: value.quoteMode ?? options.quoteMode,
        nullMode: value.nullMode ?? options.nullMode,
        stringifyObjects: value.stringifyObjects ?? options.stringifyObjects,
        neutralizeFormulas: value.neutralizeFormulas ?? options.neutralizeFormulas,
      }
    : options;

  const rawValue = isCsvCellOverride(value) ? value.value : value;

  if (rawValue === null || rawValue === undefined) {
    return effective.nullMode === 'quoted-empty' ? '""' : '';
  }

  let text =
    effective.stringifyObjects && typeof rawValue === 'object'
      ? JSON.stringify(rawValue)
      : String(rawValue);

  if (effective.neutralizeFormulas && FORMULA_TRIGGER_RE.test(text)) {
    text = `'${text}`;
  }

  if (effective.quoteMode === 'none') {
    return text;
  }

  if (effective.quoteMode === 'always' || NEEDS_QUOTING_RE.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  return text;
}

/** Serializes a single CSV row of cells separated by commas. */
export function serializeCsvRow(
  cells: readonly CsvCellValue[],
  options: CsvCellOptions,
): string {
  return cells.map((cell) => escapeCsvCell(cell, options)).join(',');
}

/** Serializes a header row and data rows into a complete CSV string using a named dialect preset. */
export function serializeCsv(
  headers: readonly string[],
  rows: readonly (readonly CsvCellValue[])[],
  dialect: CsvDialect,
  opts?: CsvSerializeOptions,
): string {
  const headerOptions: CsvCellOptions = {
    quoteMode: dialect.headerQuoteMode,
    nullMode: 'empty',
    stringifyObjects: false,
    neutralizeFormulas: false,
  };
  const headerRow = serializeCsvRow(headers, headerOptions);
  const dataRows = rows.map((row) => serializeCsvRow(row, dialect));
  const prefix = dialect.bom ? '\uFEFF' : '';

  if (dataRows.length === 0 && opts?.trailingNewlineOnEmpty) {
    return `${prefix}${headerRow}${dialect.lineEnding}`;
  }

  return prefix + [headerRow, ...dataRows].join(dialect.lineEnding);
}

/**
 * Formula-safe CSV cell sanitizer backed by `CSV_DIALECTS.FORMULA_SAFE_AUDIT_LF`.
 * Neutralizes leading `=`, `+`, `-`, `@`, `\t`, and `\r`, doubles embedded quotes,
 * and wraps every cell (including null/empty) in double quotes.
 */
export function sanitizeCsvCell(value: unknown): string {
  return escapeCsvCell(value, CSV_DIALECTS.FORMULA_SAFE_AUDIT_LF);
}
