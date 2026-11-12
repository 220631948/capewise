/**
 * ============================================================
 * FILE: src/services/suburbValuationService.ts
 * PURPOSE:
 *   Turns CoCT suburb valuation rows into the dashboard's
 *   SuburbListItem contract (median value, value density, change).
 *
 * RESPONSIBILITIES:
 *   - Map GV2022_VAL -> medianValueZar  (GV Roll 2022 is the approved source)
 *   - Compute value density = GV2022_VAL / MED_LAND_EXTENT_m2
 *   - Compute value change % = (GV2025 - GV2022) / GV2022
 *   - Tag rows with the provenance badge; drop blank suburb names
 *
 * ARCHITECTURE ROLE:
 *   Pure analytical utility consumed by src/server/routes/suburbRoutes.ts.
 *   No I/O, no caching, no clock: trivially unit-testable.
 *
 * KEY ELEMENTS:
 *   - enrichSuburbStats(rows): SuburbListItem[]
 *
 * DEPENDENCIES:
 *   - ../types/suburb (SuburbListItem)
 *
 * DATA FLOW:
 *   Input: attributes of Valuations_Suburbs_for_2022_and_2025 (GV2025 roll)
 *   Output: SuburbListItem[] ready for the API envelope
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *   - 2026-11-11: Corrected stale header (claimed MED_TOT_BLD_AREA_m2 as an
 *     input), added an input type, and documented that value density is a
 *     ratio of medians rather than a median of per-parcel rates.
 *   - 2026-11-12: Use GV2022_VAL as medianValueZar (approved valuation source
 *     per CLAUDE.md); GV2025_VAL now only feeds valueChangePct.
 *
 * AI AGENT NOTES:
 *   - medianValueZar = GV2022_VAL / MED_LAND_EXTENT_m2. It is NOT a median of
 *     per-parcel rates: do not relabel it as one in UI copy.
 *   - Guard null/zero extents to avoid division by zero.
 *   - numerics only: rounding lives here so the UI never re-rounds.
 * ============================================================
 */

import type { SuburbListItem } from '../types/suburb';

/** Attributes returned by the CoCT Valuations_Suburbs_for_2022_and_2025 layer. */
export interface CoctSuburbValuationRow {
  OFFICIAL_SUBURB?: string | null;
  NUM_RES_PROP?: number | null;
  MED_LAND_EXTENT_m2?: number | null;
  GV2022_VAL?: number | null;
  GV2025_VAL?: number | null;
}

const PROVENANCE_BADGE = 'CCT Open Data Portal — municipal valuation roll GV2022';

export function enrichSuburbStats(rows: CoctSuburbValuationRow[]): SuburbListItem[] {
  return rows
    .map((row) => {
      const suburb = (row.OFFICIAL_SUBURB ?? '').trim();
      const medianValueZar = row.GV2022_VAL ?? null;
      const landExtent = row.MED_LAND_EXTENT_m2;
      const zarPerSqm =
        medianValueZar != null && landExtent != null && landExtent > 0
          ? Math.round(medianValueZar / landExtent)
          : null;
      const valueChangePct =
        row.GV2025_VAL != null && row.GV2022_VAL != null && row.GV2022_VAL > 0
          ? Math.round(((row.GV2025_VAL - row.GV2022_VAL) / row.GV2022_VAL) * 1000) / 10
          : null;

      return {
        suburb,
        medianValueZar,
        zarPerSqm,
        propertyCount: row.NUM_RES_PROP ?? null,
        valueChangePct,
        provenanceBadge: PROVENANCE_BADGE,
      } satisfies SuburbListItem;
    })
    .filter((item) => item.suburb !== '');
}
