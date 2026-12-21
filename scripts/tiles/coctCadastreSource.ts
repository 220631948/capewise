/**
 * ============================================================
 * FILE: scripts/tiles/coctCadastreSource.ts
 * PURPOSE:
 *   Pure source-side helpers for the PBI-051 cadastral PMTiles build:
 *   pagination planning, ArcGIS query URL construction, per-feature geometry
 *   and attribute validation, deterministic GeoJSON-sequence serialisation,
 *   and bounded retrying fetches with an injectable fetch implementation.
 *
 * RESPONSIBILITIES:
 *   - Page the live CoCT Property/FeatureServer layer 0 at 2,000 records/page
 *   - Request only the explicit property-attribute allowlist (never outFields=*)
 *   - Reject Null Island, swapped, out-of-range and non-Western-Cape coordinates
 *   - Reject missing OBJECTID/SG26_CODE and malformed polygon rings
 *   - Serialise normalised features as newline-delimited GeoJSON
 *
 * ARCHITECTURE ROLE:
 *   Shared by scripts/tiles/build-coct-pmtiles.ts and the PBI-051 tests.
 *   No CLI side effects and no filesystem access live in this module.
 *
 * KEY ELEMENTS:
 *   - COCT_CADASTRE_OUT_FIELDS / COCT_CADASTRE_PAGE_SIZE
 *   - planPageOffsets / shouldFetchNextPage
 *   - buildArcGisPageUrl / buildArcGisCountUrl
 *   - normalizeCadastreFeature / serializeCadastreFeature
 *   - fetchArcGisJson
 *
 * DEPENDENCIES:
 *   - Web Fetch/AbortController types (injectable in tests)
 *
 * DATA FLOW:
 *   Input: ArcGIS GeoJSON pages
 *   Output: validated NormalizedCadastreFeature records for tippecanoe
 *
 * AI AGENT NOTES:
 *   - A rejected feature fails the build; never silently drop a parcel.
 *   - Keep this allowlist aligned with the verified live layer; never add '*'.
 * ============================================================
 */

export const COCT_CADASTRE_SERVICE_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0';

export const COCT_CADASTRE_QUERY_URL = `${COCT_CADASTRE_SERVICE_URL}/query`;

/**
 * Verified against the live layer on 2026-11-04. ERF_NUMBER,
 * SUB_COUNC_NAME and ALLOTMENT_AREA do not exist on this layer.
 */
export const COCT_CADASTRE_OUT_FIELDS = [
  'OBJECTID',
  'SG26_CODE',
  'SL_LAND_PRCL_KEY',
  'ADR_NO',
  'ADR_NO_SFX',
  'STR_NAME',
  'LU_STR_NAME_TYPE',
  'OFC_SBRB_NAME',
  'ALT_NAME',
  'WARD_NAME',
  'LU_LGL_STS_DSCR',
  'PRTY_NMBR',
  'ZONING',
  'SUB_CNCL_NMBR',
] as const;

export const COCT_CADASTRE_PAGE_SIZE = 2000;
export const MAX_PAGE_COUNT = 2000;

/** Generous Western Cape envelope used to catch swapped or misplaced pairs. */
export const WESTERN_CAPE_BOUNDS = {
  minLng: 16.3,
  maxLng: 24.1,
  minLat: -35.2,
  maxLat: -30.4,
} as const;

export type CadastreFeatureRejectionCode =
  | 'UNSUPPORTED_FEATURE'
  | 'MISSING_PROPERTIES'
  | 'MISSING_OBJECTID'
  | 'MISSING_SG26_CODE'
  | 'MISSING_GEOMETRY'
  | 'UNSUPPORTED_GEOMETRY'
  | 'INVALID_COORDINATES'
  | 'NULL_ISLAND'
  | 'OUT_OF_RANGE'
  | 'SWAPPED_COORDINATES'
  | 'OUTSIDE_WESTERN_CAPE'
  | 'INVALID_RING';

export interface NormalizedCadastreFeature {
  type: 'Feature';
  properties: Record<string, string | number | boolean | null>;
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: unknown;
  };
}

export interface CadastreFeatureRejection {
  ok: false;
  code: CadastreFeatureRejectionCode;
  message: string;
  objectId: string | null;
}

export type CadastreFeatureResult =
  { ok: true; value: NormalizedCadastreFeature } | CadastreFeatureRejection;

/** Cadastre pagination uses offsets, not cursors; ArcGIS caps pages at 2,000. */
export function planPageOffsets(
  totalCount: number,
  pageSize: number = COCT_CADASTRE_PAGE_SIZE
): number[] {
  if (!Number.isInteger(totalCount) || totalCount < 0) {
    throw new Error('totalCount must be a non-negative integer');
  }
  if (!Number.isInteger(pageSize) || pageSize <= 0) {
    throw new Error('pageSize must be a positive integer');
  }
  const pageCount = Math.ceil(totalCount / pageSize);
  if (pageCount > MAX_PAGE_COUNT) {
    throw new Error(`Refusing ${pageCount} pages; raise MAX_PAGE_COUNT deliberately`);
  }
  return Array.from({ length: pageCount }, (_, index) => index * pageSize);
}

/**
 * Stop on a short page or when the served count is exhausted. A full page at
 * the last planned offset still terminates because offset + received reaches
 * totalCount.
 */
export function shouldFetchNextPage(args: {
  offset: number;
  received: number;
  pageSize: number;
  totalCount: number;
}): boolean {
  if (args.received < args.pageSize) return false;
  return args.offset + args.received < args.totalCount;
}

export interface ArcGisPageRequest {
  offset: number;
  pageSize?: number;
  baseQueryUrl?: string;
}

export function buildArcGisPageUrl(request: ArcGisPageRequest): string {
  const url = new URL(request.baseQueryUrl ?? COCT_CADASTRE_QUERY_URL);
  url.searchParams.set('f', 'geojson');
  url.searchParams.set('where', '1=1');
  url.searchParams.set('outFields', COCT_CADASTRE_OUT_FIELDS.join(','));
  url.searchParams.set('returnGeometry', 'true');
  url.searchParams.set('outSR', '4326');
  url.searchParams.set('orderByFields', 'OBJECTID ASC');
  url.searchParams.set('resultOffset', String(request.offset));
  url.searchParams.set('resultRecordCount', String(request.pageSize ?? COCT_CADASTRE_PAGE_SIZE));
  return url.toString();
}

export function buildArcGisCountUrl(baseQueryUrl: string = COCT_CADASTRE_QUERY_URL): string {
  const url = new URL(baseQueryUrl);
  url.searchParams.set('f', 'json');
  url.searchParams.set('where', '1=1');
  url.searchParams.set('returnCountOnly', 'true');
  return url.toString();
}

/** Layer metadata endpoint (copyright text, source description). */
export function buildArcGisLayerMetadataUrl(
  baseQueryUrl: string = COCT_CADASTRE_QUERY_URL
): string {
  const url = new URL(baseQueryUrl);
  url.pathname = url.pathname.replace(/\/query$/, '');
  url.search = '';
  url.searchParams.set('f', 'json');
  return url.toString();
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const rejection = (
  code: CadastreFeatureRejectionCode,
  message: string,
  objectId: string | null = null
): CadastreFeatureRejection => ({ ok: false, code, message, objectId });

type PositionCheck =
  { ok: true } | { ok: false; code: CadastreFeatureRejectionCode; message: string };

function checkPosition(value: unknown): PositionCheck {
  if (
    !Array.isArray(value) ||
    value.length < 2 ||
    typeof value[0] !== 'number' ||
    typeof value[1] !== 'number' ||
    !Number.isFinite(value[0]) ||
    !Number.isFinite(value[1])
  ) {
    return {
      ok: false,
      code: 'INVALID_COORDINATES',
      message: 'Position must be a finite [longitude, latitude] pair',
    };
  }
  const [lng, lat] = value as [number, number];
  if (lng === 0 && lat === 0) {
    return {
      ok: false,
      code: 'NULL_ISLAND',
      message: 'Null Island [0,0] is not a cadastral coordinate',
    };
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    return {
      ok: false,
      code: 'OUT_OF_RANGE',
      message: `Coordinate [${lng},${lat}] is outside EPSG:4326`,
    };
  }
  const insideLng = lng >= WESTERN_CAPE_BOUNDS.minLng && lng <= WESTERN_CAPE_BOUNDS.maxLng;
  const insideLat = lat >= WESTERN_CAPE_BOUNDS.minLat && lat <= WESTERN_CAPE_BOUNDS.maxLat;
  if (!insideLng || !insideLat) {
    const looksSwapped =
      lng >= WESTERN_CAPE_BOUNDS.minLat &&
      lng <= WESTERN_CAPE_BOUNDS.maxLat &&
      lat >= WESTERN_CAPE_BOUNDS.minLng &&
      lat <= WESTERN_CAPE_BOUNDS.maxLng;
    if (looksSwapped) {
      return {
        ok: false,
        code: 'SWAPPED_COORDINATES',
        message: `Coordinate [${lng},${lat}] appears to be [latitude, longitude]`,
      };
    }
    return {
      ok: false,
      code: 'OUTSIDE_WESTERN_CAPE',
      message: `Coordinate [${lng},${lat}] is outside the Western Cape envelope`,
    };
  }
  return { ok: true };
}

function checkRing(value: unknown): PositionCheck {
  if (!Array.isArray(value) || value.length < 4) {
    return {
      ok: false,
      code: 'INVALID_RING',
      message: 'Polygon ring must contain at least four positions',
    };
  }
  for (const position of value) {
    const checked = checkPosition(position);
    if (!checked.ok) return checked;
  }
  const first = value[0] as [number, number];
  const last = value[value.length - 1] as [number, number];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    return { ok: false, code: 'INVALID_RING', message: 'Polygon ring must be closed' };
  }
  return { ok: true };
}

function checkPolygon(value: unknown): PositionCheck {
  if (!Array.isArray(value) || value.length === 0) {
    return {
      ok: false,
      code: 'INVALID_COORDINATES',
      message: 'Polygon must contain at least one ring',
    };
  }
  for (const ring of value) {
    const checked = checkRing(ring);
    if (!checked.ok) return checked;
  }
  return { ok: true };
}

function checkMultiPolygon(value: unknown): PositionCheck {
  if (!Array.isArray(value) || value.length === 0) {
    return {
      ok: false,
      code: 'INVALID_COORDINATES',
      message: 'MultiPolygon must contain at least one polygon',
    };
  }
  for (const polygon of value) {
    const checked = checkPolygon(polygon);
    if (!checked.ok) return checked;
  }
  return { ok: true };
}

/**
 * Validate one ArcGIS GeoJSON feature and reduce its properties to the
 * allowlist. Extra properties are dropped, including any future PII field.
 */
export function normalizeCadastreFeature(input: unknown): CadastreFeatureResult {
  if (!isRecord(input) || input.type !== 'Feature') {
    return rejection('UNSUPPORTED_FEATURE', 'Feature must be a GeoJSON Feature object');
  }
  const rawProperties = input.properties;
  if (!isRecord(rawProperties)) {
    return rejection('MISSING_PROPERTIES', 'Feature properties must be an object');
  }

  const rawObjectId = rawProperties.OBJECTID;
  const objectId =
    typeof rawObjectId === 'number' && Number.isFinite(rawObjectId)
      ? String(rawObjectId)
      : isNonEmptyString(rawObjectId)
        ? rawObjectId.trim()
        : null;
  if (objectId === null) {
    return rejection('MISSING_OBJECTID', 'Feature is missing OBJECTID');
  }
  if (!isNonEmptyString(rawProperties.SG26_CODE)) {
    return rejection('MISSING_SG26_CODE', 'Feature is missing SG26_CODE', objectId);
  }

  const geometry = input.geometry;
  if (!isRecord(geometry)) {
    return rejection('MISSING_GEOMETRY', 'Feature geometry is required', objectId);
  }
  if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') {
    return rejection(
      'UNSUPPORTED_GEOMETRY',
      `Geometry ${String(geometry.type)} is not polygonal`,
      objectId
    );
  }

  const geometryCheck =
    geometry.type === 'Polygon'
      ? checkPolygon(geometry.coordinates)
      : checkMultiPolygon(geometry.coordinates);
  if (!geometryCheck.ok) {
    return rejection(geometryCheck.code, geometryCheck.message, objectId);
  }

  const properties: Record<string, string | number | boolean | null> = {};
  for (const field of COCT_CADASTRE_OUT_FIELDS) {
    if (!(field in rawProperties)) continue;
    const value = rawProperties[field];
    if (value === null || typeof value === 'string' || typeof value === 'boolean') {
      properties[field] = value;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      properties[field] = value;
    }
    // Non-primitive or non-finite values are intentionally dropped.
  }

  return {
    ok: true,
    value: {
      type: 'Feature',
      properties,
      geometry: { type: geometry.type, coordinates: geometry.coordinates },
    },
  };
}

/** Deterministic newline-delimited GeoJSON line for one validated feature. */
export function serializeCadastreFeature(feature: NormalizedCadastreFeature): string {
  return `${JSON.stringify(feature)}\n`;
}

export function formatRejectionReceipt(rejections: CadastreFeatureRejection[], limit = 10): string {
  const codes = [...new Set(rejections.map((item) => item.code))].join(', ');
  const ids = rejections
    .slice(0, limit)
    .map((item) => item.objectId ?? 'unknown')
    .join(', ');
  return `${rejections.length} cadastral feature(s) rejected [${codes}]; first object IDs: ${ids}`;
}

export type CadastreFetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface FetchOptions {
  attempts?: number;
  timeoutMs?: number;
  retryDelayMs?: number;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fetch JSON from ArcGIS with a bounded retry count. Retries only network
 * failures and 429/5xx responses; 4xx contract errors fail immediately.
 */
export async function fetchArcGisJson(
  fetchImpl: CadastreFetch,
  url: string,
  options: FetchOptions = {}
): Promise<unknown> {
  const attempts = options.attempts ?? 3;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const retryDelayMs = options.retryDelayMs ?? 500;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (response.ok) return await response.json();
      if (response.status !== 429 && response.status < 500) {
        throw new Error(`ArcGIS request failed with status ${response.status}`);
      }
      lastError = new Error(`ArcGIS request failed with status ${response.status}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown ArcGIS request error';
      if (/status 4\d\d/.test(message) && !/status 429/.test(message)) throw error;
      lastError = error instanceof Error ? error : new Error(message);
    } finally {
      clearTimeout(timer);
    }

    if (attempt < attempts && retryDelayMs > 0) {
      await delay(retryDelayMs * attempt);
    }
  }

  throw lastError ?? new Error('ArcGIS request failed');
}

export function extractGeoJsonFeatures(payload: unknown): unknown[] {
  if (!isRecord(payload)) {
    throw new Error('ArcGIS response must be a JSON object');
  }
  if (isRecord(payload.error)) {
    const message = isNonEmptyString(payload.error.message)
      ? payload.error.message
      : 'Unknown ArcGIS error';
    throw new Error(`ArcGIS error: ${message}`);
  }
  if (payload.type !== 'FeatureCollection' || !Array.isArray(payload.features)) {
    throw new Error('ArcGIS response is not a GeoJSON FeatureCollection');
  }
  return payload.features;
}

export function extractArcGisCount(payload: unknown): number {
  if (!isRecord(payload) || !Number.isInteger(payload.count) || (payload.count as number) < 0) {
    throw new Error('ArcGIS count response is invalid');
  }
  return payload.count as number;
}

/** Return the publisher copyright text when present, otherwise null. */
export function extractArcGisCopyright(payload: unknown): string | null {
  if (!isRecord(payload) || !isNonEmptyString(payload.copyrightText)) return null;
  return payload.copyrightText.trim();
}
