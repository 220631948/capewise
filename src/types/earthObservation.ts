/**
 * ============================================================
 * FILE: src/types/earthObservation.ts
 * PURPOSE:   Contracts for validated Earth Observation STAC queries and results.
 * RESPONSIBILITIES:   - Define NDVI query, scene, provenance, and tile response shapes.
 * ARCHITECTURE ROLE:  Shared boundary between the STAC service and Express route handlers.
 * KEY ELEMENTS:       - NdviQueryInput, NormalizedStacScene, EarthObservationProvenance
 * DEPENDENCIES:       - None.
 * DATA FLOW:  Input: HTTP query parameters and STAC scene metadata. Output: typed EO results.
 * CHANGE NOTES:  - Expressions are normalized to one canonical NDVI formula.
 * AI AGENT NOTES:  - Coordinates remain EPSG:4326 [longitude, latitude].
 * ============================================================
 */

export type Bbox = [number, number, number, number];

export type EarthObservationProvider =
  | 'Element84 Earth Search'
  | 'Microsoft Planetary Computer';

export interface NdviQueryInput {
  bbox: Bbox;
  date: string;
  maxCloudCover: number;
  expression: '(B08-B04)/(B08+B04)';
}

export interface EarthObservationProvenance {
  evidenceTier: 1;
  provider: EarthObservationProvider;
  collection: 'sentinel-2-l2a';
  attribution: string;
  retrievedAt: string;
  sceneId: string;
  acquisitionDate: string;
  itemUrl?: string;
  assetUrls: {
    red?: string;
    nir?: string;
  };
}

export interface NormalizedStacScene {
  id: string;
  acquisitionDate: string;
  cloudCoverPercent: number;
  bbox?: Bbox;
  itemUrl?: string;
  assets: {
    red?: string;
    nir?: string;
    visual?: string;
  };
  provenance: EarthObservationProvenance;
}

export interface TileUnavailableResponse {
  code: 'TITILER_UNAVAILABLE' | 'TITILER_ERROR' | 'TITILER_TIMEOUT';
  message: string;
  available: false;
  provenance: {
    evidenceTier: 1;
    provider: EarthObservationProvider;
  };
}
