/**
 * ============================================================
 * FILE: src/utils/suburbStressRadarCsv.ts
 * PURPOSE:
 *   Pure UTF-8 CSV builders and browser download trigger for Stress 360°
 *   and Acquisition Radar tables on /app/suburbs. Includes provenance
 *   metadata headers, City of Cape Town Open Data attribution, and
 *   RFC-4180 + spreadsheet formula-injection safe escaping.
 *
 * RESPONSIBILITIES:
 *   - Format filtered & sorted Stress 360° rows into UTF-8 CSV with BOM
 *   - Format filtered & sorted Acquisition Radar items into UTF-8 CSV with BOM
 *   - Include CoCT Open Data attribution and non-Deeds-Office advisory metadata
 *   - Delegate browser Blob download to src/utils/blobDownload.ts
 *
 * ARCHITECTURE ROLE:
 *   Pure formatting utility consumed by SuburbStressAndRadarPanel and unit tests.
 *
 * KEY ELEMENTS:
 *   - escapeCsvCell()
 *   - buildStressCsv()
 *   - buildRadarCsv()
 *   - exportCsvFile()
 *
 * DEPENDENCIES:
 *   - ./blobDownload (downloadBlob)
 *   - ../services/suburbStressService (SuburbStressRow type)
 *   - ../services/planning/acquisitionRadarService (AcquisitionRadarItem, AcquisitionRadarDataStatus types)
 *
 * DATA FLOW:
 *   Input: Active filtered/sorted rows + provenance/filter metadata
 *   Output: UTF-8 CSV string with BOM or browser file download
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation for interactive Stress 360° and Acquisition Radar CSV export.
 *   - 2026-12-31: Fixed SARS Section 13quat UDZ statutory spelling.
 *
 * AI AGENT NOTES:
 *   - Never include Deeds Office ownership or title claims in CSV headers or rows.
 *   - Never include internal governance markers in exported CSV output.
 * ============================================================
 */

import { downloadBlob } from './blobDownload';
import type { SuburbStressRow } from '../services/suburbStressService';
import type {
  AcquisitionRadarDataStatus,
  AcquisitionRadarItem,
} from '../services/planning/acquisitionRadarService';

const UTF8_BOM = '\uFEFF';
const FORMULA_PREFIX_RE = /^[=@\t\r]/;

export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (typeof value === 'string' && FORMULA_PREFIX_RE.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function csvRow(cells: ReadonlyArray<string | number | boolean | null | undefined>): string {
  return cells.map(escapeCsvCell).join(',');
}

export interface StressCsvMetadata {
  attribution?: string;
  provenance?: string;
  filterSummary?: string;
  exportedAt?: string;
}

export function buildStressCsv(
  rows: ReadonlyArray<SuburbStressRow>,
  meta: StressCsvMetadata = {},
): string {
  const exportedAt = meta.exportedAt ?? new Date().toISOString();
  const attribution =
    meta.attribution ??
    'City of Cape Town Open Data Portal (Valuations_Suburbs_for_2022_and_2025, Policy 27781 v3)';
  const provenance = meta.provenance ?? 'live-arcgis-valuation-roll';
  const filterSummary = meta.filterSummary ?? 'All active filters';

  const lines: string[] = [
    `# Dataset: CapeWise Suburb Infrastructure Stress 360°`,
    `# Attribution: ${attribution}`,
    `# Provenance: ${provenance}`,
    `# Active Filters: ${filterSummary}`,
    `# Exported At: ${exportedAt}`,
    csvRow([
      'Suburb',
      'Properties',
      'GV2022 Median (ZAR)',
      'GV2025 Median (ZAR)',
      'GV Delta (%)',
      'C3 / 100 Properties',
      'Stress Score',
      'Stress Tier',
      'Suppressed (n < 5)',
      'Industrial Quarantined',
      'Provenance',
    ]),
  ];

  for (const row of rows) {
    lines.push(
      csvRow([
        row.suburb,
        row.propertyCount,
        row.suppressed ? '' : (row.gv2022MedianZar ?? ''),
        row.suppressed ? '' : (row.gv2025MedianZar ?? ''),
        row.gvDeltaPct ?? '',
        row.c3Per100Properties ?? '',
        row.stressScore ?? '',
        row.stressTier,
        row.suppressed ? 'Yes' : 'No',
        row.industrialQuarantined ? 'Yes' : 'No',
        row.provenance,
      ]),
    );
  }

  return `${UTF8_BOM}${lines.join('\r\n')}\r\n`;
}

export interface RadarCsvMetadata {
  dataStatus?: AcquisitionRadarDataStatus | string;
  disclaimer?: string;
  filterSummary?: string;
  exportedAt?: string;
}

export function buildRadarCsv(
  items: ReadonlyArray<AcquisitionRadarItem>,
  meta: RadarCsvMetadata = {},
): string {
  const exportedAt = meta.exportedAt ?? new Date().toISOString();
  const dataStatus = meta.dataStatus ?? 'live';
  const disclaimer =
    meta.disclaimer ??
    'City of Cape Town Open Data Portal (GV2022-GV2025 valuation roll, municipal property disposals, development pipeline) and indicative SARS Section 13quat UDZ zones. No Deeds Office title or ownership data is implied.';
  const filterSummary = meta.filterSummary ?? 'All active filters';

  const lines: string[] = [
    `# Dataset: CapeWise Acquisition & Disposal Radar`,
    `# Attribution: City of Cape Town Open Data Portal`,
    `# Data Status: ${dataStatus}`,
    `# Notice: ${disclaimer}`,
    `# Active Filters: ${filterSummary}`,
    `# Exported At: ${exportedAt}`,
    csvRow([
      'Precinct',
      'Suburb',
      'Zoning Band',
      'GV Delta (%)',
      'Pipeline 12m',
      'Spare MVA',
      'Grid Status',
      'UDZ Eligible',
      'City Disposal',
      'Radar Score',
      'Provenance',
    ]),
  ];

  for (const item of items) {
    lines.push(
      csvRow([
        item.label,
        item.suburb,
        item.zoningBand,
        item.gvDeltaPct ?? '',
        item.pipelineCases12m ?? '',
        item.substationSpareMva ?? '',
        item.energizableStatus,
        item.udzEligible ? 'Yes' : 'No',
        item.disposalActive ? 'Yes' : 'No',
        item.radarScore,
        item.provenance,
      ]),
    );
  }

  return `${UTF8_BOM}${lines.join('\r\n')}\r\n`;
}

export function exportCsvFile(csvContent: string, filename: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, filename);
}
