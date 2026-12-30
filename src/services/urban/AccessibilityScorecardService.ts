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

import bbox from '@turf/bbox';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { point } from '@turf/helpers';
import type { OsmTransportProvider } from '../geospatialProviders/OsmTransportProvider';
import {
  DatasetAdapterService,
  type BoundingBox,
  type NormalizedPlanningFeature
} from '../planning/DatasetAdapterService';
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
  AmenityCategory,
  NetworkContourResult,
  NetworkContourSet
} from '../../types/accessibilityScorecard';

const MINUTES: readonly AccessibilityMinutes[] = [5, 10, 15];
const DEFAULT_TIMEOUT_MS = 250;
const DEFAULT_AMENITY_LOOKUP_TIMEOUT_MS = 5000;
const DEFAULT_TRANSIT_SEARCH_RADIUS_M = 1500;
const DEFAULT_NETWORK_VERSION = DEFAULT_WESTERN_CAPE_NETWORK_VERSION;
const OSM_ODBL_ATTRIBUTION = '© OpenStreetMap contributors (ODbL 1.0)';
const COCT_CIVIC_ATTRIBUTION = 'City of Cape Town Open Data Portal';

export class DeterministicNetworkProviderAdapter implements AccessibilityNetworkProvider {
  public constructor(
    private readonly provider?: AccessibilityNetworkProvider,
    private readonly timeoutMs: number = DEFAULT_TIMEOUT_MS,
    private readonly networkVersion: string = DEFAULT_NETWORK_VERSION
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
          timer = setTimeout(() => resolve({
            status: 'timeout',
            reason: `Network routing exceeded the ${boundedRequest.timeoutMs}ms bound.`,
            networkVersion: this.networkVersion
          }), boundedRequest.timeoutMs);
        })
      ]);
      return result;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

export type CivicDatasetQueryFn = (
  datasetId: string,
  queryBbox?: BoundingBox,
  limit?: number
) => Promise<NormalizedPlanningFeature[]>;

export interface AccessibilityScorecardOptions {
  networkProvider?: AccessibilityNetworkProvider;
  timeoutMs?: number;
  transportProvider?: Pick<OsmTransportProvider, 'getPropertyTransitSummary' | 'defaultAttribution'>;
  amenityCatalog?: LocalAmenityCatalog;
  civicDatasetQuery?: CivicDatasetQueryFn;
  amenityLookupTimeoutMs?: number;
  networkVersion?: string;
}

export class AccessibilityScorecardService {
  private readonly networkProvider: AccessibilityNetworkProvider;
  private readonly timeoutMs: number;
  private readonly transportProvider?: Pick<OsmTransportProvider, 'getPropertyTransitSummary' | 'defaultAttribution'>;
  private readonly amenityCatalog?: LocalAmenityCatalog;
  private readonly civicDatasetQuery: CivicDatasetQueryFn;
  private readonly amenityLookupTimeoutMs: number;
  private readonly networkVersion: string;

  public constructor(options: AccessibilityScorecardOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.networkVersion = options.networkVersion?.trim() || DEFAULT_NETWORK_VERSION;
    this.networkProvider = new DeterministicNetworkProviderAdapter(
      options.networkProvider,
      this.timeoutMs,
      this.networkVersion
    );
    this.transportProvider = options.transportProvider;
    this.amenityCatalog = options.amenityCatalog;
    this.civicDatasetQuery =
      options.civicDatasetQuery ??
      ((datasetId, queryBbox, limit) =>
        DatasetAdapterService.queryFeatures(datasetId, queryBbox, limit));
    this.amenityLookupTimeoutMs =
      options.amenityLookupTimeoutMs ?? DEFAULT_AMENITY_LOOKUP_TIMEOUT_MS;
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

    const contours = validateContourSet(result.contours);
    const resolved =
      amenities !== undefined
        ? { amenities, attributions: extractAttributions(amenities) }
        : this.amenityCatalog
          ? await (async () => {
              const catalogAmenities = await this.amenityCatalog!.queryByContour(contours.minutes15);
              return {
                amenities: catalogAmenities,
                attributions: extractAttributions(catalogAmenities)
              };
            })()
          : await this.resolveServerSideAmenities(origin, contours.minutes15);

    const counts = countAmenitiesWithinContour(resolved.amenities, contours.minutes15);
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);

    const provenance: AccessibilityScorecard['provenance'] = {
      networkVersion: contours.networkVersion,
      evidenceTier: 'Tier 0'
    };
    if (resolved.attributions.length > 0) {
      provenance.attributions = resolved.attributions;
    }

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
      provenance
    };
  }

  private async resolveServerSideAmenities(
    origin: Wgs84Coord,
    contour15Min: GeoJSON.Feature<GeoJSON.Polygon>
  ): Promise<{ amenities: AccessibilityAmenity[]; attributions: string[] }> {
    const attributions = new Set<string>();
    const byId = new Map<string, AccessibilityAmenity>();

    const contourBbox = computeContourBoundingBox(contour15Min);

    const [transitResult, civicResult] = await Promise.all([
      this.fetchOsmTransitAmenities(origin),
      this.fetchCivicDatasetAmenities(contourBbox)
    ]);

    for (const attr of transitResult.attributions) {
      attributions.add(attr);
    }
    for (const item of transitResult.amenities) {
      byId.set(item.id, item);
    }

    for (const attr of civicResult.attributions) {
      attributions.add(attr);
    }
    for (const item of civicResult.amenities) {
      if (!byId.has(item.id)) {
        byId.set(item.id, item);
      }
    }

    return {
      amenities: Array.from(byId.values()),
      attributions: Array.from(attributions)
    };
  }

  private async fetchOsmTransitAmenities(
    origin: Wgs84Coord
  ): Promise<{ amenities: AccessibilityAmenity[]; attributions: string[] }> {
    if (!this.transportProvider) {
      return { amenities: [], attributions: [] };
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await Promise.race([
        this.transportProvider.getPropertyTransitSummary(
          origin[0],
          origin[1],
          DEFAULT_TRANSIT_SEARCH_RADIUS_M
        ),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), this.amenityLookupTimeoutMs);
        })
      ]);

      if (!response || !response.data) {
        return { amenities: [], attributions: [] };
      }

      const attribution =
        response.data.attribution ||
        response.sourceAttribution ||
        this.transportProvider.defaultAttribution ||
        OSM_ODBL_ATTRIBUTION;

      const mapped: AccessibilityAmenity[] = [];
      for (const record of response.data.amenities ?? []) {
        const category = mapTransitRecordToCategory(record.type);
        if (!category) continue;
        if (
          !Array.isArray(record.coordinates) ||
          record.coordinates.length !== 2 ||
          !isValidWgs84Coord(record.coordinates)
        ) {
          continue;
        }
        mapped.push({
          id: record.id,
          category,
          geometry: {
            type: 'Feature',
            properties: {
              name: record.name,
              source: 'osm_overpass',
              attribution
            },
            geometry: {
              type: 'Point',
              coordinates: [record.coordinates[0], record.coordinates[1]]
            }
          },
          properties: {
            name: record.name,
            distanceMeters: record.distanceMeters,
            source: 'osm_overpass',
            attribution
          }
        });
      }

      return {
        amenities: mapped,
        attributions: [attribution]
      };
    } catch {
      // Fail-soft on Overpass outage: preserve valid routing contours and civic datasets
      return { amenities: [], attributions: [] };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async fetchCivicDatasetAmenities(
    queryBbox?: BoundingBox
  ): Promise<{ amenities: AccessibilityAmenity[]; attributions: string[] }> {
    try {
      const [socialFeatures, transitFeatures] = await Promise.all([
        this.civicDatasetQuery('coct_social_facilities', queryBbox, 50),
        this.civicDatasetQuery('coct_public_transit', queryBbox, 50)
      ]);

      const mapped: AccessibilityAmenity[] = [];
      const attributions = new Set<string>();

      for (const feature of [...socialFeatures, ...transitFeatures]) {
        const amenity = mapCivicFeatureToAmenity(feature);
        if (!amenity) continue;
        mapped.push(amenity);
        if (feature.provenance?.custodian) {
          attributions.add(`${feature.provenance.custodian} (${feature.provenance.licence || 'Open Data'})`);
        } else {
          attributions.add(COCT_CIVIC_ATTRIBUTION);
        }
      }

      return {
        amenities: mapped,
        attributions: Array.from(attributions)
      };
    } catch {
      return { amenities: [], attributions: [] };
    }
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
      counts[amenity.category] += 1;
    }
  }
  return counts;
}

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
      Object.prototype.hasOwnProperty.call(emptyAmenityCounts(), amenity.category) &&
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
      throw new ValidationError(`${field} must be a GeoJSON Polygon Feature.`, 'invalid-contour');
    }
    validateAndSanitizeFeature(feature as unknown as Parameters<typeof validateAndSanitizeFeature>[0]);
  }
  if (!contours.networkVersion) {
    throw new ValidationError('networkVersion is required.', 'invalid-network-version');
  }
  return contours;
}

function computeContourBoundingBox(
  contour: GeoJSON.Feature<GeoJSON.Polygon>
): BoundingBox | undefined {
  const [minLng, minLat, maxLng, maxLat] = bbox(contour);
  if (
    !Number.isFinite(minLng) ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLng) ||
    !Number.isFinite(maxLat) ||
    minLng >= maxLng ||
    minLat >= maxLat
  ) {
    return undefined;
  }
  return { minLng, minLat, maxLng, maxLat };
}

function mapTransitRecordToCategory(
  type: 'bus_stop' | 'train_station' | 'taxi_rank' | 'cycleway' | 'pedestrian'
): AmenityCategory | null {
  if (type === 'bus_stop') return 'mycitiBusStops';
  if (type === 'train_station') return 'railStations';
  return null;
}

function mapCivicFeatureToAmenity(feature: NormalizedPlanningFeature): AccessibilityAmenity | null {
  if (feature.geometryType !== 'Point' || !Array.isArray(feature.coordinates)) {
    return null;
  }
  const coords = feature.coordinates as unknown as [number, number];
  if (coords.length !== 2 || !isValidWgs84Coord(coords)) {
    return null;
  }

  const props = feature.properties ?? {};
  let category: AmenityCategory | null = null;
  if (feature.datasetId === 'coct_public_transit') {
    const mode = String(props.mode ?? '').toLowerCase();
    if (mode === 'rail' || mode === 'train') {
      category = 'railStations';
    } else if (mode === 'bus' || mode === 'myciti') {
      category = 'mycitiBusStops';
    }
  } else {
    const rawCategory = String(props.category ?? '').toLowerCase();
    if (rawCategory === 'school' || rawCategory === 'early_childhood') {
      category = 'schools';
    } else if (rawCategory === 'clinic' || rawCategory === 'hospital') {
      category = 'healthcare';
    } else if (rawCategory === 'food_grocery' || rawCategory === 'grocery' || rawCategory === 'retail') {
      category = 'groceryRetail';
    } else if (rawCategory === 'park_open_space' || rawCategory === 'sports_facility' || rawCategory === 'park') {
      category = 'publicParks';
    }
  }

  if (!category) return null;

  return {
    id: feature.id,
    category,
    geometry: {
      type: 'Feature',
      properties: {
        name: props.name,
        datasetId: feature.datasetId,
        datasetVersion: feature.datasetVersion
      },
      geometry: {
        type: 'Point',
        coordinates: [coords[0], coords[1]]
      }
    },
    properties: {
      ...props,
      datasetId: feature.datasetId,
      datasetVersion: feature.datasetVersion,
      source: feature.provenance?.source ?? COCT_CIVIC_ATTRIBUTION
    }
  };
}

function extractAttributions(amenities: readonly AccessibilityAmenity[]): string[] {
  const attributions = new Set<string>();
  for (const item of amenities) {
    const attr = item?.properties?.attribution ?? item?.geometry?.properties?.attribution;
    if (typeof attr === 'string' && attr.trim().length > 0) {
      attributions.add(attr.trim());
    }
  }
  return Array.from(attributions);
}
