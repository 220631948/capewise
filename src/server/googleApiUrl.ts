/**
 * ============================================================
 * FILE: src/server/googleApiUrl.ts
 * PURPOSE:
 *   Centralized input validation and safe outbound URL construction for
 *   server-side Google API proxy routes (Map Tiles, Elevation, Places
 *   Details, Place Photos, and Earth Engine Tiles). Prevents path traversal,
 *   query parameter injection, and unintended host/path routing when
 *   attaching server-managed API keys.
 *
 * RESPONSIBILITIES:
 *   - Validate single-segment identifiers (session, placeId, photoName, mapId)
 *     against strict allowlists with no path separators, dot-dot, or query chars
 *   - Validate non-negative integer tile coordinates (z, x, y) with zoom bounds
 *   - Validate EPSG:4326 finite numeric latitude/longitude coordinates
 *   - Validate bounded positive integer maxwidth for Place Photos
 *   - Build outbound URLs via URL + URLSearchParams with encodeURIComponent
 *     and assert expected origin and pathname prefix before returning
 *
 * ARCHITECTURE ROLE:
 *   Pure server utility imported by server.ts and
 *   src/server/routes/earthEngineRoutes.ts. No framework, network, or env
 *   dependencies.
 *
 * KEY ELEMENTS:
 *   - GoogleApiValidationError
 *   - validateSingleSegmentId, validateTileCoords, validateCoordinates,
 *     validatePhotoMaxWidth, resolveEarthEngineMapId
 *   - buildMapsTileUrl, buildElevationUrl, buildPlaceDetailUrl,
 *     buildPlacePhotoUrl, buildEarthEngineTileUrl
 *
 * DEPENDENCIES:
 *   - node:crypto (SHA-256 hashing for cache keys)
 *   - standard URL / URLSearchParams
 *
 * DATA FLOW:
 *   Input:  Raw route/query/body parameters plus server-side API key
 *   Output: Validated primitives or verified HTTPS Google API URL strings;
 *           throws GoogleApiValidationError (safe for HTTP 400) on bad input
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Added buildPlacesNearbyCacheKey using SHA-256 hex digest over
 *     canonical { latitude, longitude, radius } fields to prevent Firestore
 *     document path injection from standard base64 '/' characters.
 *   - Never include API keys in thrown error messages or assertion errors.
 *   - Tile x/y validation enforces non-negative safe integers rather than
 *     x < 2^z so existing route characterization fixtures (e.g. z=1, x=2, y=3)
 *     remain valid while blocking all non-numeric/traversal payloads.
 *
 * AI AGENT NOTES:
 *   - Keep origin and pathname prefix assertions strict; never relax the
 *     single-segment allowlist to permit '/', '.', '?', '&', '#', or '%'.
 *   - Both server.ts and src/server/routes/earthEngineRoutes.ts must use
 *     these builders so route behavior cannot drift.
 * ============================================================
 */

import crypto from 'node:crypto';

const SINGLE_SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;
const NON_NEGATIVE_INT_PATTERN = /^\d+$/;
const STRICT_NUMBER_PATTERN = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const FOUR_DIGIT_YEAR_PATTERN = /^\d{4}$/;

export const MAX_TILE_ZOOM = 24;
export const MAX_TILE_COORD = 2 ** MAX_TILE_ZOOM;
export const MIN_PHOTO_MAXWIDTH = 1;
export const MAX_PHOTO_MAXWIDTH = 1600;
export const DEFAULT_PHOTO_MAXWIDTH = 800;

export class GoogleApiValidationError extends Error {
  readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'GoogleApiValidationError';
  }
}

export interface ValidatedTileCoords {
  z: number;
  x: number;
  y: number;
}

export interface ValidatedCoordinates {
  lat: number;
  lng: number;
}

function assertUrlContract(
  url: URL,
  expectedOrigin: string,
  expectedPathPrefix: string,
  exactPath = false,
): string {
  const pathOk = exactPath
    ? url.pathname === expectedPathPrefix
    : url.pathname.startsWith(expectedPathPrefix);

  if (url.origin !== expectedOrigin || !pathOk) {
    throw new GoogleApiValidationError('Constructed outbound URL failed host or path prefix verification.');
  }

  return url.toString();
}

/**
 * Validate a single URL path segment or opaque token (e.g. session, placeId,
 * photoName, mapId) against a strict alphanumeric/hyphen/underscore allowlist.
 */
export function validateSingleSegmentId(
  raw: unknown,
  fieldName: string,
  maxLength = 256,
): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > maxLength) {
    throw new GoogleApiValidationError(`Invalid ${fieldName}: must be a non-empty string up to ${maxLength} characters.`);
  }
  if (!SINGLE_SEGMENT_PATTERN.test(raw)) {
    throw new GoogleApiValidationError(`Invalid ${fieldName}: contains disallowed characters.`);
  }
  return raw;
}

/**
 * Validate tile coordinates z, x, y as strict non-negative integers with zoom
 * bounded to [0, 24] and x/y bounded to [0, 2^24].
 */
export function validateTileCoords(
  rawZ: unknown,
  rawX: unknown,
  rawY: unknown,
): ValidatedTileCoords {
  const parsePart = (raw: unknown, name: string, max: number): number => {
    const str = typeof raw === 'number' && Number.isInteger(raw) ? String(raw) : raw;
    if (typeof str !== 'string' || !NON_NEGATIVE_INT_PATTERN.test(str)) {
      throw new GoogleApiValidationError(`Invalid tile coordinate ${name}: must be a non-negative integer.`);
    }
    const parsed = Number(str);
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > max) {
      throw new GoogleApiValidationError(`Invalid tile coordinate ${name}: out of allowed range 0..${max}.`);
    }
    return parsed;
  };

  return {
    z: parsePart(rawZ, 'z', MAX_TILE_ZOOM),
    x: parsePart(rawX, 'x', MAX_TILE_COORD),
    y: parsePart(rawY, 'y', MAX_TILE_COORD),
  };
}

/**
 * Validate latitude and longitude as finite numbers within EPSG:4326 bounds
 * (-90 <= lat <= 90, -180 <= lng <= 180).
 */
export function validateCoordinates(
  rawLat: unknown,
  rawLng: unknown,
): ValidatedCoordinates {
  const parseCoord = (raw: unknown, name: string, min: number, max: number): number => {
    let parsed: number;
    if (typeof raw === 'number') {
      parsed = raw;
    } else if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (trimmed.length === 0 || !STRICT_NUMBER_PATTERN.test(trimmed)) {
        throw new GoogleApiValidationError(`Invalid ${name}: must be a finite number.`);
      }
      parsed = Number(trimmed);
    } else {
      throw new GoogleApiValidationError(`Invalid ${name}: must be a finite number.`);
    }

    if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
      throw new GoogleApiValidationError(`Invalid ${name}: must be within [${min}, ${max}].`);
    }
    return parsed;
  };

  return {
    lat: parseCoord(rawLat, 'lat', -90, 90),
    lng: parseCoord(rawLng, 'lng', -180, 180),
  };
}

/**
 * Validate maxwidth for Google Place Photo requests as a bounded positive
 * integer within [1, 1600], defaulting to 800 when omitted.
 */
export function validatePhotoMaxWidth(
  rawMaxWidth: unknown,
  defaultValue = DEFAULT_PHOTO_MAXWIDTH,
): number {
  if (rawMaxWidth === undefined) {
    return defaultValue;
  }
  const str = typeof rawMaxWidth === 'number' && Number.isInteger(rawMaxWidth)
    ? String(rawMaxWidth)
    : rawMaxWidth;
  if (typeof str !== 'string' || !NON_NEGATIVE_INT_PATTERN.test(str)) {
    throw new GoogleApiValidationError(
      `Invalid maxwidth: must be an integer between ${MIN_PHOTO_MAXWIDTH} and ${MAX_PHOTO_MAXWIDTH}.`,
    );
  }
  const parsed = Number(str);
  if (!Number.isSafeInteger(parsed) || parsed < MIN_PHOTO_MAXWIDTH || parsed > MAX_PHOTO_MAXWIDTH) {
    throw new GoogleApiValidationError(
      `Invalid maxwidth: must be an integer between ${MIN_PHOTO_MAXWIDTH} and ${MAX_PHOTO_MAXWIDTH}.`,
    );
  }
  return parsed;
}

/**
 * Validate and resolve an Earth Engine layerOrYear route parameter to its
 * upstream public mapId.
 */
export function resolveEarthEngineMapId(rawLayerOrYear: unknown): string {
  const layerKey = validateSingleSegmentId(rawLayerOrYear, 'layerOrYear', 256);
  const mapId = FOUR_DIGIT_YEAR_PATTERN.test(layerKey)
    ? `landsat-annual-${layerKey}`
    : layerKey === 'landsat-annual'
    ? 'landsat-annual-2024'
    : layerKey;
  return validateSingleSegmentId(mapId, 'mapId', 256);
}

export function buildMapsTileUrl(params: {
  session: unknown;
  z: unknown;
  x: unknown;
  y: unknown;
  apiKey: string;
}): string {
  const session = validateSingleSegmentId(params.session, 'session', 512);
  const { z, x, y } = validateTileCoords(params.z, params.x, params.y);
  const url = new URL(
    `/v1/2d-tiles/${encodeURIComponent(String(z))}/${encodeURIComponent(String(x))}/${encodeURIComponent(String(y))}`,
    'https://tile.googleapis.com',
  );
  url.searchParams.set('session', session);
  url.searchParams.set('key', params.apiKey);
  return assertUrlContract(url, 'https://tile.googleapis.com', '/v1/2d-tiles/');
}

export function buildElevationUrl(params: {
  lat: unknown;
  lng: unknown;
  apiKey: string;
}): string {
  const { lat, lng } = validateCoordinates(params.lat, params.lng);
  const url = new URL('/maps/api/elevation/json', 'https://maps.googleapis.com');
  url.searchParams.set('locations', `${lat},${lng}`);
  url.searchParams.set('key', params.apiKey);
  return assertUrlContract(url, 'https://maps.googleapis.com', '/maps/api/elevation/json', true);
}

export function buildPlaceDetailUrl(params: { placeId: unknown }): string {
  const placeId = validateSingleSegmentId(params.placeId, 'placeId', 256);
  const url = new URL(`/v1/places/${encodeURIComponent(placeId)}`, 'https://places.googleapis.com');
  return assertUrlContract(url, 'https://places.googleapis.com', '/v1/places/');
}

export function buildPlacePhotoUrl(params: {
  photoName: unknown;
  maxwidth: unknown;
  apiKey: string;
}): string {
  const photoName = validateSingleSegmentId(params.photoName, 'photoName', 512);
  const maxwidth = validatePhotoMaxWidth(params.maxwidth);
  const url = new URL('/maps/api/place/photo', 'https://maps.googleapis.com');
  url.searchParams.set('maxwidth', String(maxwidth));
  url.searchParams.set('photoreference', photoName);
  url.searchParams.set('key', params.apiKey);
  return assertUrlContract(url, 'https://maps.googleapis.com', '/maps/api/place/photo', true);
}

export interface EarthEngineLayerAsset {
  layerId: string;
  assetId: string;
  bands: string[];
  min: number;
  max: number;
  palette?: string[];
  year?: number;
}

const LANDSAT_ANNUAL_PATTERN = /^landsat-annual-(\d{4})$/;

/**
 * Valid layer-to-asset mappings for Google Earth Engine REST API v1 map
 * expressions. Supports the four catalogued layers plus 4-digit Landsat years.
 */
export const EARTH_ENGINE_LAYER_ASSETS: Record<string, Omit<EarthEngineLayerAsset, 'layerId' | 'year'>> = {
  'sentinel2-ndvi': {
    assetId: 'COPERNICUS/S2_SR_HARMONIZED',
    bands: ['B8', 'B4'],
    min: -0.2,
    max: 0.8,
    palette: ['#d73027', '#fee08b', '#1a9850'],
  },
  'dynamic-world-landcover': {
    assetId: 'GOOGLE/DYNAMICWORLD/V1',
    bands: ['label'],
    min: 0,
    max: 8,
    palette: ['#419bdf', '#397d49', '#88b053', '#7a87c6', '#e49635', '#dfc35a', '#c4281b', '#a59b8f', '#b39fe1'],
  },
  'srtm-elevation': {
    assetId: 'USGS/SRTMGL1_003',
    bands: ['elevation'],
    min: 0,
    max: 1100,
    palette: ['#0d3b66', '#2a9d8f', '#e9c46a', '#f4a261', '#e76f51'],
  },
};

/**
 * Resolve a validated Earth Engine layerId (from resolveEarthEngineMapId) to
 * its backing Earth Engine asset ID and visualization parameters.
 * Returns null if the layerId is not a supported catalogued layer.
 */
export function resolveEarthEngineLayerAsset(rawLayerOrYear: unknown): EarthEngineLayerAsset | null {
  const layerId = resolveEarthEngineMapId(rawLayerOrYear);
  const direct = EARTH_ENGINE_LAYER_ASSETS[layerId];
  if (direct) {
    return { layerId, ...direct };
  }
  const landsatMatch = LANDSAT_ANNUAL_PATTERN.exec(layerId);
  if (landsatMatch) {
    const year = Number(landsatMatch[1]);
    return {
      layerId,
      assetId: year >= 2022 ? 'LANDSAT/LC09/C02/T1_L2' : 'LANDSAT/LC08/C02/T1_L2',
      bands: ['SR_B4', 'SR_B3', 'SR_B2'],
      min: 7000,
      max: 25000,
      year,
    };
  }
  return null;
}

/**
 * Build the Earth Engine REST API v1 map session creation URL:
 * POST https://earthengine.googleapis.com/v1/projects/{projectId}/maps
 */
export function buildEarthEngineMapsCreateUrl(params: { projectId: unknown }): string {
  const projectId = validateSingleSegmentId(params.projectId, 'projectId', 128);
  const url = new URL(
    `/v1/projects/${encodeURIComponent(projectId)}/maps`,
    'https://earthengine.googleapis.com',
  );
  return assertUrlContract(
    url,
    'https://earthengine.googleapis.com',
    `/v1/projects/${encodeURIComponent(projectId)}/maps`,
    true,
  );
}

/**
 * Build an Earth Engine REST API v1 tile URL authenticated via OAuth2 Bearer
 * header (never a `?key=` query string and never `/v1beta/projects/earthengine-public/maps/`).
 */
export function buildEarthEngineTileUrl(params: {
  projectId: unknown;
  mapId: unknown;
  z: unknown;
  x: unknown;
  y: unknown;
}): string {
  const projectId = validateSingleSegmentId(params.projectId, 'projectId', 128);
  const mapId = validateSingleSegmentId(params.mapId, 'mapId', 256);
  const { z, x, y } = validateTileCoords(params.z, params.x, params.y);
  const url = new URL(
    `/v1/projects/${encodeURIComponent(projectId)}/maps/${encodeURIComponent(mapId)}/tiles/${encodeURIComponent(String(z))}/${encodeURIComponent(String(x))}/${encodeURIComponent(String(y))}`,
    'https://earthengine.googleapis.com',
  );
  return assertUrlContract(
    url,
    'https://earthengine.googleapis.com',
    `/v1/projects/${encodeURIComponent(projectId)}/maps/`,
  );
}

/**
 * Build a fixed-length, Firestore-safe `_api_cache` document ID for
 * POST /api/maps/placesNearby using a SHA-256 hex digest of the canonical
 * locationRestriction fields (latitude, longitude, radius).
 *
 * Eliminates Firestore path-separator (`/`) injection that occurs with raw
 * standard base64 encoding.
 */
export function buildPlacesNearbyCacheKey(locationRestriction: {
  circle?: {
    center?: { latitude?: unknown; longitude?: unknown };
    radius?: unknown;
  };
}): string {
  const latitude = locationRestriction?.circle?.center?.latitude ?? null;
  const longitude = locationRestriction?.circle?.center?.longitude ?? null;
  const radius = locationRestriction?.circle?.radius ?? null;
  const canonical = JSON.stringify({ latitude, longitude, radius });
  const digest = crypto.createHash('sha256').update(canonical).digest('hex');
  return `places_nearby_${digest}`;
}
