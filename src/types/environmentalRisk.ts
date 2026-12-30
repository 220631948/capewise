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

export interface EnvironmentalRiskPreviewProvenance {
  source: 'NASA FIRMS';
  evidenceTier: 'Tier 1';
  attribution: string;
  queriedAt: string;
  queryWindowHours: number;
}

export interface EnvironmentalRiskResult {
  parcelSg26: string;
  wildfireRiskScore: number | null;
  riskTier: 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME' | 'UNAVAILABLE';
  nearestFireDistanceMeters: number | null;
  activeFiresWithin10km: number | null;
  historicalFiresWithin5km: number | null;
  activeHotspots: FirmsHotspot[];
  wuiDistanceMeters: null;
  /** Explicit WUI boundary measurement status when distance is not measured */
  wuiBoundaryStatus?: 'unavailable' | 'available';
  dataAvailability: EnvironmentalDataAvailability;
  unavailableReason?: 'timeout' | 'upstream_error' | 'invalid_response';
  provenance: EnvironmentalRiskProvenance;
}

/**
 * Bounded headline wildfire payload returned to unauthenticated guest preview
 * callers. Omits raw hotspot records, exact distances, raw fire counts, numeric
 * score, and internal upstream endpoint URLs.
 */
export interface EnvironmentalRiskPreviewResult {
  parcelSg26: string;
  riskTier: EnvironmentalRiskResult['riskTier'];
  wuiBoundaryStatus: 'unavailable' | 'available';
  dataAvailability: EnvironmentalDataAvailability;
  unavailableReason?: EnvironmentalRiskResult['unavailableReason'];
  provenance: EnvironmentalRiskPreviewProvenance;
  previewMode: true;
}
