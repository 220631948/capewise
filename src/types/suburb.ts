/**
 * ============================================================
 * FILE: src/types/suburb.ts
 * PURPOSE:
 *   Type definitions for the Suburb Comparison Dashboard (EXP-01).
 *   Shared contracts between the API route, services, page and components.
 *
 * RESPONSIBILITIES:
 *   - Define suburb statistics, list items, API response envelopes
 *   - Define the choropleth feature contract
 *
 * ARCHITECTURE ROLE:
 *   Central contract consumed by suburbValuationService, suburbRoutes,
 *   SuburbIndexPage, SuburbTable, and SuburbChoroplethLayer.
 *
 * KEY ELEMENTS:
 *   - SuburbListItem: one row of GET /api/suburbs
 *   - SuburbListResponse: GET /api/suburbs envelope (pagination + freshness)
 *   - SuburbChoroplethFeature: polygon + joined metrics
 *
 * DEPENDENCIES:
 *   - geojson (ambient @types/geojson)
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *   - 2026-11-11: Added response envelope and choropleth feature contracts;
 *     documented that zarPerSqm is a ratio of medians, not a median of rates.
 *
 * AI AGENT NOTES:
 *   - Keep field names stable; downstream components depend on them.
 *   - zarPerSqm = median GV2025 value ÷ median land extent. It is a ratio of
 *     two medians and must never be presented as a per-parcel R/m² median.
 *   - Coordinates are EPSG:4326 [longitude, latitude].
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
  /** Median value ÷ median land extent. A ratio of medians, not a per-parcel rate. */
  zarPerSqm: number | null;
  propertyCount: number | null;
  valueChangePct: number | null;
  provenanceBadge: string;
  geometry?: GeoJSON.Polygon;
  centroid?: [number, number];
}

export interface SuburbListResponse {
  suburbs: SuburbListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  lastUpdated: string;
  stale: boolean;
  source: string;
}

export interface SuburbChoroplethProperties {
  suburb: string;
  suburbKey: number | null;
  matched: boolean;
  medianValueZar: number | null;
  zarPerSqm: number | null;
  propertyCount: number | null;
  valueChangePct: number | null;
}

export interface SuburbChoroplethFeature {
  type: 'Feature';
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
  properties: SuburbChoroplethProperties;
}

export interface SuburbChoroplethResponse {
  type: 'FeatureCollection';
  features: SuburbChoroplethFeature[];
  matched: number;
  unmatched: number;
  lastUpdated: string;
  stale: boolean;
}

export interface SuburbAckState {
  acknowledged: boolean;
  acknowledgedAt: string; // ISO timestamp
}
