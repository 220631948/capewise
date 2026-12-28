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
 *   - 2026-12-27: Added SuburbValuationBand and SuburbSummaryResponse contracts for GET /api/suburbs/summary.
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
  medianValueZar: number | null;
  zarPerSqm: number | null;
  propertyCount: number;
  valueChangePct: number | null;
  provenanceBadge: string;
  geometry?: GeoJSON.Polygon;
}

export interface SuburbValuationBand {
  label: string;
  minZar: number | null;
  maxZar: number | null;
  suburbCount: number;
  propertyCount: number;
  percentage: number;
}

export interface SuburbSummaryResponse {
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
  source: string;
  provenanceBadge: string;
  lastUpdated: string;
}

export interface SuburbAckState {
  acknowledged: boolean;
  acknowledgedAt: string; // ISO timestamp
}