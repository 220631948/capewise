/**
 * ============================================================
 * FILE: src/services/permitwise/liquorProximityService.ts
 * PURPOSE:
 *   Read-only 500m municipal proximity count helper for lightweight
 *   Western Cape Liquor Act 4 of 2008 Section 34 screening. Queries
 *   canonical City of Cape Town Open Data Portal layers (schools,
 *   health facilities, and suburb/municipal wards) via /api/proxy.
 *
 * RESPONSIBILITIES:
 *   - Enforce EPSG:4326 [longitude, latitude] coordinate ordering and
 *     reject zero / out-of-bounds coordinates before issuing network calls
 *   - Query COCT_ODP_LAYERS.schools, COCT_ODP_LAYERS.health, and
 *     COCT_ODP_LAYERS.suburbWards using ArcGIS returnCountOnly=true within 500m
 *   - Fail closed to UNVERIFIED on network, HTTP, or ArcGIS error responses
 *   - Emit an explicit WCLA Section 34 partial-screening disclaimer noting that
 *     places of worship, aged-care facilities, and rehabilitation centres are
 *     not queried in this lightweight municipal pass
 *
 * ARCHITECTURE ROLE:
 *   Read-only geospatial helper consumed by LiquorComplianceCard inside the
 *   lazy-loaded str_hospitality tab on ParcelDetailPage and unit test suites.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_LIQUOR_PROXIMITY_RADIUS_METERS (500)
 *   - WCLA_SECTION_34_PARTIAL_DISCLAIMER
 *   - buildCoctOdpRadiusCountUrl()
 *   - queryLiquorMunicipalProximity()
 *
 * DEPENDENCIES:
 *   - @/registry/gisEndpoints (COCT_ODP_LAYERS)
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input: coordinates [lng, lat] in EPSG:4326, optional radiusMeters (default 500)
 *   Output: LiquorMunicipalProximityResult with schools, health, and suburbWards
 *     counts, overall status (VERIFIED_PARTIAL | UNVERIFIED), and WCLA Section 34 disclaimer
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for lightweight hospitality liquor proximity screening.
 *
 * AI AGENT NOTES:
 *   - Always preserve EPSG:4326 [lng, lat] ordering in ArcGIS geometry parameters.
 *   - Always proxy upstream CoCT ODP URLs through /api/proxy?url=...
 *   - Never fabricate zero counts on network failure; fail closed to UNVERIFIED.
 * ============================================================
 */

import { COCT_ODP_LAYERS } from '@/registry/gisEndpoints';
import {
  NULL_ISLAND_EPSILON_1E4,
  isValidLngLat,
} from '@/utils/coordinateGuards';

export const DEFAULT_LIQUOR_PROXIMITY_RADIUS_METERS = 500;

export const WCLA_SECTION_34_PARTIAL_DISCLAIMER =
  'Partial WCLA Section 34 screening only: counts reflect City of Cape Town Open Data Portal municipal schools, health facilities, and intersecting wards within 500m. Places of worship, aged-care or frail institutions, and drug or alcohol rehabilitation centres are not queried in this lightweight check and must be verified by the Designated Liquor Officer under the Western Cape Liquor Regulations, 2011.';

export type MunicipalLayerStatus = 'VERIFIED' | 'UNVERIFIED';

export type LiquorProximityOverallStatus = 'VERIFIED_PARTIAL' | 'UNVERIFIED';

export interface MunicipalProximityLayerCount {
  layerKey: 'schools' | 'health' | 'suburbWards';
  label: string;
  endpointUrl: string;
  status: MunicipalLayerStatus;
  count: number | null;
  error: string | null;
}

export interface LiquorMunicipalProximityResult {
  status: LiquorProximityOverallStatus;
  radiusMeters: number;
  coordinates: [number, number] | null;
  schools: MunicipalProximityLayerCount;
  health: MunicipalProximityLayerCount;
  suburbWards: MunicipalProximityLayerCount;
  isPartialScreening: true;
  unscreenedCategories: readonly string[];
  disclaimer: string;
  error: string | null;
}

export interface QueryLiquorProximityOptions {
  radiusMeters?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

const UNSCREENED_WCLA_CATEGORIES: readonly string[] = Object.freeze([
  'Places of worship (churches, mosques, temples, synagogues)',
  'Institutions for the aged or frail',
  'Drug or alcohol dependency rehabilitation centres',
]);

/**
 * Builds the upstream CoCT ArcGIS REST returnCountOnly query URL for a point
 * in EPSG:4326 [lng, lat] order and a metric search radius.
 */
export function buildCoctOdpRadiusCountUrl(
  layerUrl: string,
  coordinates: [number, number],
  radiusMeters: number = DEFAULT_LIQUOR_PROXIMITY_RADIUS_METERS,
): string {
  const [lng, lat] = coordinates;
  const params = new URLSearchParams({
    where: '1=1',
    geometry: `${lng},${lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    distance: String(radiusMeters),
    units: 'esriSRUnit_Meter',
    returnCountOnly: 'true',
    f: 'json',
  });
  return `${layerUrl}/query?${params.toString()}`;
}

function makeUnverifiedLayer(
  layerKey: 'schools' | 'health' | 'suburbWards',
  label: string,
  endpointUrl: string,
  error: string,
): MunicipalProximityLayerCount {
  return {
    layerKey,
    label,
    endpointUrl,
    status: 'UNVERIFIED',
    count: null,
    error,
  };
}

async function fetchLayerCount(
  layerKey: 'schools' | 'health' | 'suburbWards',
  label: string,
  layerUrl: string,
  coordinates: [number, number],
  radiusMeters: number,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<MunicipalProximityLayerCount> {
  const upstreamUrl = buildCoctOdpRadiusCountUrl(layerUrl, coordinates, radiusMeters);
  const proxyUrl = `/api/proxy?url=${encodeURIComponent(upstreamUrl)}`;

  try {
    const response = await fetchImpl(proxyUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      ...(signal ? { signal } : {}),
    });

    if (!response.ok) {
      return makeUnverifiedLayer(
        layerKey,
        label,
        layerUrl,
        `Upstream query failed with HTTP ${response.status}`,
      );
    }

    const payload = (await response.json()) as {
      count?: unknown;
      error?: { message?: string };
      features?: unknown[];
    };

    if (payload && typeof payload === 'object' && payload.error) {
      const msg =
        typeof payload.error.message === 'string' && payload.error.message.trim()
          ? payload.error.message
          : 'ArcGIS service returned an error';
      return makeUnverifiedLayer(layerKey, label, layerUrl, msg);
    }

    if (typeof payload?.count === 'number' && Number.isFinite(payload.count) && payload.count >= 0) {
      return {
        layerKey,
        label,
        endpointUrl: layerUrl,
        status: 'VERIFIED',
        count: Math.floor(payload.count),
        error: null,
      };
    }

    if (Array.isArray(payload?.features)) {
      return {
        layerKey,
        label,
        endpointUrl: layerUrl,
        status: 'VERIFIED',
        count: payload.features.length,
        error: null,
      };
    }

    return makeUnverifiedLayer(
      layerKey,
      label,
      layerUrl,
      'Response omitted a valid municipal feature count',
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error querying municipal layer';
    return makeUnverifiedLayer(layerKey, label, layerUrl, message);
  }
}

/**
 * Queries read-only 500m proximity counts against CoCT ODP schools, health,
 * and suburbWards layers. Preserves EPSG:4326 [lng, lat] coordinate ordering,
 * rejects invalid/zero coordinates, and fails closed to UNVERIFIED on errors.
 */
export async function queryLiquorMunicipalProximity(
  coordinates: [number, number] | null | undefined,
  options: QueryLiquorProximityOptions = {},
): Promise<LiquorMunicipalProximityResult> {
  const radiusMeters =
    typeof options.radiusMeters === 'number' &&
    Number.isFinite(options.radiusMeters) &&
    options.radiusMeters > 0
      ? Math.round(options.radiusMeters)
      : DEFAULT_LIQUOR_PROXIMITY_RADIUS_METERS;

  const schoolsUrl = COCT_ODP_LAYERS.schools.url;
  const healthUrl = COCT_ODP_LAYERS.health.url;
  const wardsUrl = COCT_ODP_LAYERS.suburbWards.url;

  if (
    !Array.isArray(coordinates) ||
    coordinates.length !== 2 ||
    !isValidLngLat(coordinates[0], coordinates[1], NULL_ISLAND_EPSILON_1E4)
  ) {
    const coordError =
      'Valid EPSG:4326 [longitude, latitude] parcel coordinates are required (zero or out-of-bounds coordinates rejected).';
    return {
      status: 'UNVERIFIED',
      radiusMeters,
      coordinates: null,
      schools: makeUnverifiedLayer('schools', 'Municipal Schools', schoolsUrl, coordError),
      health: makeUnverifiedLayer('health', 'Municipal Health Facilities', healthUrl, coordError),
      suburbWards: makeUnverifiedLayer('suburbWards', 'Intersecting Municipal Wards', wardsUrl, coordError),
      isPartialScreening: true,
      unscreenedCategories: UNSCREENED_WCLA_CATEGORIES,
      disclaimer: WCLA_SECTION_34_PARTIAL_DISCLAIMER,
      error: coordError,
    };
  }

  const normalizedCoords: [number, number] = [coordinates[0], coordinates[1]];
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  const [schools, health, suburbWards] = await Promise.all([
    fetchLayerCount(
      'schools',
      'Municipal Schools',
      schoolsUrl,
      normalizedCoords,
      radiusMeters,
      fetchImpl,
      options.signal,
    ),
    fetchLayerCount(
      'health',
      'Municipal Health Facilities',
      healthUrl,
      normalizedCoords,
      radiusMeters,
      fetchImpl,
      options.signal,
    ),
    fetchLayerCount(
      'suburbWards',
      'Intersecting Municipal Wards',
      wardsUrl,
      normalizedCoords,
      radiusMeters,
      fetchImpl,
      options.signal,
    ),
  ]);

  const allVerified =
    schools.status === 'VERIFIED' &&
    health.status === 'VERIFIED' &&
    suburbWards.status === 'VERIFIED';

  const failedLayers = [schools, health, suburbWards]
    .filter((l) => l.status !== 'VERIFIED')
    .map((l) => l.label);

  return {
    status: allVerified ? 'VERIFIED_PARTIAL' : 'UNVERIFIED',
    radiusMeters,
    coordinates: normalizedCoords,
    schools,
    health,
    suburbWards,
    isPartialScreening: true,
    unscreenedCategories: UNSCREENED_WCLA_CATEGORIES,
    disclaimer: WCLA_SECTION_34_PARTIAL_DISCLAIMER,
    error:
      failedLayers.length > 0
        ? `Unable to verify all municipal layers (${failedLayers.join(', ')}).`
        : null,
  };
}
