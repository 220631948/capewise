/**
 * ============================================================
 * FILE: src/utils/suburbCsvExport.ts
 * PURPOSE:
 *   Builds RFC 4180 CSV exports for the Cape Town GV2025 suburb valuation
 *   directory and sequentially fetches multi-page filtered results within
 *   the `/api/suburbs` MAX_PAGE_SIZE (100) and rate-limit guardrails.
 *
 * RESPONSIBILITIES:
 *   - Format SuburbListItem[] rows into BOM-prefixed UTF-8 CSV using escapeCsvCell
 *   - Include CoCT GV2025 provenance attribution on every exported row
 *   - Fetch multi-page filtered/sorted results sequentially with pageSize=100
 *   - Support AbortSignal cancellation and progress callbacks
 *   - Trigger browser file download via shared downloadBlob utility
 *
 * ARCHITECTURE ROLE:
 *   Pure export utility consumed by SuburbIndexPage for `/app/suburbs` CSV downloads.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_COCT_GV2025_PROVENANCE, EXPORT_PAGE_SIZE, SUBURB_CSV_HEADERS
 *   - buildSuburbsCsv(rows, sourceLabel)
 *   - fetchAllMatchingSuburbsForExport(options)
 *   - buildSuburbCsvFilename(searchQuery)
 *   - triggerSuburbsCsvDownload(rows, options)
 *
 * DEPENDENCIES:
 *   - @/services/comparisonDossierService (escapeCsvCell)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/utils/areaSlug (toAreaSlug)
 *   - @/types/suburb (SuburbListItem)
 *   - @/hooks/useSuburbDirectory (SuburbSortKey, SuburbSortDir)
 *
 * DATA FLOW:
 *   Input: SuburbListItem[] or GET /api/suburbs query parameters
 *   Output: RFC 4180 CSV string and browser Blob download
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for `/app/suburbs` CSV export workflow.
 *
 * AI AGENT NOTES:
 *   - Always cap pageSize to EXPORT_PAGE_SIZE (100) matching MAX_PAGE_SIZE in suburbRoutes.ts.
 *   - Always preserve CoCT GV2025 provenance attribution in every exported row.
 * ============================================================
 */

import { escapeCsvCell } from '@/services/comparisonDossierService';
import { downloadBlob } from '@/utils/blobDownload';
import { toAreaSlug } from '@/utils/areaSlug';
import type { SuburbListItem } from '@/types/suburb';
import type { SuburbSortDir, SuburbSortKey } from '@/hooks/useSuburbDirectory';

export const EXPORT_PAGE_SIZE = 100;
const MAX_EXPORT_PAGES = 20;

export const DEFAULT_COCT_GV2025_PROVENANCE =
  'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)';

export const SUBURB_CSV_HEADERS = [
  'Suburb',
  'Median Value (ZAR)',
  'ZAR/m²',
  'Properties on Record',
  'Value Change (%)',
  'Provenance',
] as const;

export function buildSuburbsCsv(
  rows: SuburbListItem[],
  sourceLabel?: string | null,
): string {
  const fallbackProvenance = sourceLabel?.trim() || DEFAULT_COCT_GV2025_PROVENANCE;
  const headerLine = SUBURB_CSV_HEADERS.map(escapeCsvCell).join(',');

  const bodyLines = rows.map((row) => {
    const cells: unknown[] = [
      row.suburb,
      row.medianValueZar ?? '',
      row.zarPerSqm != null ? Math.round(row.zarPerSqm) : '',
      row.propertyCount,
      row.valueChangePct ?? '',
      row.provenanceBadge?.trim() || fallbackProvenance,
    ];
    return cells.map(escapeCsvCell).join(',');
  });

  return `\uFEFF${[headerLine, ...bodyLines].join('\r\n')}`;
}

export function buildSuburbCsvFilename(searchQuery?: string): string {
  const slug = searchQuery?.trim() ? toAreaSlug(searchQuery.trim()) : '';
  return slug ? `capewise-suburbs-${slug}-gv2025.csv` : 'capewise-suburbs-gv2025.csv';
}

export interface FetchSuburbsForExportOptions {
  search: string;
  sortBy: SuburbSortKey;
  sortDir: SuburbSortDir;
  signal?: AbortSignal;
  onProgress?: (currentPage: number, totalPages: number) => void;
  fetchImpl?: typeof fetch;
}

export interface FetchSuburbsForExportResult {
  suburbs: SuburbListItem[];
  source: string | null;
}

export async function fetchAllMatchingSuburbsForExport(
  options: FetchSuburbsForExportOptions,
): Promise<FetchSuburbsForExportResult> {
  const {
    search,
    sortBy,
    sortDir,
    signal,
    onProgress,
    fetchImpl = fetch,
  } = options;

  const collected: SuburbListItem[] = [];
  let resolvedSource: string | null = null;
  let totalPages = 1;

  for (let page = 1; page <= totalPages && page <= MAX_EXPORT_PAGES; page += 1) {
    if (signal?.aborted) {
      throw new DOMException('Export cancelled', 'AbortError');
    }

    const params = new URLSearchParams({
      search: search.trim(),
      sort: sortBy,
      dir: sortDir,
      page: String(page),
      pageSize: String(EXPORT_PAGE_SIZE),
    });

    const response = await fetchImpl(`/api/suburbs?${params.toString()}`, {
      signal,
    });

    if (!response.ok) {
      throw new Error(`Failed to export suburbs (HTTP ${response.status})`);
    }

    const data = await response.json();
    if (signal?.aborted) {
      throw new DOMException('Export cancelled', 'AbortError');
    }

    if (typeof data?.source === 'string' && !resolvedSource) {
      resolvedSource = data.source;
    }

    if (typeof data?.totalPages === 'number') {
      totalPages = Math.max(1, Math.min(MAX_EXPORT_PAGES, Math.floor(data.totalPages)));
    }

    if (Array.isArray(data?.suburbs)) {
      collected.push(...(data.suburbs as SuburbListItem[]));
    }

    onProgress?.(page, totalPages);
  }

  return {
    suburbs: collected,
    source: resolvedSource,
  };
}

export function triggerSuburbsCsvDownload(
  rows: SuburbListItem[],
  options: { searchQuery?: string; sourceLabel?: string | null } = {},
): string {
  const csv = buildSuburbsCsv(rows, options.sourceLabel);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, buildSuburbCsvFilename(options.searchQuery));
  return csv;
}
