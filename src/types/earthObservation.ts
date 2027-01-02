/**
 * ============================================================
 * FILE: src/types/earthObservation.ts
 * PURPOSE:
 *   Contracts for validated Earth Observation STAC queries, tile proxies,
 *   and real Sentinel-2 COG spectral sampling results (NDVI, NDWI, NBR + SCL).
 *
 * RESPONSIBILITIES:
 *   - Define NDVI query, scene, provenance, tile unavailable, and spectral
 *     sampling shapes shared between services, routes, agent-core, and UI.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TS boundary (zero runtime imports; safe for client & server).
 *
 * KEY ELEMENTS:
 *   - NdviQueryInput, NormalizedStacScene, EarthObservationProvenance
 *   - RasterBandCalibration, SpectralIndexStats, SclQualitySummary
 *   - SpectralSampleQueryInput, SpectralSampleResult, SpectralSampleStatus
 *
 * DEPENDENCIES:
 *   - None
 *
 * DATA FLOW:
 *   Input: HTTP query parameters and STAC/COG metadata
 *   Output: typed EO contracts
 *
 * CHANGE NOTES:
 *   - Expressions are normalized to one canonical NDVI formula.
 *   - 2026-12-26 (Beyond Limits Cycle 3): Added spectral sampling contracts
 *     for real zero-cost Sentinel-2 L2A COG pixel reads (NDVI/NDWI/NBR + SCL).
 *   - 2026-12-31: Added optional degradedBands telemetry to SpectralSampleResult.
 *   - 2027-01-02: Added TITILER_TIMEOUT to TileUnavailableResponse code union.
 *
 * AI AGENT NOTES:
 *   - Coordinates remain EPSG:4326 [longitude, latitude].
 * ============================================================
 */

export type Bbox = [number, number, number, number];

export interface NdviQueryInput {
  bbox: Bbox;
  date: string;
  maxCloudCover: number;
  expression: '(B08-B04)/(B08+B04)';
}

export interface EarthObservationProvenance {
  evidenceTier: 1;
  provider: 'Element84 Earth Search';
  collection: 'sentinel-2-l2a';
  attribution: string;
  retrievedAt: string;
  sceneId: string;
  acquisitionDate: string;
  assetUrls: {
    red?: string;
    nir?: string;
    green?: string;
    swir22?: string;
    scl?: string;
  };
}

export interface NormalizedStacScene {
  id: string;
  acquisitionDate: string;
  cloudCoverPercent: number;
  bbox?: Bbox;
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
    provider: 'Element84 Earth Search';
  };
}

export interface RasterBandCalibration {
  scale?: number;
  offset?: number;
  nodata?: number;
}

export interface SpectralIndexStats {
  mean: number;
  min: number;
  max: number;
  p25: number;
  p75: number;
  validPixels: number;
}

export interface SclQualitySummary {
  totalPixels: number;
  validPixels: number;
  cloudMaskedPixels: number;
  darkShadowPixels: number;
}

export type SpectralSampleStatus =
  | 'measured'
  | 'cloud_masked'
  | 'no_clear_scene'
  | 'upstream_unavailable';

export interface SpectralSampleQueryInput {
  bbox: Bbox;
  maxCloudCover: number;
  daysLookback: number;
}

export interface SpectralSampleResult {
  status: SpectralSampleStatus;
  indexComputed: boolean;
  indexUnavailableReason?: string;
  bbox: Bbox;
  sceneId?: string;
  acquisitionDate?: string;
  cloudCoverPercent?: number;
  projEpsg?: number;
  radiometricOffsetApplied?: number;
  ndvi: SpectralIndexStats | null;
  ndwi: SpectralIndexStats | null;
  nbr: SpectralIndexStats | null;
  scl: SclQualitySummary | null;
  degradedBands?: Array<'green' | 'swir22'>;
  measuredReflectance?: {
    red: number;
    nir: number;
  } | null;
  provenance: EarthObservationProvenance;
  unavailableReason?: 'timeout' | 'upstream_error' | 'invalid_response';
}
