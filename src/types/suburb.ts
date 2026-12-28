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
  medianValueZar: number | null;
  zarPerSqm: number | null;
  propertyCount: number;
  valueChangePct: number | null;
  provenanceBadge: string;
  geometry?: GeoJSON.Polygon;
}

export interface SuburbAckState {
  acknowledged: boolean;
  acknowledgedAt: string; // ISO timestamp
}

export interface SuburbValuationBand {
  label: string;
  minZar: number | null;
  maxZar: number | null;
  suburbCount: number;
  propertyCount: number;
  sharePct: number;
}

export interface SuburbSummaryKpis {
  totalSuburbs: number;
  valuedSuburbs: number;
  totalResidentialProperties: number;
  metroMedianValueZar: number | null;
  metroMeanValueZar: number | null;
  metroMedianZarPerSqm: number | null;
  metroMedianValueChangePct: number | null;
  p25ValueZar: number | null;
  p50ValueZar: number | null;
  p75ValueZar: number | null;
  p90ValueZar: number | null;
}

export interface SuburbProvenanceMeta {
  badge: string;
  source: string;
  termsUrl: string;
  commercialClearanceApproved: boolean;
}

export interface SuburbSummaryResponse {
  kpis: SuburbSummaryKpis;
  valuationBands: SuburbValuationBand[];
  topByMedianValue: SuburbListItem[];
  topMovers: SuburbListItem[];
  bottomMovers: SuburbListItem[];
  topByZarPerSqm: SuburbListItem[];
  provenance: SuburbProvenanceMeta;
  lastUpdated: string;
}

export type SuburbChoroplethMetric =
  | 'medianValueZar'
  | 'zarPerSqm'
  | 'propertyCount'
  | 'valueChangePct';

export interface SuburbChoroplethResponse {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    properties: {
      suburb: string;
      metric: SuburbChoroplethMetric;
      value: number | null;
      medianValueZar?: number | null;
      zarPerSqm?: number | null;
      propertyCount?: number;
      valueChangePct?: number | null;
      provenanceBadge: string | null;
    };
    geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
  }>;
  metric: SuburbChoroplethMetric;
  matched: number;
  unmatched: number;
  source: string;
  lastUpdated: string;
}