/**
 * ============================================================
 * FILE: src/utils/csvExport.ts
 * PURPOSE:
 *   Shared client-side CSV serialization and download utility for
 *   municipal services tables and time-series panels.
 *
 * RESPONSIBILITIES:
 *   - Format tabular headers and rows into valid CSV text with
 *     standard quoting for commas, double quotes, and newlines
 *   - Neutralize spreadsheet formula prefixes (=, +, @, or leading
 *     non-numeric -) on string cells to prevent CSV formula injection
 *   - Delegate browser file download to downloadBlob(@/utils/blobDownload)
 *
 * ARCHITECTURE ROLE:
 *   Lightweight leaf utility consumed by municipal services pages
 *   (BillingExplorerPage, ServicesValuationsPage, ArrearsPrepaidPage).
 *
 * KEY ELEMENTS:
 *   - CsvCellValue type
 *   - escapeCsvCell(value)
 *   - buildCsvContent(headers, rows)
 *   - downloadCsv(filename, headers, rows)
 *
 * DEPENDENCIES:
 *   - @/utils/blobDownload (downloadBlob)
 *
 * DATA FLOW:
 *   Input:  filename, column headers, and 2D row values
 *   Output: CSV string or browser CSV file download
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for municipal services CSV exports.
 *
 * AI AGENT NOTES:
 *   - Keep free of heavy dependencies so lazy chunk boundaries stay clean.
 * ============================================================
 */

import { downloadBlob } from '@/utils/blobDownload';

export type CsvCellValue = string | number | boolean | null | undefined;

const FORMULA_PREFIX_RE = /^[=+@\t\r]/;
const NON_NUMERIC_DASH_RE = /^-(?!\d+(?:\.\d+)?$)/;

/**
 * Escapes a single cell value for CSV output and neutralizes spreadsheet
 * formula prefixes on string cells while preserving negative numbers.
 */
export function escapeCsvCell(value: CsvCellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  let text = String(value);
  if (FORMULA_PREFIX_RE.test(text) || NON_NUMERIC_DASH_RE.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Serializes headers and rows into a CRLF-delimited CSV string.
 */
export function buildCsvContent(
  headers: readonly string[],
  rows: readonly (readonly CsvCellValue[])[],
): string {
  const lines: string[] = [headers.map((h) => escapeCsvCell(h)).join(',')];
  for (const row of rows) {
    lines.push(row.map((cell) => escapeCsvCell(cell)).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Triggers a client-side CSV file download via downloadBlob.
 */
export function downloadCsv(
  filename: string,
  headers: readonly string[],
  rows: readonly (readonly CsvCellValue[])[],
): void {
  const csv = buildCsvContent(headers, rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const safeName = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  downloadBlob(blob, safeName);
}
