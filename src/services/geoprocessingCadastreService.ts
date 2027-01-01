/**
 * ============================================================
 * FILE: src/services/geoprocessingCadastreService.ts
 * PURPOSE:
 *   Live City of Cape Town (CoCT) cadastre querying, GeoJSON normalization,
 *   and server-backed spatial buffer/intersection integration for
 *   ArcGisSpatialGeoprocessingHUD.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [longitude, latitude] coordinates against CAPE_TOWN_BBOX
 *     and reject zeroed [0, 0] coordinates before issuing any spatial request.
 *   - Request validated radial buffer polygons from POST /api/spatial/buffer
 *     when authenticated, falling back to client-side @turf/buffer only for
 *     unauthenticated preview rendering.
 *   - Query live municipal parcels via GET /api/cct-cadastre/query using the
 *     active buffer or drawn polygon EPSG:4326 envelope.
 *   - Normalize returned CoCT GeoJSON features into CadastreParcelRecord items
 *     and strip any synthetic/demo fixtures via isSyntheticFeatureOrRecord.
 *   - Filter normalized parcels by exact geometric containment or intersection
 *     against the active query polygon and surface truncation metadata when
 *     upstream results reach the per-query record cap.
 *   - Support optional server-side overlap confirmation via POST /api/spatial/intersect
 *     for drawn polygons prior to CRM deal creation.
 *   - Fail closed on all upstream/network errors without ever falling back to
 *     CADASTRE_PARCELS_STORE.
 *
 * ARCHITECTURE ROLE:
 *   Spatial geoprocessing data layer consumed by ArcGisSpatialGeoprocessingHUD.
 *
 * KEY ELEMENTS:
 *   - GEOPROCESSING_MAX_RECORDS, GEOPROCESSING_DEBOUNCE_MS
 *   - computeGeometryEnvelope(), buildGeoprocessingCadastreQueryUrl()
 *   - normalizeCoctGeoJsonFeatureToParcel(), filterParcelsIntersectingPolygon()
 *   - requestValidatedBufferPolygon(), fetchLiveGeoprocessingParcels()
 *   - confirmDrawnPolygonIntersection()
 *
 * DEPENDENCIES:
 *   - @turf/area, @turf/bbox, @turf/boolean-intersects,
 *     @turf/boolean-point-in-polygon, @turf/buffer, @turf/centroid, @turf/helpers
 *   - @/services/cadastreProvenance (isSyntheticFeatureOrRecord, LAUNDERED_TIER2_FIXTURE_FINGERPRINTS)
 *   - @/services/offlineCadastreService (CAPE_TOWN_BBOX, validateCapeTownLngLat)
 *   - @/source_connectors/cctOpenDataClient (CadastreParcelRecord, StatutoryParcelProvenance)
 *   - @/utils/apiConfig (getApiBaseUrl)
 *
 * DATA FLOW:
 *   Input:  EPSG:4326 center [lng, lat], radiusMeters, or drawn GeoJSON polygon
 *   Output: Validated buffer Feature, live CadastreParcelRecord[] tagged
 *           'live-cadastre', truncation metadata, or typed failure error
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created to replace synthetic CADASTRE_PARCELS_STORE intersections
 *     in ArcGisSpatialGeoprocessingHUD with live CoCT cadastre queries and server
 *     spatial APIs.
 *
 * AI AGENT NOTES:
 *   - Never fall back to CADASTRE_PARCELS_STORE on upstream failures.
 *   - Always use modular @turf/* subpackage imports (never @turf/turf).
 * ============================================================
 */

import turfArea from '@turf/area';
import turfBbox from '@turf/bbox';
import booleanIntersects from '@turf/boolean-intersects';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import turfBuffer from '@turf/buffer';
import turfCentroid from '@turf/centroid';
import { point, polygon, multiPolygon } from '@turf/helpers';
import {
  LAUNDERED_TIER2_FIXTURE_FINGERPRINTS,
  isSyntheticFeatureOrRecord,
} from '@/services/cadastreProvenance';
import {
  CAPE_TOWN_BBOX,
  validateCapeTownLngLat,
} from '@/services/offlineCadastreService';
import type {
  CadastreParcelRecord,
  StatutoryParcelProvenance,
} from '@/source_connectors/cctOpenDataClient';
import { getApiBaseUrl } from '@/utils/apiConfig';

export const GEOPROCESSING_MAX_RECORDS = 200;
export const GEOPROCESSING_DEBOUNCE_MS = 350;

export const GEOPROCESSING_PARCEL_OUT_FIELDS = [
  'OBJECTID',
  'SL_LAND_PRCL_KEY',
  'SG26_CODE',
  'PRTY_NMBR',
  'ZONING',
  'STR_NAME',
  'ADR_NO',
  'ADR_NO_SFX',
  'LU_STR_NAME_TYPE',
  'OFC_SBRB_NAME',
  'LU_LGL_STS_DSCR',
  'Shape__Area',
].join(',');

export type EnvelopeTuple = [number, number, number, number];

export type PolygonLikeGeometry = GeoJSON.Polygon | GeoJSON.MultiPolygon;

export type PolygonLikeFeature = GeoJSON.Feature<PolygonLikeGeometry>;

export interface GeoprocessingBufferResult {
  feature: PolygonLikeFeature;
  source: 'server' | 'client-preview';
}

export interface LiveGeoprocessingQueryResult {
  parcels: CadastreParcelRecord[];
  geometriesById: Record<string, PolygonLikeGeometry>;
  totalFetched: number;
  truncated: boolean;
  maxRecords: number;
  provenance: StatutoryParcelProvenance;
  envelope: EnvelopeTuple;
}

export interface ServerIntersectionCheckResult {
  confirmed: boolean;
  source: 'server' | 'client-unauthenticated';
  reason?: string;
}

export class GeoprocessingQueryError extends Error {
  readonly code:
    | 'INVALID_COORDINATES'
    | 'INVALID_GEOMETRY'
    | 'HTTP_ERROR'
    | 'UPSTREAM_FALLBACK'
    | 'INVALID_RESPONSE'
    | 'NETWORK_ERROR';
  readonly status?: number;

  constructor(
    message: string,
    code: GeoprocessingQueryError['code'],
    status?: number,
  ) {
    super(message);
    this.name = 'GeoprocessingQueryError';
    this.code = code;
    if (status !== undefined) {
      this.status = status;
    }
  }
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string };
  return e.name === 'AbortError';
}

/**
 * Normalizes a GeoJSON Feature or bare `{ geometry }` wrapper into a valid
 * Polygon / MultiPolygon Feature. Returns null if geometry is missing or unsupported.
 */
export function normalizePolygonFeature(
  input: unknown,
): PolygonLikeFeature | null {
  if (!input || typeof input !== 'object') return null;
  const obj = input as {
    type?: string;
    geometry?: GeoJSON.Geometry | null;
    coordinates?: unknown;
    properties?: Record<string, unknown> | null;
  };

  let geom: GeoJSON.Geometry | null = null;
  if (obj.geometry && typeof obj.geometry === 'object') {
    geom = obj.geometry;
  } else if (obj.type === 'Polygon' || obj.type === 'MultiPolygon') {
    geom = obj as unknown as PolygonLikeGeometry;
  }

  if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon')) {
    return null;
  }
  if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) {
    return null;
  }

  return {
    type: 'Feature',
    geometry: geom,
    properties:
      obj.properties && typeof obj.properties === 'object' ? obj.properties : {},
  };
}

/**
 * Validates an EPSG:4326 [lng, lat] center point against Cape Town bounds
 * and rejects zeroed [0, 0] coordinates.
 */
export function assertValidCapeTownCenter(
  center: unknown,
): [number, number] {
  if (!Array.isArray(center) || center.length < 2) {
    throw new GeoprocessingQueryError(
      'Map center coordinates are missing or invalid.',
      'INVALID_COORDINATES',
    );
  }
  const lng = Number(center[0]);
  const lat = Number(center[1]);
  const check = validateCapeTownLngLat(lng, lat);
  if (!check.valid) {
    throw new GeoprocessingQueryError(
      'Coordinates are outside the Cape Town metropolitan area.',
      'INVALID_COORDINATES',
    );
  }
  return [lng, lat];
}

/**
 * Computes and validates an EPSG:4326 [minLng, minLat, maxLng, maxLat]
 * bounding envelope for a Polygon or MultiPolygon feature.
 */
export function computeGeometryEnvelope(
  queryPolygon: PolygonLikeFeature,
): EnvelopeTuple {
  const raw = turfBbox(queryPolygon);
  if (!Array.isArray(raw) || raw.length < 4) {
    throw new GeoprocessingQueryError(
      'Unable to compute bounding envelope for selection geometry.',
      'INVALID_GEOMETRY',
    );
  }
  const [minLng, minLat, maxLng, maxLat] = raw.map(Number);
  if (
    ![minLng, minLat, maxLng, maxLat].every(
      (v) => typeof v === 'number' && Number.isFinite(v),
    )
  ) {
    throw new GeoprocessingQueryError(
      'Selection geometry contains non-finite coordinates.',
      'INVALID_GEOMETRY',
    );
  }
  if (minLng >= maxLng || minLat >= maxLat) {
    throw new GeoprocessingQueryError(
      'Selection geometry has a degenerate bounding envelope.',
      'INVALID_GEOMETRY',
    );
  }

  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (!validateCapeTownLngLat(centerLng, centerLat).valid) {
    throw new GeoprocessingQueryError(
      'Selection geometry is outside the Cape Town metropolitan area.',
      'INVALID_COORDINATES',
    );
  }

  const overlapsCapeTown =
    maxLng >= CAPE_TOWN_BBOX.minLng &&
    minLng <= CAPE_TOWN_BBOX.maxLng &&
    maxLat >= CAPE_TOWN_BBOX.minLat &&
    minLat <= CAPE_TOWN_BBOX.maxLat;

  if (!overlapsCapeTown) {
    throw new GeoprocessingQueryError(
      'Selection envelope does not intersect Cape Town municipal bounds.',
      'INVALID_COORDINATES',
    );
  }

  // Clamp query envelope to Cape Town bounds so large buffers stay within valid municipal extent
  const clamped: EnvelopeTuple = [
    Math.max(minLng, CAPE_TOWN_BBOX.minLng),
    Math.max(minLat, CAPE_TOWN_BBOX.minLat),
    Math.min(maxLng, CAPE_TOWN_BBOX.maxLng),
    Math.min(maxLat, CAPE_TOWN_BBOX.maxLat),
  ];

  if (clamped[0] >= clamped[2] || clamped[1] >= clamped[3]) {
    throw new GeoprocessingQueryError(
      'Clamped selection envelope is empty.',
      'INVALID_GEOMETRY',
    );
  }

  return clamped;
}

/**
 * Builds the GET /api/cct-cadastre/query URL for an EPSG:4326 envelope.
 */
export function buildGeoprocessingCadastreQueryUrl(
  envelope: EnvelopeTuple,
  options: { maxRecords?: number; apiBaseUrl?: string } = {},
): string {
  const [minLng, minLat, maxLng, maxLat] = envelope;
  const maxRecords = options.maxRecords ?? GEOPROCESSING_MAX_RECORDS;
  const baseUrl = (options.apiBaseUrl ?? getApiBaseUrl() ?? '').replace(/\/+$/, '');
  const params = new URLSearchParams({
    upstream: 'parcels',
    f: 'geojson',
    geometryType: 'esriGeometryEnvelope',
    geometry: `${minLng.toFixed(6)},${minLat.toFixed(6)},${maxLng.toFixed(6)},${maxLat.toFixed(6)}`,
    inSR: '4326',
    outSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: GEOPROCESSING_PARCEL_OUT_FIELDS,
    returnGeometry: 'true',
    resultRecordCount: String(maxRecords),
  });
  return `${baseUrl}/api/cct-cadastre/query?${params.toString()}`;
}

function isLaunderedSyntheticFixture(record: {
  id: string;
  address: string;
  center: { lng: number; lat: number };
}): boolean {
  const fp = LAUNDERED_TIER2_FIXTURE_FINGERPRINTS.get(record.id);
  if (!fp) return false;
  const sameAddress =
    record.address.trim().toLowerCase() === fp.address.trim().toLowerCase();
  const sameCenter =
    Math.abs(record.center.lng - fp.center.lng) < 0.0002 &&
    Math.abs(record.center.lat - fp.center.lat) < 0.0002;
  return sameAddress || sameCenter;
}

function extractCenterFromFeature(
  feature: GeoJSON.Feature,
): { lng: number; lat: number } | null {
  const geom = feature.geometry;
  if (!geom) return null;

  if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
    const [lng, lat] = geom.coordinates;
    if (validateCapeTownLngLat(lng, lat).valid) {
      return { lng, lat };
    }
    return null;
  }

  try {
    const c = turfCentroid(feature);
    const [lng, lat] = c.geometry.coordinates;
    if (validateCapeTownLngLat(lng, lat).valid) {
      return { lng, lat };
    }
  } catch {
    // Fall through to null
  }
  return null;
}

function extractPrimaryPolygonRings(
  geom: GeoJSON.Geometry | null | undefined,
): [number, number][][] {
  if (!geom) return [];
  if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
    return geom.coordinates as [number, number][][];
  }
  if (
    geom.type === 'MultiPolygon' &&
    Array.isArray(geom.coordinates) &&
    geom.coordinates.length > 0 &&
    Array.isArray(geom.coordinates[0])
  ) {
    return geom.coordinates[0] as [number, number][][];
  }
  return [];
}

/**
 * Normalizes a live CoCT GeoJSON feature into a CadastreParcelRecord.
 * Returns null for synthetic/demo features or features with invalid geometry.
 */
export function normalizeCoctGeoJsonFeatureToParcel(raw: unknown): {
  record: CadastreParcelRecord;
  geometry: PolygonLikeGeometry | null;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  if (isSyntheticFeatureOrRecord(raw)) return null;

  const feature = raw as GeoJSON.Feature & {
    id?: string | number;
    properties?: Record<string, unknown> | null;
  };
  if (!feature.geometry) return null;

  const props = feature.properties ?? {};
  const center = extractCenterFromFeature(feature);
  if (!center) return null;

  const rawObjectId = props.OBJECTID ?? props.SL_LAND_PRCL_KEY ?? feature.id;
  const objectIdNum =
    typeof rawObjectId === 'number' && Number.isFinite(rawObjectId)
      ? rawObjectId
      : typeof rawObjectId === 'string' && /^\d+$/.test(rawObjectId.trim())
        ? Number(rawObjectId.trim())
        : 0;

  const erfNumber = String(
    props.PRTY_NMBR ??
      props.TAG_VALUE ??
      props.ERF_NO ??
      props.ERF_NMBR ??
      props.erf_number ??
      props.erfNumber ??
      (objectIdNum > 0 ? String(objectIdNum) : ''),
  ).trim();
  if (!erfNumber) return null;

  const idKey = String(rawObjectId ?? erfNumber).trim();
  const id =
    idKey.startsWith('cct-') || idKey.startsWith('wcgp-')
      ? idKey
      : `cct-${idKey}`;
  if (id.startsWith('wcgp-')) return null;

  const suburb =
    String(
      props.OFC_SBRB_NAME ??
        props.ADRS_SBRB ??
        props.Town_name ??
        props.ALLOTMENT_AREA ??
        'Cape Town',
    ).trim() || 'Cape Town';

  let address = '';
  if (typeof props.ADRS_STRT_NAME === 'string' && props.ADRS_STRT_NAME.trim()) {
    const strt = props.ADRS_STRT_NAME.trim();
    if (strt.includes(',')) {
      address = strt;
    } else {
      const num = props.ADRS_STRT_NO ? `${String(props.ADRS_STRT_NO).trim()} ` : '';
      address = `${num}${strt}, ${suburb}`.trim();
    }
  } else if (typeof props.STR_NAME === 'string' && props.STR_NAME.trim()) {
    const num = [props.ADR_NO, props.ADR_NO_SFX].filter(Boolean).join('').trim();
    const type = props.LU_STR_NAME_TYPE ? ` ${String(props.LU_STR_NAME_TYPE).trim()}` : '';
    address = `${num ? `${num} ` : ''}${props.STR_NAME.trim()}${type}, ${suburb}`.trim();
  } else if (typeof props.address === 'string' && props.address.trim()) {
    address = props.address.trim();
  } else {
    address = `Erf ${erfNumber}, ${suburb}`;
  }

  if (isLaunderedSyntheticFixture({ id, address, center })) {
    return null;
  }

  const zoningRaw = String(
    props.ZONING ?? props.zoning ?? props.INT_ZONE_DESC ?? '',
  ).trim();
  const zoningCode = zoningRaw || 'Unspecified';
  const zoningDescription =
    typeof props.LU_LGL_STS_DSCR === 'string' && props.LU_LGL_STS_DSCR.trim()
      ? props.LU_LGL_STS_DSCR.trim()
      : zoningCode;

  const rawArea = Number(
    props.Shape__Area ?? props.SHAPE_Area ?? props['SHAPE.STArea()'],
  );
  let extentM2: number | undefined;
  if (Number.isFinite(rawArea) && rawArea >= 1) {
    extentM2 = Math.round(rawArea);
  } else if (
    feature.geometry.type === 'Polygon' ||
    feature.geometry.type === 'MultiPolygon'
  ) {
    try {
      const computedArea = turfArea(feature);
      if (Number.isFinite(computedArea) && computedArea > 0) {
        extentM2 = Math.round(computedArea);
      }
    } catch {
      // Leave extentM2 undefined if area calculation fails
    }
  }

  const rawVal = Number(
    props.MARKET_VALUATION ?? props.OFFICIAL_VALUE ?? props.VALUATION ?? 0,
  );
  const valuationZar =
    Number.isFinite(rawVal) && rawVal > 0 ? Math.round(rawVal) : 0;

  const coordinates = extractPrimaryPolygonRings(feature.geometry);
  const geometry: PolygonLikeGeometry | null =
    feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon'
      ? feature.geometry
      : null;

  const record: CadastreParcelRecord = {
    id,
    objectId: objectIdNum,
    erfNumber,
    suburb,
    allotmentArea:
      String(props.ALLOTMENT_AREA ?? props.Town_name ?? suburb).trim() || suburb,
    municipality:
      String(props.MUNICNAME ?? 'City of Cape Town').trim() || 'City of Cape Town',
    address,
    zoningCode,
    zoningDescription,
    zoningScheme: 'DMS 2015',
    valuationZar,
    ...(extentM2 !== undefined ? { extentM2 } : {}),
    center,
    coordinates,
  };

  if (isSyntheticFeatureOrRecord(record)) {
    return null;
  }

  return { record, geometry };
}

/**
 * Verifies exact parcel-to-polygon containment or intersection against the
 * active query geometry (radial buffer or drawn polygon).
 */
export function filterParcelsIntersectingPolygon(
  parcels: CadastreParcelRecord[],
  queryPolygon: PolygonLikeFeature,
  geometriesById: Record<string, PolygonLikeGeometry> = {},
): CadastreParcelRecord[] {
  return parcels.filter((parcel) => {
    try {
      const parcelPt = point([parcel.center.lng, parcel.center.lat]);
      if (booleanPointInPolygon(parcelPt, queryPolygon)) {
        return true;
      }

      const fullGeom = geometriesById[parcel.id];
      if (fullGeom) {
        const parcelFeature =
          fullGeom.type === 'MultiPolygon'
            ? multiPolygon(fullGeom.coordinates)
            : polygon(fullGeom.coordinates);
        return booleanIntersects(parcelFeature, queryPolygon);
      }

      if (parcel.coordinates && parcel.coordinates.length > 0) {
        const parcelPoly = polygon(parcel.coordinates);
        return booleanIntersects(parcelPoly, queryPolygon);
      }

      return false;
    } catch {
      return false;
    }
  });
}

/**
 * Requests a validated EPSG:4326 buffer polygon from POST /api/spatial/buffer
 * when authenticated. Falls back to client-side @turf/buffer only when
 * unauthenticated (no token or 401/403) so preview rendering still works.
 */
export async function requestValidatedBufferPolygon(params: {
  center: [number, number];
  radiusMeters: number;
  steps?: number;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
  getIdToken?: () => Promise<string | null>;
  apiBaseUrl?: string;
}): Promise<GeoprocessingBufferResult> {
  const [lng, lat] = assertValidCapeTownCenter(params.center);
  const radiusMeters = Number(params.radiusMeters);
  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0 || radiusMeters > 50000) {
    throw new GeoprocessingQueryError(
      'Buffer radius must be between 1 m and 50 km.',
      'INVALID_GEOMETRY',
    );
  }

  const steps = params.steps ?? 64;
  const buildClientPreview = (): GeoprocessingBufferResult => {
    const preview = turfBuffer(point([lng, lat]), radiusMeters / 1000, {
      units: 'kilometers',
      steps,
    });
    const normalized = normalizePolygonFeature(preview);
    if (!normalized) {
      throw new GeoprocessingQueryError(
        'Failed to compute preview buffer geometry.',
        'INVALID_GEOMETRY',
      );
    }
    return { feature: normalized, source: 'client-preview' };
  };

  let token: string | null = null;
  if (params.getIdToken) {
    try {
      token = await params.getIdToken();
    } catch {
      token = null;
    }
  }

  const fetcherFn = params.fetcher ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!token || !fetcherFn) {
    return buildClientPreview();
  }

  const baseUrl = (params.apiBaseUrl ?? getApiBaseUrl() ?? '').replace(/\/+$/, '');
  const response = await fetcherFn(`${baseUrl}/api/spatial/buffer`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      center: [lng, lat],
      radiusMeters,
      steps,
    }),
    signal: params.signal,
  });

  if (response.status === 401 || response.status === 403) {
    return buildClientPreview();
  }

  if (!response.ok) {
    throw new GeoprocessingQueryError(
      `Buffer service returned HTTP ${response.status}.`,
      'HTTP_ERROR',
      response.status,
    );
  }

  const payload = (await response.json()) as { feature?: unknown } | null;
  const normalized = normalizePolygonFeature(payload?.feature);
  if (!normalized) {
    throw new GeoprocessingQueryError(
      'Buffer service returned invalid geometry.',
      'INVALID_RESPONSE',
    );
  }

  return { feature: normalized, source: 'server' };
}

/**
 * Fetches live City of Cape Town cadastral parcels intersecting the active
 * query polygon via GET /api/cct-cadastre/query. Fails closed on any upstream
 * error, non-OK status, or fallback payload; never returns synthetic fixtures.
 */
export async function fetchLiveGeoprocessingParcels(params: {
  queryPolygon: PolygonLikeFeature;
  maxRecords?: number;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
  apiBaseUrl?: string;
}): Promise<LiveGeoprocessingQueryResult> {
  const maxRecords = params.maxRecords ?? GEOPROCESSING_MAX_RECORDS;
  const envelope = computeGeometryEnvelope(params.queryPolygon);
  const fetcherFn = params.fetcher ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetcherFn) {
    throw new GeoprocessingQueryError(
      'Network client unavailable for live cadastre query.',
      'NETWORK_ERROR',
    );
  }

  const url = buildGeoprocessingCadastreQueryUrl(envelope, {
    maxRecords,
    apiBaseUrl: params.apiBaseUrl,
  });

  let response: Response;
  try {
    response = await fetcherFn(url, {
      method: 'GET',
      headers: { Accept: 'application/json, application/geo+json' },
      signal: params.signal,
    });
  } catch (err) {
    if (isAbortError(err)) throw err;
    throw new GeoprocessingQueryError(
      'Unable to reach the City of Cape Town cadastre service.',
      'NETWORK_ERROR',
    );
  }

  if (!response.ok) {
    throw new GeoprocessingQueryError(
      `City of Cape Town cadastre service returned HTTP ${response.status}.`,
      'HTTP_ERROR',
      response.status,
    );
  }

  let payload: {
    features?: unknown[];
    fallback?: boolean;
    error?: unknown;
    exceededTransferLimit?: boolean;
    properties?: { exceededTransferLimit?: boolean };
  } | null;
  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    throw new GeoprocessingQueryError(
      'City of Cape Town cadastre service returned unreadable JSON.',
      'INVALID_RESPONSE',
    );
  }

  if (!payload || typeof payload !== 'object') {
    throw new GeoprocessingQueryError(
      'City of Cape Town cadastre service returned an empty payload.',
      'INVALID_RESPONSE',
    );
  }

  if (payload.fallback === true || payload.error) {
    throw new GeoprocessingQueryError(
      'City of Cape Town cadastre upstream is temporarily unavailable.',
      'UPSTREAM_FALLBACK',
    );
  }

  if (!Array.isArray(payload.features)) {
    throw new GeoprocessingQueryError(
      'City of Cape Town cadastre response is missing features.',
      'INVALID_RESPONSE',
    );
  }

  const rawFeatures = payload.features;
  const normalizedRecords: CadastreParcelRecord[] = [];
  const geometriesById: Record<string, PolygonLikeGeometry> = {};
  const seenIds = new Set<string>();

  for (const rawFeature of rawFeatures) {
    const normalized = normalizeCoctGeoJsonFeatureToParcel(rawFeature);
    if (!normalized) continue;
    if (seenIds.has(normalized.record.id)) continue;
    seenIds.add(normalized.record.id);
    normalizedRecords.push(normalized.record);
    if (normalized.geometry) {
      geometriesById[normalized.record.id] = normalized.geometry;
    }
  }

  const intersected = filterParcelsIntersectingPolygon(
    normalizedRecords,
    params.queryPolygon,
    geometriesById,
  );

  const exceededLimit =
    payload.exceededTransferLimit === true ||
    payload.properties?.exceededTransferLimit === true ||
    rawFeatures.length >= maxRecords;

  return {
    parcels: intersected,
    geometriesById,
    totalFetched: rawFeatures.length,
    truncated: exceededLimit,
    maxRecords,
    provenance: 'live-cadastre',
    envelope,
  };
}

/**
 * Optionally confirms overlap between a drawn polygon and a selected parcel via
 * POST /api/spatial/intersect before creating a CRM acquisition deal.
 */
export async function confirmDrawnPolygonIntersection(params: {
  drawnPolygon: PolygonLikeFeature;
  parcel: CadastreParcelRecord;
  parcelGeometry?: PolygonLikeGeometry | null;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
  getIdToken?: () => Promise<string | null>;
  apiBaseUrl?: string;
}): Promise<ServerIntersectionCheckResult> {
  let token: string | null = null;
  if (params.getIdToken) {
    try {
      token = await params.getIdToken();
    } catch {
      token = null;
    }
  }

  const fetcherFn = params.fetcher ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!token || !fetcherFn) {
    return { confirmed: true, source: 'client-unauthenticated' };
  }

  const parcelFeature: GeoJSON.Feature = params.parcelGeometry
    ? {
        type: 'Feature',
        geometry: params.parcelGeometry,
        properties: { parcelId: params.parcel.id, erfNumber: params.parcel.erfNumber },
      }
    : params.parcel.coordinates && params.parcel.coordinates.length > 0
      ? polygon(params.parcel.coordinates, {
          parcelId: params.parcel.id,
          erfNumber: params.parcel.erfNumber,
        })
      : point([params.parcel.center.lng, params.parcel.center.lat], {
          parcelId: params.parcel.id,
          erfNumber: params.parcel.erfNumber,
        });

  const baseUrl = (params.apiBaseUrl ?? getApiBaseUrl() ?? '').replace(/\/+$/, '');
  const response = await fetcherFn(`${baseUrl}/api/spatial/intersect`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      feature1: params.drawnPolygon,
      feature2: parcelFeature,
    }),
    signal: params.signal,
  });

  if (response.status === 401 || response.status === 403) {
    return { confirmed: true, source: 'client-unauthenticated' };
  }

  if (!response.ok) {
    return {
      confirmed: false,
      source: 'server',
      reason: `Spatial intersection check returned HTTP ${response.status}.`,
    };
  }

  const payload = (await response.json()) as { intersects?: boolean } | null;
  if (!payload || payload.intersects !== true) {
    return {
      confirmed: false,
      source: 'server',
      reason: 'Server spatial check found no geometric overlap with the drawn polygon.',
    };
  }

  return { confirmed: true, source: 'server' };
}
