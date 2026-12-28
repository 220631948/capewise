/**
 * ============================================================
 * FILE: src/types/environmental.ts
 * PURPOSE:
 *   Phase 3 Environmental domain contracts for solar potential and
 *   air-quality analysis. Defines solar, air-quality, and coverage-
 *   boundary schemas with EPSG:4326 invariants, Tier 0/1/2 evidence
 *   governance, and explicit unavailable states. (Gemini Area
 *   Summary contracts live in ./areaSummary.)
 *
 * RESPONSIBILITIES:
 *   - Solar potential result + unavailable typing + coverage boundary
 *   - Dual-source air-quality (Open-Meteo current modelled + OpenAQ measured + CoCT historical)
 *   - Per-evidence-class cache TTLs + per-tenant quota counters
 *   - WGS84 guards (Null Island rejection, range bounds)
 *
 * ARCHITECTURE ROLE:
 *   Shared by Express routes, agent-core tools, dossier assembler,
 *   and Environmental tab UI. Import here, never re-declare in
 *   components. Extends spatial.ts without duplicating it.
 *
 * KEY ELEMENTS:
 *   - SolarPotentialResult, SolarUnavailable, SolarCoverageBoundary
 *   - AirQualityResult, CoctPm10Station, OpenMeteoAirObservation, OpenAqStationReading
 *   - EVIDENCE_CLASS_TTL_MS, TenantQuotaDoc
 *   - EvidenceTier, TierBadge
 *   - isNullIsland, assertWgs84 guards
 *
 * DEPENDENCIES:
 *   - ./spatial (Wgs84Coord)
 *   - No runtime deps (pure types + guards)
 *
 * DATA FLOW:
 *   Input:
 *     WGS84 [lon,lat] centroid + buffer radius, dossier evidence
 *   Output:
 *     Typed results with Tier badges and provenance
 *
 * CHANGE NOTES:
 *   - Solar 503 unavailable is distinct from Tier-0 heuristic fallback
 *   - CoCT PM10 is historical context only, Open-Meteo is current modelled
 *   - OpenAQ measured stations merged when within threshold (badge: measured vs modelled)
 *   - Area Summary contracts split out to ./areaSummary (types split)
 *   - Cache TTLs per evidence class; tenant quotas tracked separately
 *
 * AI AGENT NOTES:
 *   - Never hardcode CoCT rates here; reference ValuationMatrixResult in ./spatial
 *   - Null Island [0,0] must be rejected before constructing requests
 *   - OSM verbatim strings live in ./areaSummary as UntrustedOsmText
 *   - Solar 503 unavailable is distinct from Tier-0 heuristic fallback
 * ============================================================
 */
import type { Wgs84Coord } from './spatial';
import {
  NULL_ISLAND_EPSILON_1E3,
  isNullIsland as isNullIslandGuard,
  assertValidLngLat as assertValidLngLatGuard,
} from '../utils/coordinateGuards';

export type EvidenceTier = 0 | 1 | 2;

export interface TierBadge {
  tier: EvidenceTier;
  label: 'computed' | 'open-data' | 'osm' | 'ai-interpretation' | 'unavailable' | 'measured';
  source: string;
}

export interface SolarPotentialResult {
  status: 'available' | 'fallback-heuristic' | 'unavailable';
  center: Wgs84Coord;
  maxArrayPanelsCount: number | null;
  maxArrayAreaMeters2: number | null;
  maxSunshineHoursPerYear: number | null;
  estimatedKw: number | null;
  estimatedMwhPerYear: number | null;
  provenance: {
    provider: 'google-solar' | 'coct-solar-model';
    quality: 'HIGH' | 'MEDIUM' | 'LOW' | 'HEURISTIC' | 'UNAVAILABLE';
    tier: EvidenceTier;
    attribution: string;
    retrievedAt: string;
    assumptions?: string[];
  };
  evidenceBadge: TierBadge;
}

export interface SolarUnavailable {
  status: 'unavailable';
  reason: 'missing-api-key' | 'provider-404' | 'low-quality' | 'timeout' | 'quota';
  provider: string;
  message: string;
  tier: EvidenceTier;
  retrievedAt: string;
}

export interface CoctPm10Station {
  stationName: string;
  pm10UgM3: number | null;
  exceedanceCount: number | null;
  year: string;
  distanceKm: number;
  role: 'historical-context';
  attribution: string;
}

export interface OpenMeteoAirObservation {
  timestamp: string;
  usAqi: number | null;
  pm25: number | null;
  pm10: number | null;
  no2: number | null;
  o3: number | null;
  so2: number | null;
  co: number | null;
  dominantPollutant: string | null;
  role: 'current';
  attribution: string;
}

/**
 * OpenAQ measured station reading (Tier-1 evidence, source 'open-aq').
 * Only included when a station exists within threshold distance.
 */
export interface OpenAqStationReading {
  stationId: string;
  stationName: string;
  distanceKm: number;
  coordinates: Wgs84Coord;
  measuredAt: string;           // ISO 8601 timestamp
  parameters: {
    pm25?: number;
    pm10?: number;
    no2?: number;
    o3?: number;
    so2?: number;
    co?: number;
    bc?: number;                // black carbon
  };
  unit: 'µg/m³';
  attribution: string;          // 'OpenAQ measured station'
  role: 'measured';
}

/**
 * Extended air quality result merging Open-Meteo modelled + OpenAQ measured.
 */
export interface AirQualityResult {
  status: 'available' | 'partial' | 'unavailable';
  center: Wgs84Coord;
  current: OpenMeteoAirObservation | null;          // modelled (CAMS)
  measured: OpenAqStationReading | null;             // measured, when nearby
  historicalStations: CoctPm10Station[];
  evidenceBadge: TierBadge;
  retrievedAt: string;
}

/**
 * Solar coverage boundary for pilot bake (PMTiles extent + validity).
 */
export interface SolarCoverageBoundary {
  extentPolygon: GeoJSON.Polygon;     // GeoJSON polygon of baked coverage
  bakedAt: string;                    // ISO 8601 timestamp
  validUntil: string;                 // ISO 8601 (bakedAt + 30 days; Service Specific Terms §20.2 requires deletion after 30 consecutive calendar days)
  tileScheme: 'PMTiles' | 'XYZ';
  sourceProvider: 'google-solar-dataLayers';
  attribution: string;
}

/**
 * Per-evidence-class TTL constants (milliseconds).
 * Used by Firestore cache invalidation and quota tracking.
 */
export const EVIDENCE_CLASS_TTL_MS = {
  solar: 30 * 24 * 60 * 60 * 1000,           // 30 days (§20.2 bound)
  zoning: 30 * 24 * 60 * 60 * 1000,          // 30 days (quarterly cadence)
  osm: 24 * 60 * 60 * 1000,                  // 24 hours (daily drift)
  environmental: 30 * 60 * 1000,             // 30 minutes (AQ minute-scale, solar static)
  valuation: 365 * 24 * 60 * 60 * 1000,      // fiscal year (CoCT annual)
  demographics: 365 * 24 * 60 * 60 * 1000,   // census year (immutable)
} as const;

/**
 * Per-tenant daily quota counter (increments only on actual paid provider calls).
 */
export interface TenantQuotaDoc {
  tenantId: string;
  date: string;                      // 'YYYY-MM-DD'
  geminiCalls: number;               // increments only on successful Gemini call
  googleSolarCalls: number;          // buildingInsights + dataLayers
  openAqCalls: number;
  openMeteoCalls: number;
  spentCent?: number;                // integer ZAR cents spent across agent & MCP calls
  plannerTokens?: number;            // cumulative LLM planner tokens
  agentToolCalls?: number;           // billed agent tool executions
  mcpToolCalls?: number;             // billed MCP tool executions
  updatedAt: string;                 // ISO 8601
}

export const isNullIsland = (c: Wgs84Coord): boolean =>
  isNullIslandGuard(c[0], c[1], NULL_ISLAND_EPSILON_1E3);

export const assertWgs84 = (c: Wgs84Coord): void => {
  assertValidLngLatGuard(c, {
    tolerance: NULL_ISLAND_EPSILON_1E3,
    order: 'null-first',
    messages: {
      nullIsland: () => 'SpatialThresholdFailure: Null-Island [0,0] rejected.',
      nonFinite: (lng, lat) => `SpatialBoundaryFailure: [${lng},${lat}] out of range.`,
      outOfBounds: (lng, lat) => `SpatialBoundaryFailure: [${lng},${lat}] out of range.`,
    },
  });
};