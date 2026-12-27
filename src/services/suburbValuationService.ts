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
 *   - enrichSuburbStats(): adds ZAR/m² and value change to suburb data
 *   - Uses CoCT valuation fields: GV2022_VAL, GV2025_VAL, MED_TOT_BLD_AREA_m2, MED_LAND_EXTENT_m2
 *
 * DEPENDENCIES:
 *   - ../types/suburb (SuburbListItem)
 *
 * DATA FLOW:
 *   Input: Array of suburb objects from Valuations_Suburbs_for_2022_and_2025
 *   Output: Array of SuburbListItem with ZAR/m² and value change added
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *
 * AI AGENT NOTES:
 *   - Guard against zero/null extentM2 to avoid division by zero.
 *   - Use Math.round for ZAR/m² display.
 *   - Value change can be negative; format with + prefix for positive.
 * ============================================================
 */

import { SuburbListItem } from '../types/suburb';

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
    const provenanceBadge = 'CCT Open Data Portal — municipal valuation roll GV2025';
    // gv2025Median mirrors the valuation-roll median for use as a ranking sort key.
    // Livability metrics (safetyIndex, schoolCount, healthcareAccess,
    // civicResponsiveness) are not carried by the CoCT valuation roll and are
    // intentionally null until a source dataset is wired up. No values are
    // fabricated here.
    return {
      suburb: s.OFFICIAL_SUBURB ?? '',
      medianValueZar,
      gv2025Median: medianValueZar,
      zarPerSqm,
      propertyCount,
      valueChangePct: valueChangePct != null ? Math.round(valueChangePct * 10) / 10 : null,
      provenanceBadge,
      safetyIndex: null,
      schoolCount: null,
      healthcareAccess: null,
      civicResponsiveness: null,
    };
  }).filter((s) => s.suburb && s.suburb.trim() !== '');
}