/**
 * ============================================================
 * FILE: src/types/environmentalRisk.ts
 * PURPOSE:
 *   Shared contracts for the PBI-052 wildfire exposure query and
 *   deterministic environmental risk aggregation.
 *
 * RESPONSIBILITIES:
 *   - Define EPSG:4326 parcel query input.
 *   - Define FIRMS evidence, availability, provenance, and risk output.
 *
 * ARCHITECTURE ROLE:
 *   Type boundary between the environmental service, Express route, and tests.
 *
 * KEY ELEMENTS:
 *   - EnvironmentalRiskQuery
 *   - EnvironmentalRiskResult
 *   - FirmsHotspot
 *
 * DEPENDENCIES:
 *   - No runtime dependencies.
 *
 * DATA FLOW:
 *   Input: parcel identity and WGS84 [longitude, latitude].
 *   Output: bounded FIRMS evidence and a reproducible wildfire score.
 *
 * CHANGE NOTES:
 *   - Upstream unavailability is represented explicitly rather than as empty fire data.
 *
 * AI AGENT NOTES:
 *   - Coordinates are always [longitude, latitude] in EPSG:4326.
 *   - Tier-1 provenance describes source attribution, not professional certification.
 * ============================================================
 */

import type { NvffaFirebreakAssessment } from '@/services/environmental/nvffaFirebreakEvaluator';

export type EnvironmentalDataAvailability = 'available' | 'unavailable';
export type PerilCoverageStatus = 'AVAILABLE' | 'UNKNOWN_COVERAGE';

export interface EnvironmentalRiskQuery {
  parcelSg26: string;
  coordinates: [number, number];
}

export interface FirmsHotspot {
  id: string;
  coordinates: [number, number];
  confidence?: string;
  brightnessKelvin?: number;
  acquisitionDate: string;
  satellite?: string;
}

export interface EnvironmentalRiskProvenance {
  source: 'NASA FIRMS';
  evidenceTier: 'Tier 1';
  attribution: string;
  queriedAt: string;
  queryWindowHours: number;
  endpoint: string;
}

export interface WildfireFireStationTelemetry {
  status: EnvironmentalDataAvailability;
  coverageStatus: PerilCoverageStatus;
  name: string | null;
  distanceMeters: number | null;
  source: string;
  retrievedAt: string;
  unavailableReason: string | null;
}

export interface WildfireWeatherTelemetry {
  status: EnvironmentalDataAvailability;
  coverageStatus: PerilCoverageStatus;
  temperatureC: number | null;
  relativeHumidityPercent: number | null;
  windSpeedKmh: number | null;
  windGustsKmh: number | null;
  conditionDescription: string | null;
  fireWeatherSeverity: 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME' | 'UNKNOWN_COVERAGE';
  attribution: string;
  observedAt: string | null;
  unavailableReason: string | null;
}

export interface WildfireVegetationTelemetry {
  status: EnvironmentalDataAvailability;
  coverageStatus: PerilCoverageStatus;
  sceneId: string | null;
  acquisitionDate: string | null;
  cloudCoverPercent: number | null;
  attribution: string;
  retrievedAt: string;
  unavailableReason: string | null;
}

export interface WildfireFactorProvenance {
  factor:
    | 'firms_hotspots'
    | 'wui_boundary'
    | 'nearest_fire_station'
    | 'fire_weather'
    | 'vegetation_ndvi';
  status: EnvironmentalDataAvailability;
  coverageStatus: PerilCoverageStatus;
  source: string;
  attribution: string;
  queriedAt: string;
  unavailableReason: string | null;
}

export interface EnvironmentalRiskResult {
  parcelSg26: string;
  wildfireRiskScore: number | null;
  riskTier: 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME' | 'UNAVAILABLE';
  nearestFireDistanceMeters: number | null;
  activeFiresWithin10km: number | null;
  historicalFiresWithin5km: number | null;
  activeHotspots: FirmsHotspot[];
  /** Measured geodesic distance in meters to WCG Biodiversity Network WUI edge, or null when unavailable */
  wuiDistanceMeters: number | null;
  /** Explicit WUI boundary measurement status */
  wuiBoundaryStatus?: 'unavailable' | 'available';
  /** Fail-closed WUI coverage status */
  wuiCoverageStatus?: PerilCoverageStatus;
  wuiUnavailableReason?: string | null;
  nearestFireStation?: WildfireFireStationTelemetry;
  fireWeather?: WildfireWeatherTelemetry;
  vegetationFuel?: WildfireVegetationTelemetry;
  nvffaObligations?: NvffaFirebreakAssessment;
  factorProvenance?: WildfireFactorProvenance[];
  dataAvailability: EnvironmentalDataAvailability;
  unavailableReason?: 'timeout' | 'upstream_error' | 'invalid_response';
  provenance: EnvironmentalRiskProvenance;
}
