/**
 * ============================================================
 * FILE: src/services/environmental/publicHazardScreener.ts
 * PURPOSE:
 *   Pure client-side hazard screening orchestrator for the public
 *   /hazard-screener route. Evaluates floodlines, Cape Flats shallow
 *   water-table catchments, coastal distance/setback exposure, and
 *   statutory hard blockers without requiring server auth or touching
 *   POST /api/environmental/risk.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [longitude, latitude] coordinates and reject Null Island
 *   - Evaluate promulgated flood & coastal zones via EnvironmentalHazardService
 *   - Evaluate Cape Flats shallow water-table & flood risk via evaluateFloodAndWaterTableRisk
 *   - Compute weighted flood/coastal exposure summary via calculatePropertyRisk
 *   - Evaluate statutory hard blockers via StatutoryHardBlockerService
 *   - Parse authenticated POST /api/environmental/risk responses with fail-closed UNAVAILABLE fallback
 *   - Sanitize raw section symbols to plain English ("Section ") for user-facing copy
 *
 * ARCHITECTURE ROLE:
 *   Client-runnable domain adapter consumed by src/pages/HazardScreenerPage.tsx
 *   and its unit test suite.
 *
 * KEY ELEMENTS:
 *   - evaluatePublicParcelHazards()
 *   - computeCoastalDistanceMeters()
 *   - parseWildfireRiskResponse()
 *   - buildUnavailableWildfireResult()
 *   - sanitizeSectionSymbols()
 *
 * DEPENDENCIES:
 *   - @turf/point-to-polygon-distance, @turf/helpers (modular imports only)
 *   - @/data/coctEnvironmentalHazards
 *   - @/services/riskService (calculatePropertyRisk, evaluateFloodAndWaterTableRisk)
 *   - @/services/spatial/EnvironmentalHazardService
 *   - @/services/permitwise/StatutoryHardBlockerService
 *   - @/utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input: PublicHazardParcelInput (erfNumber, suburb, sg26Code, coordinates, etc.)
 *   Output: PublicHazardScreeningSummary (flood, water-table, coastal, blockers, risk band)
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created for client-only public /hazard-screener with gated wildfire telemetry.
 *
 * AI AGENT NOTES:
 *   - Never import ClimateResilienceService.ts (contains naive WUI/coastal heuristics).
 *   - Never fabricate a low or zero wildfire score when signed out or when NASA FIRMS fails.
 *   - Always reject Null Island [0, 0] and out-of-range coordinates.
 * ============================================================
 */

import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import { point, polygon } from '@turf/helpers';
import { COCT_ENVIRONMENTAL_HAZARDS } from '@/data/coctEnvironmentalHazards';
import {
  calculatePropertyRisk,
  evaluateFloodAndWaterTableRisk,
  type FloodAndWaterTableRiskResult,
} from '@/services/riskService';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import {
  StatutoryHardBlockerService,
  type StatutoryBlockerAssessment,
  type StatutoryHardBlockerFinding,
} from '@/services/permitwise/StatutoryHardBlockerService';
import type { EnvironmentalHazardResult } from '@/types/environmentalHazard';
import type { EnvironmentalRiskResult } from '@/types/environmentalRisk';
import type { PropertyRiskResult } from '@/types/risk';
import { extractValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '@/utils/coordinateGuards';

export interface PublicHazardParcelInput {
  sg26Code?: string | null;
  erfNumber: string;
  suburb: string;
  address?: string | null;
  zoning?: string | null;
  extentM2?: number | null;
  coordinates?: [number, number] | null;
  elevationM?: number | null;
}

export type CoastalExposureBand = 'High (< 100m)' | 'Moderate (< 500m)' | 'Inland (>= 500m)' | 'Coordinates Required';

export interface PublicHazardScreeningSummary {
  parcel: {
    sg26Code: string | null;
    erfNumber: string;
    suburb: string;
    address: string;
    zoning: string | null;
    extentM2: number | null;
    coordinates: [number, number] | null;
  };
  hasValidCoordinates: boolean;
  environmentalHazard: EnvironmentalHazardResult;
  floodAndWaterTable: FloodAndWaterTableRiskResult;
  propertyRisk: PropertyRiskResult;
  distanceToCoastMeters: number | null;
  coastalExposureBand: CoastalExposureBand;
  statutoryBlockers: StatutoryBlockerAssessment;
  activeBlockers: StatutoryHardBlockerFinding[];
  activeBlockersCount: number;
  sanitizedHazardNotice: string;
}

const COASTAL_HAZARD_CATEGORIES = new Set(['COASTAL_SETBACK', 'COASTAL_PROTECTION']);

/**
 * Replaces raw section symbols with plain-English "Section " for user-facing copy.
 */
export function sanitizeSectionSymbols(text: string): string {
  return text.replace(/§\s*/g, 'Section ');
}

/**
 * Computes geodesic distance in meters from valid EPSG:4326 [lng, lat] coordinates
 * to the nearest promulgated City of Cape Town coastal setback or protection zone.
 * Returns null if coordinates are missing, invalid, or at Null Island [0, 0].
 */
export function computeCoastalDistanceMeters(
  coordinates: [number, number] | null | undefined,
  hazardResult?: EnvironmentalHazardResult
): number | null {
  const validCoords = extractValidLngLat(coordinates, NULL_ISLAND_EPSILON_1E4);
  if (!validCoords) {
    return null;
  }

  if (
    hazardResult?.hazardIntersects &&
    hazardResult.allHazards.some((h) => COASTAL_HAZARD_CATEGORIES.has(h.category))
  ) {
    return 0;
  }

  const evalPoint = point(validCoords);
  let minDistanceMeters = Infinity;

  for (const feature of COCT_ENVIRONMENTAL_HAZARDS.features) {
    if (!COASTAL_HAZARD_CATEGORIES.has(feature.properties.category)) {
      continue;
    }
    const poly = polygon(feature.geometry.coordinates);
    const dist = pointToPolygonDistance(evalPoint, poly, { units: 'meters' });
    if (Number.isFinite(dist)) {
      if (dist <= 0) {
        return 0;
      }
      if (dist < minDistanceMeters) {
        minDistanceMeters = dist;
      }
    }
  }

  return Number.isFinite(minDistanceMeters) ? Math.round(minDistanceMeters) : null;
}

export function classifyCoastalExposureBand(
  distanceToCoastMeters: number | null
): CoastalExposureBand {
  if (distanceToCoastMeters === null) {
    return 'Coordinates Required';
  }
  if (distanceToCoastMeters < 100) {
    return 'High (< 100m)';
  }
  if (distanceToCoastMeters < 500) {
    return 'Moderate (< 500m)';
  }
  return 'Inland (>= 500m)';
}

export function formatDistanceMeters(distanceMeters: number | null): string {
  if (distanceMeters === null || !Number.isFinite(distanceMeters) || distanceMeters < 0) {
    return 'Coordinates required';
  }
  if (distanceMeters === 0) {
    return '0 m (Inside mapped coastal zone)';
  }
  if (distanceMeters >= 1000) {
    return `${(distanceMeters / 1000).toFixed(2)} km`;
  }
  return `${Math.round(distanceMeters)} m`;
}

/**
 * Evaluates client-side floodline, Cape Flats shallow water-table, coastal distance,
 * weighted property risk, and statutory hard-blocker indicators for a single parcel.
 */
export function evaluatePublicParcelHazards(
  input: PublicHazardParcelInput
): PublicHazardScreeningSummary {
  const validCoords = extractValidLngLat(input.coordinates, NULL_ISLAND_EPSILON_1E4);
  const environmentalHazard = EnvironmentalHazardService.evaluateCoordinate(validCoords);
  const distanceToCoastMeters = computeCoastalDistanceMeters(validCoords, environmentalHazard);
  const coastalExposureBand = classifyCoastalExposureBand(distanceToCoastMeters);

  const isFloodZoneIntersection =
    environmentalHazard.hazardIntersects &&
    environmentalHazard.allHazards.some((h) => h.category === 'RIVERINE_FLOOD');

  const suburbOrAddress = [input.suburb, input.address].filter(Boolean).join(', ');
  const floodAndWaterTable = evaluateFloodAndWaterTableRisk(
    suburbOrAddress,
    input.elevationM ?? null,
    isFloodZoneIntersection,
    validCoords
  );

  const propertyRisk = calculatePropertyRisk(
    isFloodZoneIntersection,
    distanceToCoastMeters,
    null,
    []
  );

  const environmentalScreenerContext = validCoords
    ? EnvironmentalHazardService.toBlockerContext(environmentalHazard)
    : { verdict: 'UNKNOWN_COVERAGE' as const, hazardTypes: [] as Array<'100YR_FLOOD' | 'COASTAL_HIGH_HAZARD' | 'COASTAL_CPZ'> };

  const statutoryBlockers = StatutoryHardBlockerService.evaluate(
    input.sg26Code?.trim() || 'UNVERIFIED-PARCEL',
    {
      evidenceProvenance: 'USER_SUPPLIED_UNVERIFIED',
      subScreeners: {
        environmentalScreener: environmentalScreenerContext,
      },
    }
  );

  const activeBlockers = statutoryBlockers.findings
    .filter((finding) => finding.active)
    .map((finding) => ({
      ...finding,
      statute: sanitizeSectionSymbols(finding.statute),
      statutoryNotice: sanitizeSectionSymbols(finding.statutoryNotice),
    }));

  const activeBlockersCount =
    statutoryBlockers.fatalBlockersCount + statutoryBlockers.conditionalGatesCount;

  return {
    parcel: {
      sg26Code: input.sg26Code?.trim() || null,
      erfNumber: input.erfNumber.trim(),
      suburb: input.suburb.trim(),
      address: (input.address || '').trim() || `Erf ${input.erfNumber.trim()}, ${input.suburb.trim()}`,
      zoning: input.zoning?.trim() || null,
      extentM2:
        typeof input.extentM2 === 'number' && Number.isFinite(input.extentM2)
          ? input.extentM2
          : null,
      coordinates: validCoords,
    },
    hasValidCoordinates: validCoords !== null,
    environmentalHazard,
    floodAndWaterTable,
    propertyRisk,
    distanceToCoastMeters,
    coastalExposureBand,
    statutoryBlockers: {
      ...statutoryBlockers,
      statutoryNotices: statutoryBlockers.statutoryNotices.map(sanitizeSectionSymbols),
      advisoryDisclaimer: sanitizeSectionSymbols(statutoryBlockers.advisoryDisclaimer),
    },
    activeBlockers,
    activeBlockersCount,
    sanitizedHazardNotice: sanitizeSectionSymbols(environmentalHazard.statutoryNotice),
  };
}

const VALID_WILDFIRE_TIERS = new Set(['LOW', 'MODERATE', 'HIGH', 'EXTREME', 'UNAVAILABLE']);

/**
 * Unwraps POST /api/environmental/risk payloads ({ data: EnvironmentalRiskResult }
 * or direct EnvironmentalRiskResult). Returns null if malformed.
 */
export function parseWildfireRiskResponse(payload: unknown): EnvironmentalRiskResult | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const candidate =
    'data' in payload && payload.data && typeof payload.data === 'object'
      ? (payload.data as Record<string, unknown>)
      : (payload as Record<string, unknown>);

  if (
    typeof candidate.riskTier !== 'string' ||
    !VALID_WILDFIRE_TIERS.has(candidate.riskTier) ||
    (candidate.dataAvailability !== 'available' && candidate.dataAvailability !== 'unavailable')
  ) {
    return null;
  }

  return candidate as unknown as EnvironmentalRiskResult;
}

/**
 * Constructs a fail-closed UNAVAILABLE wildfire assessment when an authenticated
 * upstream NASA FIRMS request fails. Never fabricates a zero or low wildfire score.
 */
export function buildUnavailableWildfireResult(
  parcelSg26: string,
  reason: 'timeout' | 'upstream_error' | 'invalid_response' = 'upstream_error'
): EnvironmentalRiskResult {
  return {
    parcelSg26,
    wildfireRiskScore: null,
    riskTier: 'UNAVAILABLE',
    nearestFireDistanceMeters: null,
    activeFiresWithin10km: null,
    historicalFiresWithin5km: null,
    activeHotspots: [],
    wuiDistanceMeters: null,
    wuiBoundaryStatus: 'unavailable',
    dataAvailability: 'unavailable',
    unavailableReason: reason,
    provenance: {
      source: 'NASA FIRMS',
      evidenceTier: 'Tier 1',
      attribution: 'NASA FIRMS Near Real-Time Thermal Anomalies / Active Fire Data',
      queriedAt: new Date().toISOString(),
      queryWindowHours: 72,
      endpoint: '/api/environmental/risk',
    },
  };
}
