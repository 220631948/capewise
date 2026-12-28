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

export type EnvironmentalDataAvailability = 'available' | 'unavailable';

export type WildfireFuelLoadClass = 'LOW' | 'MODERATE' | 'HIGH' | 'VERY_HIGH';
export type WildfireWindExposureTier = 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME';

export interface BiophysicalSourceAvailability {
  status: 'available' | 'unavailable';
  sourceId: string;
  attribution: string;
  unavailableReason?: 'timeout' | 'upstream_error' | 'invalid_response' | 'disabled';
}

export interface BiophysicalWildfireFactors {
  fuelLoadClass: WildfireFuelLoadClass | null;
  vegetationType?: string;
  windSpeedKmh: number | null;
  windDirectionDegrees: number | null;
  windGustsKmh: number | null;
  windExposureTier: WildfireWindExposureTier | null;
  windBlowingTowardParcel?: boolean;
  availability: {
    sanbiWui: BiophysicalSourceAvailability;
    openMeteoWind: BiophysicalSourceAvailability;
  };
}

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

export interface EnvironmentalRiskResult {
  parcelSg26: string;
  wildfireRiskScore: number | null;
  riskTier: 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME' | 'UNAVAILABLE';
  nearestFireDistanceMeters: number | null;
  activeFiresWithin10km: number | null;
  historicalFiresWithin5km: number | null;
  activeHotspots: FirmsHotspot[];
  wuiDistanceMeters: number | null;
  biophysicalFactors?: BiophysicalWildfireFactors;
  dataAvailability: EnvironmentalDataAvailability;
  unavailableReason?: 'timeout' | 'upstream_error' | 'invalid_response';
  provenance: EnvironmentalRiskProvenance;
}
