/**
 * ============================================================
 * FILE: src/types/environmental.ts
 * PURPOSE:
 *   Phase 3 Environmental + AI intelligence domain contracts.
 *   Defines solar, air-quality, and Gemini Area Summary schemas
 *   with EPSG:4326 invariants, Tier 0/1/2 evidence governance,
 *   and explicit unavailable states. Single source of truth.
 *
 * RESPONSIBILITIES:
 *   - Solar potential result + unavailable typing
 *   - Dual-source air-quality (Open-Meteo current modelled + OpenAQ measured + CoCT historical)
 *   - Area Summary evidence packet + Facts vs Interpretation split
 *   - Server-derive evidence pack contracts (references in, pack out)
 *   - Citation validation + cache/quota contracts
 *
 * ARCHITECTURE ROLE:
 *   Shared by Express routes, agent-core tools, dossier assembler,
 *   and Environmental tab UI. Import here, never re-declare in
 *   components. Extends spatial.ts without duplicating it.
 *
 * KEY ELEMENTS:
 *   - SolarPotentialResult, SolarUnavailable, SolarProvenance
 *   - AirQualityResult, CoctPm10Station, OpenMeteoAirObservation, OpenAqStationReading
 *   - AreaSummaryEvidencePacket, AreaSummaryResult, EvidenceRow
 *   - AreaSummaryRequest (server-derive), AreaSummaryCacheDoc, TenantQuotaDoc
 *   - DemographicsWardRecord, SolarCoverageBoundary
 *   - CitationValidator types: ValidatedSummary, CitationValidationError
 *
 * DEPENDENCIES:
 *   - ./spatial (Wgs84Coord, ValuationMatrixResult for full-matrix pass)
 *   - No runtime deps (pure types + guards)
 *
 * DATA FLOW:
 *   Input:
 *     WGS84 [lon,lat] centroid + buffer radius, dossier evidence
 *   Output:
 *     Typed results with Tier badges, provenance, evidence table rows
 *
 * CHANGE NOTES:
 *   - Solar 503 unavailable is distinct from Tier-0 heuristic fallback
 *   - CoCT PM10 is historical context only, Open-Meteo is current modelled
 *   - OpenAQ measured stations merged when within threshold (badge: measured vs modelled)
 *   - Area Summary Facts vs Interpretation split enforced by types
 *   - Server-derive evidence pack: client sends references, server builds pack
 *   - Citation validator cross-checks evidenceIds against pack evidence
 *   - Cache TTLs per evidence class; tenant quotas tracked separately
 *
 * AI AGENT NOTES:
 *   - Never hardcode CoCT rates here; reference ValuationMatrixResult
 *   - Null Island [0,0] must be rejected before constructing requests
 *   - OSM verbatim strings stay typed as untrusted, sanitise at prompt
 *   - Solar 503 unavailable is distinct from Tier-0 heuristic fallback
 *   - CoCT PM10 is historical context only, Open-Meteo is current
 *   - Area Summary Facts vs Interpretation split enforced by types
 * ============================================================
 */
import type { Wgs84Coord, ValuationMatrixResult } from './spatial';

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

export interface UntrustedOsmText {
  value: string;
  untrusted: true;
}

/**
 * Server-derive evidence pack request (client sends references, server builds pack).
 * Eliminates client-authored evidence laundering surface.
 */
export interface AreaSummaryRequest {
  center: Wgs84Coord;                    // parcel/geometry centroid [lon,lat] EPSG:4326
  erfNumber?: string;                    // optional CoCT erf identifier
  parcelRef?: string;                    // alternative parcel identifier
  include?: ('parcel' | 'zoning' | 'osm' | 'environmental' | 'valuation' | 'demographics')[];
}

/**
 * Server-derive evidence pack response (canonical pack for Gemini + cache).
 */
export interface AreaSummaryEvidencePacket {
  parcel: Record<string, unknown>;
  zoning: Record<string, unknown>;
  spatialAnalysis: Record<string, unknown>;
  osm: { amenities: unknown[]; notes: UntrustedOsmText[] };
  environmental: { solar: SolarPotentialResult | SolarUnavailable | null; airQuality: AirQualityResult | null };
  valuation: ValuationMatrixResult;
  demographics: DemographicsWardRecord | null;
  evidence: Array<{ id: string; tier: EvidenceTier; source: string }>;
  evidenceHash: string;
}

/**
 * Demographics ward record from StatsSA Census (Tier-1, source 'stats-sa-census').
 * Only summary fuel — no dedicated UI section this phase.
 */
export interface DemographicsWardRecord {
  wardCode: string;
  wardName: string;
  population: number;
  populationDensityPerKm2: number;
  averageHouseholdSize: number;
  medianAge?: number;
  employmentRate?: number;
  censusYear: number;
  attribution: string;        // 'StatsSA Census 2022'
  role: 'summary-fuel';
  unavailable?: string;       // set when ward data unavailable
}

/**
 * Solar coverage boundary for pilot bake (PMTiles extent + validity).
 */
export interface SolarCoverageBoundary {
  extentPolygon: GeoJSON.Polygon;     // GeoJSON polygon of baked coverage
  bakedAt: string;                    // ISO 8601 timestamp
  validUntil: string;                 // ISO 8601 (typically bakedAt + 25 days per ToS)
  tileScheme: 'PMTiles' | 'XYZ';
  sourceProvider: 'google-solar-dataLayers';
  attribution: string;
}

/**
 * Per-evidence-class TTL constants (milliseconds).
 * Used by Firestore cache invalidation and quota tracking.
 */
export const EVIDENCE_CLASS_TTL_MS = {
  solar: 30 * 24 * 60 * 60 * 1000,           // 30 days (static geometry)
  zoning: 30 * 24 * 60 * 60 * 1000,          // 30 days (quarterly cadence)
  osm: 24 * 60 * 60 * 1000,                  // 24 hours (daily drift)
  environmental: 30 * 60 * 1000,             // 30 minutes (AQ minute-scale, solar static)
  valuation: 365 * 24 * 60 * 60 * 1000,      // fiscal year (CoCT annual)
  demographics: 365 * 24 * 60 * 60 * 1000,   // census year (immutable)
} as const;

/**
 * Firestore cache document shape (tenant-scoped per (tenantId, parcelRef)).
 */
export interface AreaSummaryCacheDoc {
  tenantId: string;
  parcelRef: string;
  evidenceHash: string;              // SHA-256 of canonical pack
  evidencePacket: AreaSummaryEvidencePacket;
  summary: AreaSummaryResult;
  createdAt: string;                 // ISO 8601
  classFreshness: Record<string, string>; // per-class ISO timestamps
  accessCount: number;
}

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
  updatedAt: string;                 // ISO 8601
}

export interface EvidenceRow {
  claim: string;
  tier: EvidenceTier;
  sourceId: string | null;
  tag: string;
}

export interface AreaSummaryResult {
  facts: string;
  interpretation: string;
  unavailable: string[];
  evidenceTable: EvidenceRow[];
  evidenceHash: string;
  model: string;
  generatedAt: string;
  badges: Array<'partial' | 'budget-limited' | 'general-knowledge'>;
}

/**
 * Citation validator result: either valid or rejected with quarantine details.
 */
export interface ValidatedSummary {
  valid: true;
  facts: string;
  interpretation: string;
  unavailable: string[];
  evidenceTable: EvidenceRow[];
}

export interface CitationValidationError {
  valid: false;
  error: 'unknown-evidence-id' | 'malformed-evidence-table' | 'schema-violation';
  offendingRow?: EvidenceRow;
  message: string;
  retryPrompt?: string;              // one corrective retry prompt for Gemini
}

export type CitationValidationResult = ValidatedSummary | CitationValidationError;

export const isNullIsland = (c: Wgs84Coord): boolean =>
  Math.abs(c[0]) < 0.001 && Math.abs(c[1]) < 0.001;

export const assertWgs84 = (c: Wgs84Coord): void => {
  if (isNullIsland(c)) throw new Error('SpatialThresholdFailure: Null-Island [0,0] rejected.');
  if (c[0] < -180 || c[0] > 180 || c[1] < -90 || c[1] > 90)
    throw new Error(`SpatialBoundaryFailure: [${c[0]},${c[1]}] out of range.`);
};