/**
 * ============================================================
 * FILE: src/services/urban/AccessibilityScorecardService.ts
 * PURPOSE:   Computes bounded, network-backed 15-minute accessibility
 *   scorecards without fabricating contours when routing is unavailable.
 * RESPONSIBILITIES:   - Validate EPSG:4326 origins
 *   - Bound provider execution by timeout
 *   - Validate returned Polygon GeoJSON
 *   - Count amenity categories in one batch pass
 * ARCHITECTURE ROLE:  Domain service for FEAT-URB-001 and its HTTP adapter.
 * KEY ELEMENTS:       - AccessibilityScorecardService
 *   - DeterministicNetworkProviderAdapter
 *   - countAmenitiesWithinContour
 * DEPENDENCIES:       - Turf point/booleanPointInPolygon
 *   - existing spatial validation and OsmTransportProvider contracts
 * DATA FLOW:  Input: parcel origin, optional amenity points, network provider.
 *   Output: explicit available/unavailable scorecard.
 * CHANGE NOTES:  - The default provider is deterministic and unavailable.
 *   - Provider results are restricted to 5/10/15 minute contours.
 * AI AGENT NOTES:  - Never downgrade provider unavailability into radial/Tier-0 data.
 *   - Reject Null Island and out-of-range coordinates before provider calls.
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { point } from '@turf/helpers';
import type { OsmTransportProvider } from '../geospatialProviders/OsmTransportProvider';
import { validateAndSanitizeFeature, ValidationError } from '../spatial-validation.service';
import { LocalAmenityCatalog } from './LocalAmenityCatalog';
import { DEFAULT_WESTERN_CAPE_NETWORK_VERSION } from './ValhallaNetworkProvider';
import {
  isValidWgs84Coord,
  nullIslandGuard,
  type Wgs84Coord
} from '../../types/spatial';
import type {
  AccessibilityAmenity,
  AccessibilityAmenityCounts,
  AccessibilityMinutes,
  AccessibilityNetworkProvider,
  AccessibilityNetworkRequest,
  AccessibilityScorecard,
  NetworkContourResult,
  NetworkContourSet
} from '../../types/accessibilityScorecard';

const MINUTES: readonly AccessibilityMinutes[] = [5, 10, 15];
export const DEFAULT_ACCESSIBILITY_ROUTING_TIMEOUT_MS = 2500;
export const DEFAULT_TIMEOUT_MS = DEFAULT_ACCESSIBILITY_ROUTING_TIMEOUT_MS;
const DEFAULT_NETWORK_VERSION = DEFAULT_WESTERN_CAPE_NETWORK_VERSION;

export class UpstreamContourError extends Error {
  public readonly code: string;

  public constructor(message: string, code = 'invalid-contour', options?: ErrorOptions) {
    super(message, options);
    this.name = 'UpstreamContourError';
    this.code = code;
  }
}

export { UpstreamContourError as UpstreamRoutingError };

export interface RoutingTimeoutEvent {
  timeoutMs: number;
  networkVersion: string;
  reason: string;
  timestampMs: number;
}

export class DeterministicNetworkProviderAdapter implements AccessibilityNetworkProvider {
  public constructor(
    private readonly provider?: AccessibilityNetworkProvider,
    private readonly timeoutMs: number = DEFAULT_TIMEOUT_MS,
    private readonly networkVersion: string = DEFAULT_NETWORK_VERSION,
    private readonly onRoutingTimeout?: (event: RoutingTimeoutEvent) => void
  ) {}

  public async getContours(request: AccessibilityNetworkRequest): Promise<NetworkContourResult> {
    if (!this.provider) {
      return {
        status: 'unavailable',
        reason: 'Network routing provider is unavailable; no network contour was generated.',
        networkVersion: this.networkVersion
      };
    }

    const boundedRequest = { ...request, timeoutMs: Math.min(request.timeoutMs, this.timeoutMs) };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        this.provider.getContours(boundedRequest),
        new Promise<NetworkContourResult>((resolve) => {
          timer = setTimeout(() => {
            console.warn('[ACCESSIBILITY_ROUTING] Pedestrian routing provider timed out.', {
              provider: 'adapter',
              timeoutMs: boundedRequest.timeoutMs,
              networkVersion: this.networkVersion
            });
            resolve({
              status: 'timeout',
              reason: `Network routing exceeded the ${boundedRequest.timeoutMs}ms bound.`,
              networkVersion: this.networkVersion
            });
          }, boundedRequest.timeoutMs);
        })
      ]);
      if (result.status === 'timeout') {
        try {
          this.onRoutingTimeout?.({
            timeoutMs: boundedRequest.timeoutMs,
            networkVersion: result.networkVersion ?? this.networkVersion,
            reason: result.reason,
            timestampMs: Date.now()
          });
        } catch {
          // Telemetry callbacks must never break routing responses.
        }
      }
      return result;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

export interface AccessibilityScorecardOptions {
  networkProvider?: AccessibilityNetworkProvider;
  timeoutMs?: number;
  transportProvider?: OsmTransportProvider;
  amenityCatalog?: LocalAmenityCatalog;
  networkVersion?: string;
  onRoutingTimeout?: (event: RoutingTimeoutEvent) => void;
}

export type AccessibilityScorecardRunner = Pick<AccessibilityScorecardService, 'computeScorecard'>;

export class AccessibilityScorecardService {
  private readonly networkProvider: AccessibilityNetworkProvider;
  private readonly timeoutMs: number;
  private readonly amenityCatalog: LocalAmenityCatalog;
  private readonly networkVersion: string;

  public constructor(options: AccessibilityScorecardOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.networkVersion = options.networkVersion?.trim() || DEFAULT_NETWORK_VERSION;
    this.networkProvider = new DeterministicNetworkProviderAdapter(
      options.networkProvider,
      this.timeoutMs,
      this.networkVersion,
      options.onRoutingTimeout
    );
    this.amenityCatalog =
      options.amenityCatalog ??
      new LocalAmenityCatalog({ transportProvider: options.transportProvider });
  }

  public getNetworkVersion(): string {
    return this.networkVersion;
  }

  public async scoreFromContours(
    parcelSg26: string,
    rawContours: NetworkContourSet,
    amenities?: readonly AccessibilityAmenity[]
  ): Promise<AccessibilityScorecard> {
    if (!parcelSg26 || typeof parcelSg26 !== 'string') {
      throw new ValidationError('parcelSg26 is required.', 'invalid-parcel');
    }

    const contours = validateContourSet(rawContours);
    const resolvedAmenities =
      amenities !== undefined
        ? amenities
        : await this.amenityCatalog.queryByContour(contours.minutes15);
    const counts = countAmenitiesWithinContour(resolvedAmenities, contours.minutes15);
    const total = Object.values(counts).reduce((sum, count) => sum + (count ?? 0), 0);

    return {
      parcelSg26,
      status: 'available',
      walkScore15Min: Math.min(100, total * 10),
      transitScore15Min: Math.min(
        100,
        counts.mycitiBusStops * 20 + counts.railStations * 30
      ),
      amenitiesWithin15MinWalk: counts,
      isochroneContours: contours,
      provenance: {
        networkVersion: contours.networkVersion,
        evidenceTier: 'Tier 0'
      }
    };
  }

  public async computeScorecard(
    parcelSg26: string,
    origin: Wgs84Coord,
    amenities?: readonly AccessibilityAmenity[]
  ): Promise<AccessibilityScorecard> {
    validateOrigin(origin);
    if (!parcelSg26 || typeof parcelSg26 !== 'string') {
      throw new ValidationError('parcelSg26 is required.', 'invalid-parcel');
    }

    const result = await this.networkProvider.getContours({
      origin,
      minutes: MINUTES,
      mode: 'walking',
      timeoutMs: this.timeoutMs
    });

    if (result.status !== 'available') {
      return {
        parcelSg26,
        status: result.status,
        walkScore15Min: null,
        transitScore15Min: null,
        amenitiesWithin15MinWalk: emptyAmenityCounts(),
        isochroneContours: null,
        provenance: {
          networkVersion: result.networkVersion ?? this.networkVersion,
          evidenceTier: 'unavailable'
        },
        unavailableReason: result.reason
      };
    }

    return this.scoreFromContours(parcelSg26, result.contours, amenities);
  }
}

export function validateOrigin(origin: Wgs84Coord): void {
  if (!Array.isArray(origin) || origin.length !== 2 || !isValidWgs84Coord(origin)) {
    throw new ValidationError(
      'origin must be a finite EPSG:4326 [longitude, latitude] coordinate.',
      'invalid-coordinate'
    );
  }
  try {
    nullIslandGuard(origin);
  } catch {
    throw new ValidationError('Null-Island coordinates [0,0] are not valid.', 'null-island');
  }
}

export function countAmenitiesWithinContour(
  amenities: readonly AccessibilityAmenity[],
  contour: GeoJSON.Feature<GeoJSON.Polygon>
): AccessibilityAmenityCounts {
  const counts = emptyAmenityCounts();
  for (const amenity of amenities) {
    if (!isAmenityPoint(amenity)) continue;
    if (booleanPointInPolygon(point(amenity.geometry.geometry.coordinates), contour)) {
      switch (amenity.category) {
        case 'schools':
          counts.schools += 1;
          break;
        case 'healthcare':
          counts.healthcare += 1;
          break;
        case 'groceryRetail':
          counts.groceryRetail += 1;
          break;
        case 'publicParks':
          counts.publicParks += 1;
          break;
        case 'mycitiBusStops':
          counts.mycitiBusStops += 1;
          break;
        case 'railStations':
          counts.railStations += 1;
          break;
        case 'universityCampuses':
          counts.universityCampuses = (counts.universityCampuses ?? 0) + 1;
          break;
      }
    }
  }
  return counts;
}

const VALID_AMENITY_CATEGORIES: ReadonlySet<string> = new Set([
  'schools',
  'healthcare',
  'groceryRetail',
  'publicParks',
  'mycitiBusStops',
  'railStations',
  'universityCampuses'
]);

function emptyAmenityCounts(): AccessibilityAmenityCounts {
  return {
    schools: 0,
    healthcare: 0,
    groceryRetail: 0,
    publicParks: 0,
    mycitiBusStops: 0,
    railStations: 0
  };
}

function isAmenityPoint(amenity: AccessibilityAmenity): boolean {
  return Boolean(
    amenity &&
      typeof amenity.id === 'string' &&
      VALID_AMENITY_CATEGORIES.has(amenity.category) &&
      amenity.geometry?.type === 'Feature' &&
      amenity.geometry.geometry?.type === 'Point'
  );
}

function validateContourSet(contours: NetworkContourSet): NetworkContourSet {
  const fields: Array<keyof Omit<NetworkContourSet, 'networkVersion'>> = [
    'minutes5',
    'minutes10',
    'minutes15'
  ];
  for (const field of fields) {
    const feature = contours[field];
    if (!feature || feature.type !== 'Feature' || feature.geometry?.type !== 'Polygon') {
      throw new UpstreamContourError(`${field} must be a GeoJSON Polygon Feature.`, 'invalid-contour');
    }
    try {
      validateAndSanitizeFeature(feature as unknown as Parameters<typeof validateAndSanitizeFeature>[0]);
    } catch (error) {
      const detail = error instanceof Error ? error.message : `${field} contains invalid GeoJSON.`;
      throw new UpstreamContourError(detail, 'invalid-contour', { cause: error });
    }
  }
  if (!contours.networkVersion) {
    throw new UpstreamContourError('networkVersion is required.', 'invalid-network-version');
  }
  return contours;
}
