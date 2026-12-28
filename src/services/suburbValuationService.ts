/**
 * ============================================================
 * FILE: src/services/suburbValuationService.ts
 * PURPOSE:
 *   Computes ZAR/m² and value change from CoCT suburb valuations.
 *   Keeps valuation logic out of UI; reusable across pages.
 *
 * RESPONSIBILITIES:
 *   - Compute ZAR/m² from MED_TOT_BLD_AREA_m2 / MED_LAND_EXTENT_m2
 *   - Compute value change % from GV2022_VAL to GV2025_VAL
 *   - Tag results with provenance badge
 *
 * ARCHITECTURE ROLE:
 *   Pure analytical utility consumed by suburbRegistryService
 *   to pre-aggregate suburb stats for GET /api/suburbs endpoint.
 *   Runs server-side at build/response time; no client-side dependency.
 *
 * KEY ELEMENTS:
 *   - COCT_GV2025_PROVENANCE_BADGE: canonical CoCT GV2025 provenance attribution string
 *   - enrichSuburbStats(): adds ZAR/m² and value change to suburb data
 *   - computeSuburbSummary(): aggregates metro totals, medians, valuation bands, and top suburb lists
 *   - Uses CoCT valuation fields: GV2022_VAL, GV2025_VAL, MED_TOT_BLD_AREA_m2, MED_LAND_EXTENT_m2
 *
 * DEPENDENCIES:
 *   - ../types/suburb (SuburbListItem, SuburbValuationBand)
 *
 * DATA FLOW:
 *   Input: Array of suburb objects from Valuations_Suburbs_for_2022_and_2025
 *   Output: Array of SuburbListItem with ZAR/m² and value change added, or aggregated summary metrics
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *   - 2026-12-27: Added COCT_GV2025_PROVENANCE_BADGE and computeSuburbSummary() for GET /api/suburbs/summary.
 *
 * AI AGENT NOTES:
 *   - Guard against zero/null extentM2 to avoid division by zero.
 *   - Use Math.round for ZAR/m² display.
 *   - Value change can be negative; format with + prefix for positive.
 * ============================================================
 */

import type { SuburbListItem, SuburbValuationBand } from '../types/suburb';

export const COCT_GV2025_PROVENANCE_BADGE =
  'CCT Open Data Portal — municipal valuation roll GV2025';

export function enrichSuburbStats(suburbs: any[]): SuburbListItem[] {
  return suburbs.map((s) => {
    const medianValueZar = s.GV2025_VAL ?? null;
    // ZAR/m² = GV2025 median valuation divided by the median land extent.
    // The roll also carries MED_TOT_BLD_AREA_m2 (median building floor area); building area
    // over land extent is a COVERAGE RATIO, not a rate, and must not be labelled ZAR/m²
    // (the SuburbTable renders this field as `R ${value}/m²`).
    const zarPerSqm = (medianValueZar != null && s.MED_LAND_EXTENT_m2 != null && s.MED_LAND_EXTENT_m2 > 0)
      ? Math.round(medianValueZar / s.MED_LAND_EXTENT_m2)
      : null;
    const propertyCount = s.NUM_RES_PROP ?? 0;
    const valueChangePct = (s.GV2022_VAL != null && s.GV2022_VAL > 0 && s.GV2025_VAL != null)
      ? ((s.GV2025_VAL - s.GV2022_VAL) / s.GV2022_VAL) * 100
      : null;

    return {
      suburb: s.OFFICIAL_SUBURB ?? '',
      medianValueZar,
      zarPerSqm,
      propertyCount,
      valueChangePct: valueChangePct != null ? Math.round(valueChangePct * 10) / 10 : null,
      provenanceBadge: COCT_GV2025_PROVENANCE_BADGE,
    };
  }).filter((s) => s.suburb && s.suburb.trim() !== '');
}

function computeNumericMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

interface ValuationBandSpec {
  label: string;
  minZar: number | null;
  maxZar: number | null;
  matches: (value: number) => boolean;
}

const VALUATION_BAND_SPECS: readonly ValuationBandSpec[] = [
  { label: '< R1M', minZar: null, maxZar: 1_000_000, matches: (v) => v < 1_000_000 },
  { label: 'R1M – R2.5M', minZar: 1_000_000, maxZar: 2_500_000, matches: (v) => v >= 1_000_000 && v < 2_500_000 },
  { label: 'R2.5M – R5M', minZar: 2_500_000, maxZar: 5_000_000, matches: (v) => v >= 2_500_000 && v < 5_000_000 },
  { label: 'R5M – R10M', minZar: 5_000_000, maxZar: 10_000_000, matches: (v) => v >= 5_000_000 && v < 10_000_000 },
  { label: '> R10M', minZar: 10_000_000, maxZar: null, matches: (v) => v >= 10_000_000 },
];

export interface SuburbSummaryMetrics {
  totalSuburbs: number;
  valuedSuburbs: number;
  totalProperties: number;
  medianValuationZar: number | null;
  medianZarPerSqm: number | null;
  medianValueChangePct: number | null;
  valuationBands: SuburbValuationBand[];
  topByValuation: SuburbListItem[];
  topByGrowth: SuburbListItem[];
  topByZarPerSqm: SuburbListItem[];
}

export function computeSuburbSummary(suburbs: SuburbListItem[], topLimit = 10): SuburbSummaryMetrics {
  const totalSuburbs = suburbs.length;
  let totalProperties = 0;

  const valuations: number[] = [];
  const ratesPerSqm: number[] = [];
  const valueChanges: number[] = [];

  for (const row of suburbs) {
    if (typeof row.propertyCount === 'number' && Number.isFinite(row.propertyCount)) {
      totalProperties += row.propertyCount;
    }
    if (typeof row.medianValueZar === 'number' && Number.isFinite(row.medianValueZar)) {
      valuations.push(row.medianValueZar);
    }
    if (typeof row.zarPerSqm === 'number' && Number.isFinite(row.zarPerSqm)) {
      ratesPerSqm.push(row.zarPerSqm);
    }
    if (typeof row.valueChangePct === 'number' && Number.isFinite(row.valueChangePct)) {
      valueChanges.push(row.valueChangePct);
    }
  }

  const valuedSuburbs = valuations.length;
  const rawMedianVal = computeNumericMedian(valuations);
  const rawMedianSqm = computeNumericMedian(ratesPerSqm);
  const rawMedianChange = computeNumericMedian(valueChanges);

  const valuationBands: SuburbValuationBand[] = VALUATION_BAND_SPECS.map((spec) => {
    let suburbCount = 0;
    let propertyCount = 0;
    for (const row of suburbs) {
      if (typeof row.medianValueZar === 'number' && Number.isFinite(row.medianValueZar) && spec.matches(row.medianValueZar)) {
        suburbCount += 1;
        if (typeof row.propertyCount === 'number' && Number.isFinite(row.propertyCount)) {
          propertyCount += row.propertyCount;
        }
      }
    }
    return {
      label: spec.label,
      minZar: spec.minZar,
      maxZar: spec.maxZar,
      suburbCount,
      propertyCount,
      percentage: valuedSuburbs > 0 ? Math.round((suburbCount / valuedSuburbs) * 100) : 0,
    };
  });

  const topByValuation = suburbs
    .filter((r) => typeof r.medianValueZar === 'number' && Number.isFinite(r.medianValueZar))
    .sort((a, b) => (b.medianValueZar as number) - (a.medianValueZar as number) || a.suburb.localeCompare(b.suburb))
    .slice(0, topLimit);

  const topByGrowth = suburbs
    .filter((r) => typeof r.valueChangePct === 'number' && Number.isFinite(r.valueChangePct))
    .sort((a, b) => (b.valueChangePct as number) - (a.valueChangePct as number) || a.suburb.localeCompare(b.suburb))
    .slice(0, topLimit);

  const topByZarPerSqm = suburbs
    .filter((r) => typeof r.zarPerSqm === 'number' && Number.isFinite(r.zarPerSqm))
    .sort((a, b) => (b.zarPerSqm as number) - (a.zarPerSqm as number) || a.suburb.localeCompare(b.suburb))
    .slice(0, topLimit);

  return {
    totalSuburbs,
    valuedSuburbs,
    totalProperties,
    medianValuationZar: rawMedianVal != null ? Math.round(rawMedianVal) : null,
    medianZarPerSqm: rawMedianSqm != null ? Math.round(rawMedianSqm) : null,
    medianValueChangePct: rawMedianChange != null ? Math.round(rawMedianChange * 10) / 10 : null,
    valuationBands,
    topByValuation,
    topByGrowth,
    topByZarPerSqm,
  };
}