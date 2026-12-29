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

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointToLineDistance from '@turf/point-to-line-distance';
import polygonToLine from '@turf/polygon-to-line';
import { point } from '@turf/helpers';
import type { MultiPolygon, Polygon } from 'geojson';
import { FirmsFireProvider } from '@/services/geospatialProviders/FirmsFireProvider';
import { haversineKilometersLngLat } from '@/utils/haversine';
import type {
  EnvironmentalRiskQuery,
  EnvironmentalRiskResult,
  FirmsHotspot,
} from '@/types/environmentalRisk';

const DEFAULT_TIMEOUT_MS = 4_000;
const MAX_RESPONSE_BYTES = 1_000_000;
const ACTIVE_WINDOW_HOURS = 72;
const HISTORICAL_WINDOW_YEARS = 5;
const PROXIMITY_RADIUS_KM = 10;
const HISTORICAL_RADIUS_KM = 5;
const FIRMS_ENDPOINT = process.env.FIRMS_API_URL || '/api/context/fires';
const FIRMS_ATTRIBUTION = new FirmsFireProvider().defaultAttribution;

export interface ProtectedAreaBoundaryInput {
  siteName?: string;
  geometry: Polygon | MultiPolygon;
}

export interface WildfireRiskDependencies {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  endpoint?: string;
  protectedAreas?: readonly ProtectedAreaBoundaryInput[];
}

/**
 * Computes real WGS84 geodesic Wildland-Urban Interface (WUI) distance in meters
 * from a parcel coordinate [longitude, latitude] to the nearest CapeNature
 * fynbos or protected-area polygon boundary.
 *
 * Returns:
 * - `0` when the coordinate lies inside a protected-area polygon
 * - Rounded geodesic meters to the nearest boundary when geometries are present
 * - `null` (fail-closed) when protected-area geometries are absent or invalid
 */
export function computeWuiDistanceMeters(
  coordinates: [number, number],
  protectedAreas?: readonly ProtectedAreaBoundaryInput[] | null,
): number | null {
  validateEnvironmentalCoordinates(coordinates);
  if (!protectedAreas || protectedAreas.length === 0) {
    return null;
  }

  const targetPoint = point(coordinates);
  let nearestMeters: number | null = null;

  for (const area of protectedAreas) {
    if (!area?.geometry) continue;
    try {
      if (booleanPointInPolygon(targetPoint, area.geometry)) {
        return 0;
      }

      const boundary = polygonToLine(area.geometry);
      const lineFeatures =
        boundary.type === 'FeatureCollection' ? boundary.features : [boundary];

      for (const lineFeature of lineFeatures) {
        if (!lineFeature?.geometry) continue;
        if (lineFeature.geometry.type === 'LineString') {
          const distKm = pointToLineDistance(targetPoint, lineFeature.geometry, {
            units: 'kilometers',
          });
          if (Number.isFinite(distKm)) {
            const distMeters = Math.round(distKm * 1000);
            if (nearestMeters === null || distMeters < nearestMeters) {
              nearestMeters = distMeters;
            }
          }
        } else if (lineFeature.geometry.type === 'MultiLineString') {
          for (const lineCoords of lineFeature.geometry.coordinates) {
            const distKm = pointToLineDistance(
              targetPoint,
              { type: 'LineString', coordinates: lineCoords },
              { units: 'kilometers' },
            );
            if (Number.isFinite(distKm)) {
              const distMeters = Math.round(distKm * 1000);
              if (nearestMeters === null || distMeters < nearestMeters) {
                nearestMeters = distMeters;
              }
            }
          }
        }
      }
    } catch {
      // Skip malformed geometry and continue; if all fail, returns null (fail-closed).
    }
  }

  return nearestMeters;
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

function parseNumber(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function normalizeHotspot(raw: Record<string, unknown>, index: number): FirmsHotspot | null {
  const geometry = raw.geometry as { coordinates?: unknown } | undefined;
  const properties = (raw.properties as Record<string, unknown> | undefined) || raw;
  const coordinates = Array.isArray(geometry?.coordinates) ? geometry.coordinates : [
    properties.longitude ?? properties.lon ?? properties.lng,
    properties.latitude ?? properties.lat,
  ];
  const longitude = parseNumber(coordinates[0]);
  const latitude = parseNumber(coordinates[1]);
  const acquisitionDate = String(
    properties.acq_datetime
      ?? properties.acq_date
      ?? properties.acquisitionDate
      ?? '',
  );
  if (
    longitude === undefined ||
    latitude === undefined ||
    longitude < -180 ||
    longitude > 180 ||
    latitude < -90 ||
    latitude > 90 ||
    !acquisitionDate
  ) {
    return null;
  }

  return {
    id: String(raw.id ?? properties.id ?? `firms-${index}`),
    coordinates: [longitude, latitude],
    confidence: properties.confidence === undefined ? undefined : String(properties.confidence),
    brightnessKelvin: parseNumber(properties.brightness ?? properties.brightness_kelvin),
    acquisitionDate,
    satellite: properties.satellite === undefined ? undefined : String(properties.satellite),
  };
}

function parseCsv(text: string): FirmsHotspot[] {
  const [headerLine, ...rows] = text.trim().split(/\r?\n/);
  if (!headerLine || rows.length === 0) return [];
  const headers = headerLine.split(',').map((header) => header.trim().toLowerCase());
  return rows.map((row, index) => {
    const values = row.split(',');
    const raw = Object.fromEntries(headers.map((header, valueIndex) => [header, values[valueIndex]?.trim()]));
    return normalizeHotspot(raw, index);
  }).filter((hotspot): hotspot is FirmsHotspot => hotspot !== null);
}

async function readBoundedResponse(response: Response): Promise<string> {
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
    throw new EnvironmentalRiskUpstreamError('invalid_response', 'FIRMS response exceeded the size limit.');
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
    throw new EnvironmentalRiskUpstreamError('invalid_response', 'FIRMS response exceeded the size limit.');
  }
  return text;
}

function parseResponse(text: string, contentType: string | null): FirmsHotspot[] {
  try {
    if (contentType?.includes('json') || text.trimStart().startsWith('{')) {
      const payload = JSON.parse(text) as { features?: unknown[] };
      if (!Array.isArray(payload.features)) {
        throw new EnvironmentalRiskUpstreamError('invalid_response', 'FIRMS JSON response did not contain features.');
      }
      return payload.features
        .map((feature, index) => normalizeHotspot((feature || {}) as Record<string, unknown>, index))
        .filter((hotspot): hotspot is FirmsHotspot => hotspot !== null);
    }
    return parseCsv(text);
  } catch (error) {
    if (error instanceof EnvironmentalRiskUpstreamError) throw error;
    throw new EnvironmentalRiskUpstreamError('invalid_response', 'FIRMS response could not be parsed.');
  }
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
    wuiBoundaryStatus: 'unavailable',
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
  const endpoint = dependencies.endpoint ?? FIRMS_ENDPOINT;
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const timeoutMs = dependencies.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const signal = AbortSignal.timeout(timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(endpoint, { signal });
  } catch (error) {
    if (
      signal.aborted
      || (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
    ) {
      return unavailableResult(query, now, endpoint, 'timeout');
    }
    return unavailableResult(query, now, endpoint, 'upstream_error');
  }
  if (!response.ok) return unavailableResult(query, now, endpoint, 'upstream_error');

  let hotspots: FirmsHotspot[];
  try {
    hotspots = parseResponse(await readBoundedResponse(response), response.headers.get('content-type'));
  } catch (error) {
    if (error instanceof EnvironmentalRiskUpstreamError) {
      return unavailableResult(query, now, endpoint, error.reason);
    }
    return unavailableResult(query, now, endpoint, 'invalid_response');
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
      && acquiredAt <= now.getTime()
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

  const wuiDistanceMeters = computeWuiDistanceMeters(
    query.coordinates,
    dependencies.protectedAreas,
  );

  return {
    parcelSg26: query.parcelSg26,
    wildfireRiskScore: score,
    riskTier: riskTier(score),
    nearestFireDistanceMeters: nearestDistanceKm === null ? null : Math.round(nearestDistanceKm * 1000),
    activeFiresWithin10km: activeHotspots.length,
    historicalFiresWithin5km: historicalFiresWithin5Km,
    activeHotspots,
    wuiDistanceMeters,
    wuiBoundaryStatus: wuiDistanceMeters !== null ? 'available' : 'unavailable',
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
