/**
 * ============================================================
 * FILE: src/utils/enrichedImportCsv.ts
 * PURPOSE:
 *   Pure, zero-DOM RFC4180 CSV formatter for bulk parcel import
 *   enrichment and error reports. Shared between the client-side
 *   cadastreExportService and the server-side streaming export
 *   endpoint (GET /api/import/:jobId/export.csv) so both produce
 *   byte-equivalent CSV output.
 *
 * RESPONSIBILITIES:
 *   - Define EnrichedImportExportRow and ENRICHED_IMPORT_CSV_HEADERS.
 *   - Escape RFC4180 CSV cells consistently across client and server.
 *   - Enforce Null Island [0,0] coordinate blanking and non-fabrication
 *     of absent statutory valuations.
 *   - Provide row-level formatters for streaming CSV responses and
 *     full-string builder for unit tests and legacy client callers.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility imported by src/services/cadastreExportService.ts
 *   and src/server/routes/importRoutes.ts. Free of browser/DOM/PDF deps.
 *
 * KEY ELEMENTS:
 *   - EnrichedImportExportRow
 *   - ENRICHED_IMPORT_CSV_BOM, ENRICHED_IMPORT_CSV_HEADERS
 *   - escapeEnrichedCsvCell
 *   - formatEnrichedImportCsvHeaderRow, formatEnrichedImportCsvDataRow
 *   - buildEnrichedImportCsvContent
 *
 * DEPENDENCIES:
 *   - ./coordinateGuards.ts (NULL_ISLAND_EPSILON_EXACT, isNullIsland)
 *
 * DATA FLOW:
 *   Input: EnrichedImportExportRow(s) + originalHeaders[]
 *   Output: UTF-8 BOM RFC4180 CSV header and row strings (\r\n delimited)
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Extracted from cadastreExportService.ts to share exact
 *     byte-for-byte CSV formatting with GET /api/import/:jobId/export.csv.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of browser globals and heavy dependencies so
 *     both Vite client bundles and esbuild server bundles stay lean.
 *   - Never fabricate municipal valuations; leave blank when absent/<= 0.
 *   - Never export Null Island [0,0] or out-of-range coordinates.
 * ============================================================
 */

import {
  NULL_ISLAND_EPSILON_EXACT,
  isNullIsland as isNullIslandGuard,
} from './coordinateGuards.ts';

export const ENRICHED_IMPORT_CSV_BOM = '\uFEFF';

export interface EnrichedImportExportRow {
  row: number;
  status: 'matched' | 'ambiguous' | 'failed';
  field?: string | null;
  reason?: string | null;
  originalRow: Record<string, string | number | boolean | null>;
  erfNumber?: string | null;
  address?: string | null;
  suburb?: string | null;
  zoningCode?: string | null;
  zoningDescription?: string | null;
  extentM2?: number | null;
  valuationZar?: number | null;
  lng?: number | null;
  lat?: number | null;
  geometry?: { type?: string } | null;
  provenance: string;
  verificationStatus?: string | null;
  retrievedAt?: string | null;
}

export const ENRICHED_IMPORT_CSV_HEADERS = [
  'Match Status',
  'Match Reason',
  'Matched Erf Number',
  'Matched Street Address',
  'Matched Suburb',
  'Zoning Code',
  'Zoning Description',
  'Extent (m²)',
  'Statutory Valuation (ZAR)',
  'Longitude (EPSG:4326)',
  'Latitude (EPSG:4326)',
  'Geometry Type',
  'Data Provenance',
  'Verification Status',
  'Retrieved At',
] as const;

export function escapeEnrichedCsvCell(value: unknown): string {
  if (value == null) return '';
  const raw = String(value);
  const needsQuote = /[",\n\r]/.test(raw) || raw.includes(',');
  if (needsQuote) return `"${raw.replace(/"/g, '""')}"`;
  return raw;
}

export function formatEnrichedImportCsvHeaderRow(originalHeaders: string[]): string {
  const allHeaders = [...originalHeaders, ...ENRICHED_IMPORT_CSV_HEADERS];
  return allHeaders.map(escapeEnrichedCsvCell).join(',');
}

export function formatEnrichedImportCsvDataRow(
  item: EnrichedImportExportRow,
  originalHeaders: string[],
): string {
  const origCells = originalHeaders.map((h) => escapeEnrichedCsvCell(item.originalRow?.[h] ?? ''));
  const hasValidCoord =
    typeof item.lng === 'number' &&
    typeof item.lat === 'number' &&
    Number.isFinite(item.lng) &&
    Number.isFinite(item.lat) &&
    item.lng >= -180 &&
    item.lng <= 180 &&
    item.lat >= -90 &&
    item.lat <= 90 &&
    !isNullIslandGuard(item.lng, item.lat, NULL_ISLAND_EPSILON_EXACT);

  // Never fabricate valuation: leave blank when absent from public CoCT registers.
  const valuationCell =
    item.valuationZar != null && Number.isFinite(item.valuationZar) && item.valuationZar > 0
      ? String(Math.round(item.valuationZar))
      : '';

  const enrichedCells = [
    escapeEnrichedCsvCell(item.status),
    escapeEnrichedCsvCell(item.reason ?? ''),
    escapeEnrichedCsvCell(item.erfNumber ?? ''),
    escapeEnrichedCsvCell(item.address ?? ''),
    escapeEnrichedCsvCell(item.suburb ?? ''),
    escapeEnrichedCsvCell(item.zoningCode ?? ''),
    escapeEnrichedCsvCell(item.zoningDescription ?? ''),
    item.extentM2 != null && Number.isFinite(item.extentM2) ? String(item.extentM2) : '',
    valuationCell,
    hasValidCoord ? String(item.lng) : '',
    hasValidCoord ? String(item.lat) : '',
    escapeEnrichedCsvCell(item.geometry?.type ?? ''),
    escapeEnrichedCsvCell(item.provenance ?? ''),
    escapeEnrichedCsvCell(item.verificationStatus ?? ''),
    escapeEnrichedCsvCell(item.retrievedAt ?? ''),
  ];

  return [...origCells, ...enrichedCells].join(',');
}

export function buildEnrichedImportCsvContent(
  rows: EnrichedImportExportRow[],
  originalHeaders: string[],
  opts?: { errorsOnly?: boolean },
): string {
  const filtered = opts?.errorsOnly ? rows.filter((r) => r.status !== 'matched') : rows;
  const headerRow = formatEnrichedImportCsvHeaderRow(originalHeaders);
  const lines = filtered.map((item) => formatEnrichedImportCsvDataRow(item, originalHeaders));
  return ENRICHED_IMPORT_CSV_BOM + [headerRow, ...lines].join('\r\n');
}
