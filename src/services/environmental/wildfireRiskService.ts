/**
 * ============================================================
 * FILE: src/services/environmental/wildfireRiskService.ts
 * PURPOSE:
 *   Query bounded NASA FIRMS-compatible fire evidence and aggregate
 *   a deterministic wildfire proximity score for one parcel.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 coordinates and reject Null Island.
 *   - Apply timeout and response-size bounds to the FIRMS query.
 *   - Parse GeoJSON or CSV FIRMS responses without fabricating detections.
 *   - Produce explicit Tier-1 provenance and unavailable states.
 *
 * ARCHITECTURE ROLE:
 *   Environmental domain service reused by the Express route and focused tests.
 *
 * KEY ELEMENTS:
 *   - queryWildfireRisk()
 *   - aggregateWildfireRiskScore()
 *   - validateEnvironmentalCoordinates()
 *
 * DEPENDENCIES:
 *   - FirmsFireProvider attribution and existing geospatial provider patterns.
 *   - Fetch-compatible upstream transport.
 *
 * DATA FLOW:
 *   Input: parcel query, optional fetch/clock/timeout dependencies.
 *   Output: EnvironmentalRiskResult with bounded FIRMS evidence.
 *
 * CHANGE NOTES:
 *   - Defaults to the existing server-brokered FIRMS endpoint, avoiding browser secrets.
 *   - Missing or unavailable upstream data yields null score and UNAVAILABLE tier.
 *
 * AI AGENT NOTES:
 *   - Never turn an upstream failure into zero fires.
 *   - Keep all distance calculations in WGS84 geodesic space.
 * ============================================================
 */

import { FirmsFireProvider } from '@/services/geospatialProviders/FirmsFireProvider';
import {
  DEFAULT_FIRMS_TIMEOUT_MS,
  FirmsClientError,
  fetchFirmsHotspots,
  redactFirmsEndpoint,
} from './firmsClient';
import { haversineKilometersLngLat } from '@/utils/haversine';
import type {
  EnvironmentalRiskQuery,
  EnvironmentalRiskResult,
  FirmsHotspot,
} from '@/types/environmentalRisk';

const ACTIVE_WINDOW_HOURS = 72;
const ACTIVE_DAY_RANGE = Math.ceil(ACTIVE_WINDOW_HOURS / 24);
const HISTORICAL_WINDOW_YEARS = 5;
const PROXIMITY_RADIUS_KM = 10;
const HISTORICAL_RADIUS_KM = 5;
const FIRMS_ATTRIBUTION = new FirmsFireProvider().defaultAttribution;

export interface WildfireRiskDependencies {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  endpoint?: string;
  mapKey?: string;
}

export class EnvironmentalRiskInputError extends Error {
  public readonly code = 'INVALID_COORDINATES';

  public constructor(message: string) {
    super(message);
    this.name = 'EnvironmentalRiskInputError';
  }
}

export class EnvironmentalRiskUpstreamError extends Error {
  public readonly reason: 'timeout' | 'upstream_error' | 'invalid_response';

  public constructor(reason: EnvironmentalRiskUpstreamError['reason'], message: string) {
    super(message);
    this.name = 'EnvironmentalRiskUpstreamError';
    this.reason = reason;
  }
}

export function validateEnvironmentalCoordinates(coordinates: unknown): asserts coordinates is [number, number] {
  if (
    !Array.isArray(coordinates) ||
    coordinates.length !== 2 ||
    !Number.isFinite(coordinates[0]) ||
    !Number.isFinite(coordinates[1])
  ) {
    throw new EnvironmentalRiskInputError('Coordinates must be finite EPSG:4326 [longitude, latitude] values.');
  }

  const [longitude, latitude] = coordinates;
  if (Math.abs(longitude) < 0.001 && Math.abs(latitude) < 0.001) {
    throw new EnvironmentalRiskInputError('Null-Island coordinates [0, 0] are not valid parcel coordinates.');
  }
  if (longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) {
    throw new EnvironmentalRiskInputError('Coordinates are outside EPSG:4326 longitude/latitude bounds.');
  }
}

export function aggregateWildfireRiskScore(
  nearestDistanceKm: number | null,
  activeWithin10Km: number,
  historicalWithin5Km: number,
): number {
  const proximityScore = nearestDistanceKm === null
    ? 0
    : Math.max(0, Math.round((1 - nearestDistanceKm / PROXIMITY_RADIUS_KM) * 50));
  const activeScore = Math.min(30, activeWithin10Km * 10);
  const historicalScore = Math.min(20, historicalWithin5Km * 4);
  return Math.min(100, proximityScore + activeScore + historicalScore);
}

function riskTier(score: number): Exclude<EnvironmentalRiskResult['riskTier'], 'UNAVAILABLE'> {
  if (score >= 75) return 'EXTREME';
  if (score >= 50) return 'HIGH';
  if (score >= 25) return 'MODERATE';
  return 'LOW';
}

function unavailableResult(
  query: EnvironmentalRiskQuery,
  now: Date,
  endpoint: string,
  reason: EnvironmentalRiskResult['unavailableReason'],
): EnvironmentalRiskResult {
  return {
    parcelSg26: query.parcelSg26,
    wildfireRiskScore: null,
    riskTier: 'UNAVAILABLE',
    nearestFireDistanceMeters: null,
    activeFiresWithin10km: null,
    historicalFiresWithin5km: null,
    activeHotspots: [],
    wuiDistanceMeters: null,
    dataAvailability: 'unavailable',
    unavailableReason: reason,
    provenance: {
      source: 'NASA FIRMS',
      evidenceTier: 'Tier 1',
      attribution: FIRMS_ATTRIBUTION,
      queriedAt: now.toISOString(),
      queryWindowHours: ACTIVE_WINDOW_HOURS,
      endpoint,
    },
  };
}

export async function queryWildfireRisk(
  query: EnvironmentalRiskQuery,
  dependencies: WildfireRiskDependencies = {},
): Promise<EnvironmentalRiskResult> {
  validateEnvironmentalCoordinates(query.coordinates);
  if (!query.parcelSg26.trim()) {
    throw new EnvironmentalRiskInputError('parcelSg26 is required.');
  }

  const now = dependencies.now?.() ?? new Date();
  const configuredEndpoint =
    dependencies.endpoint?.trim() || process.env.FIRMS_API_URL?.trim() || undefined;
  const fallbackEndpoint =
    configuredEndpoint ?? redactFirmsEndpoint({ dayRange: ACTIVE_DAY_RANGE });
  const timeoutMs = dependencies.timeoutMs ?? DEFAULT_FIRMS_TIMEOUT_MS;

  let endpoint = fallbackEndpoint;
  let hotspots: FirmsHotspot[];
  try {
    const fetched = await fetchFirmsHotspots({
      endpoint: configuredEndpoint,
      mapKey: dependencies.mapKey,
      dayRange: ACTIVE_DAY_RANGE,
      fetchImpl: dependencies.fetchImpl,
      timeoutMs,
    });
    endpoint = fetched.endpoint;
    hotspots = fetched.detections
      .filter(
        (detection): detection is typeof detection & { acqDatetime: string } =>
          typeof detection.acqDatetime === 'string' && Number.isFinite(Date.parse(detection.acqDatetime)),
      )
      .map((detection) => ({
        id: detection.id,
        coordinates: detection.coordinates,
        confidence: detection.confidence,
        brightnessKelvin: detection.brightnessKelvin,
        acquisitionDate: detection.acqDatetime,
        satellite: detection.satellite,
      }));
  } catch (error) {
    if (error instanceof FirmsClientError) {
      const mappedReason: EnvironmentalRiskResult['unavailableReason'] =
        error.reason === 'timeout'
          ? 'timeout'
          : error.reason === 'invalid_response'
            ? 'invalid_response'
            : 'upstream_error';
      return unavailableResult(query, now, fallbackEndpoint, mappedReason);
    }
    return unavailableResult(query, now, fallbackEndpoint, 'upstream_error');
  }

  const activeSince = now.getTime() - ACTIVE_WINDOW_HOURS * 60 * 60 * 1000;
  const historicalSince = now.getTime() - HISTORICAL_WINDOW_YEARS * 365 * 24 * 60 * 60 * 1000;
  const activeHotspots = hotspots.filter((hotspot) => {
    const acquiredAt = Date.parse(hotspot.acquisitionDate);
    const distance = haversineKilometersLngLat(query.coordinates, hotspot.coordinates);
    return Number.isFinite(acquiredAt)
      && acquiredAt <= now.getTime()
      && acquiredAt >= activeSince
      && distance <= PROXIMITY_RADIUS_KM;
  });
  const historicalFiresWithin5Km = hotspots.filter((hotspot) => {
    const acquiredAt = Date.parse(hotspot.acquisitionDate);
    return Number.isFinite(acquiredAt)
      && acquiredAt < activeSince
      && acquiredAt >= historicalSince
      && haversineKilometersLngLat(query.coordinates, hotspot.coordinates) <= HISTORICAL_RADIUS_KM;
  }).length;
  const nearestDistanceKm = activeHotspots.reduce<number | null>((nearest, hotspot) => {
    const distance = haversineKilometersLngLat(query.coordinates, hotspot.coordinates);
    return nearest === null || distance < nearest ? distance : nearest;
  }, null);
  const score = aggregateWildfireRiskScore(
    nearestDistanceKm,
    activeHotspots.length,
    historicalFiresWithin5Km,
  );

  return {
    parcelSg26: query.parcelSg26,
    wildfireRiskScore: score,
    riskTier: riskTier(score),
    nearestFireDistanceMeters: nearestDistanceKm === null ? null : Math.round(nearestDistanceKm * 1000),
    activeFiresWithin10km: activeHotspots.length,
    historicalFiresWithin5km: historicalFiresWithin5Km,
    activeHotspots,
    wuiDistanceMeters: null,
    dataAvailability: 'available',
    provenance: {
      source: 'NASA FIRMS',
      evidenceTier: 'Tier 1',
      attribution: FIRMS_ATTRIBUTION,
      queriedAt: now.toISOString(),
      queryWindowHours: ACTIVE_WINDOW_HOURS,
      endpoint,
    },
  };
}
