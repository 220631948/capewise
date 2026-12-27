/**
 * ============================================================
 * FILE: src/types/suburb.ts
 * PURPOSE:
 *   Type definitions for the Suburb Comparison Dashboard.
 *   Shared contracts between services, page, and components.
 *
 * RESPONSIBILITIES:
 *   - Define suburb statistics, list items, and acknowledgement state.
 *
 * ARCHITECTURE ROLE:
 *   Central contract consumed by suburbValuationService,
 *   suburbRegistryService, SuburbIndexPage, and suburb components.
 *
 * KEY ELEMENTS:
 *   - SuburbStats: aggregated suburb metrics (median, ZAR/m², count)
 *   - SuburbListItem: API response shape for GET /api/suburbs
 *   - SuburbAckState: localStorage acknowledgement schema
 *
 * DEPENDENCIES:
 *   - none (self-contained)
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *
 * AI AGENT NOTES:
 *   - Keep field names stable; downstream components depend on them.
 *   - Follow existing codebase conventions (camelCase, optional chaining).
 * ============================================================
 */

export interface SuburbStats {
  suburb: string;
  medianValueZar: number | null;
  zarPerSqm: number | null;
  propertyCount: number;
  isEstimated: boolean;
  dataSource: string;
}

export interface SuburbListItem {
  suburb: string;
  /** GV2025 median valuation (ZAR) — sourced from the CoCT valuation roll GV2025_VAL. */
  medianValueZar: number | null;
  /** Alias for medianValueZar used as a ranking sort key. */
  gv2025Median?: number | null;
  zarPerSqm: number | null;
  propertyCount: number;
  valueChangePct: number | null;
  provenanceBadge: string;
  geometry?: GeoJSON.Polygon;
  /*
   * Neighbourhood livability metrics. These are NOT populated by the CoCT
   * valuation roll (which only carries valuation fields). They are reserved
   * for future enrichment from CoCT service-layer datasets (safety, education,
   * health, civic) and are intentionally null until a source is wired up.
   * No values are fabricated here.
   */
  safetyIndex?: number | null;
  schoolCount?: number | null;
  healthcareAccess?: number | null;
  civicResponsiveness?: number | null;
}

export interface SuburbAckState {
  acknowledged: boolean;
  acknowledgedAt: string; // ISO timestamp
}