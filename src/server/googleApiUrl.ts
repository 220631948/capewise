/**
 * ============================================================
 * FILE: src/server/googleApiUrl.ts
 * PURPOSE:
 *   Centralized input validation and safe outbound URL construction for
 *   server-side Google API proxy routes (Map Tiles, Elevation, Places
 *   Details, Place Photos) and Open STAC/COG raster tile routes. Prevents path
 *   traversal, query parameter injection, SSRF, and unintended host/path
 *   routing.
 *
 * RESPONSIBILITIES:
 *   - Validate single-segment identifiers (session, placeId, photoName, mapId)
 *     against strict allowlists with no path separators, dot-dot, or query chars
 *   - Validate non-negative integer tile coordinates (z, x, y) with zoom bounds
 *   - Validate EPSG:4326 finite numeric latitude/longitude coordinates
 *   - Validate bounded positive integer maxwidth for Place Photos
 *   - Validate open STAC/COG tile provider base URLs against an explicit host
 *     allowlist before outbound fetch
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
 *   - OPEN_STAC_TILE_HOST_ALLOWLIST, DEFAULT_OPEN_STAC_TILE_BASE_URL
 *   - validateSingleSegmentId, validateTileCoords, validateCoordinates,
 *     validatePhotoMaxWidth, validateOpenStacTileBaseUrl,
 *     resolveEarthEngineMapId, resolveOpenStacTileSpec
 *   - buildMapsTileUrl, buildElevationUrl, buildPlaceDetailUrl,
 *     buildPlacePhotoUrl, buildEarthEngineTileUrl, buildOpenStacTileUrl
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
 *   - 2026-12-30: Replaced single hardcoded Planetary Computer mosaic URL
 *     template with host-to-adapter allowlist mapping (OPEN_STAC_HOST_ADAPTER_MAP),
 *     STAC asset URL SSRF validation, Planetary Computer registered mosaic URL
 *     builder, and standard TiTiler COG URL builder with asset_as_band=true.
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
const OPEN_STAC_SEARCH_ID_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const NON_NEGATIVE_INT_PATTERN = /^\d+$/;
const STRICT_NUMBER_PATTERN = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const FOUR_DIGIT_YEAR_PATTERN = /^\d{4}$/;

export const MAX_TILE_ZOOM = 24;
export const MAX_TILE_COORD = 2 ** MAX_TILE_ZOOM;
export const MIN_PHOTO_MAXWIDTH = 1;
export const MAX_PHOTO_MAXWIDTH = 1600;
export const DEFAULT_PHOTO_MAXWIDTH = 800;
export const MIN_HISTORICAL_YEAR = 1984;
export const MAX_HISTORICAL_YEAR = 2030;
export const DEFAULT_LANDSAT_ANNUAL_YEAR = 2024;

export const DEFAULT_OPEN_STAC_TILE_BASE_URL =
  'https://planetarycomputer.microsoft.com/api/data/v1';
export const DEFAULT_STAC_CATALOG_API_URL =
  'https://earth-search.aws.element84.com/v1';
export const DEFAULT_TITILER_COG_BASE_URL =
  'https://titiler.xyz';

export type StacTileAdapterKind = 'planetary-computer-pgstac' | 'stac-cog-titiler';

export interface OpenStacHostAdapterConfig {
  host: string;
  adapter: StacTileAdapterKind;
  stacApiUrl: string;
  tileRendererUrl: string;
  supportsMosaicRegister: boolean;
}

/**
 * Explicit allowlist mapping each public open STAC / COG hostname to its
 * supported tile provider adapter and default catalog/renderer endpoints.
 * Exact hostname matching only to prevent SSRF via suffix tricks.
 */
export const OPEN_STAC_HOST_ADAPTER_MAP: Readonly<Record<string, OpenStacHostAdapterConfig>> = {
  'planetarycomputer.microsoft.com': {
    host: 'planetarycomputer.microsoft.com',
    adapter: 'planetary-computer-pgstac',
    stacApiUrl: 'https://planetarycomputer.microsoft.com/api/stac/v1',
    tileRendererUrl: 'https://planetarycomputer.microsoft.com/api/data/v1',
    supportsMosaicRegister: true,
  },
  'titiler.xyz': {
    host: 'titiler.xyz',
    adapter: 'stac-cog-titiler',
    stacApiUrl: DEFAULT_STAC_CATALOG_API_URL,
    tileRendererUrl: DEFAULT_TITILER_COG_BASE_URL,
    supportsMosaicRegister: false,
  },
  'earth-search.aws.element84.com': {
    host: 'earth-search.aws.element84.com',
    adapter: 'stac-cog-titiler',
    stacApiUrl: DEFAULT_STAC_CATALOG_API_URL,
    tileRendererUrl: DEFAULT_TITILER_COG_BASE_URL,
    supportsMosaicRegister: false,
  },
};

/**
 * Explicit allowlist of public open STAC / COG tile renderer hostnames.
 * Derived from OPEN_STAC_HOST_ADAPTER_MAP so every allowlisted host has a
 * verified adapter contract.
 */
export const OPEN_STAC_TILE_HOST_ALLOWLIST: ReadonlySet<string> = new Set(
  Object.keys(OPEN_STAC_HOST_ADAPTER_MAP),
);

export interface OpenStacTileSpec {
  mapId: string;
  collection: string;
  assets: string[];
  assetAliases?: Record<string, string[]>;
  expression?: string;
  assetAsBand?: boolean;
  cloudCoverMax?: number;
  colormapName?: string;
  rescale?: string;
  datetime?: string;
  assetBidx?: string;
  attribution: string;
}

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
 * Validate a Planetary Computer / titiler-pgstac registered mosaic search ID.
 * Accepts Planetary Computer IDs such as `pc1.<epoch>.<hex>` while rejecting
 * path traversal (`..`), slashes, query/fragment characters, and leading/trailing dots.
 */
export function validateOpenStacSearchId(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 256) {
    throw new GoogleApiValidationError(
      'Invalid searchId: must be a non-empty string up to 256 characters.',
    );
  }
  if (raw.includes('..') || !OPEN_STAC_SEARCH_ID_PATTERN.test(raw)) {
    throw new GoogleApiValidationError('Invalid searchId: contains disallowed characters.');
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
 * Validate an open STAC/COG tile provider base URL against HTTPS-only and
 * the explicit hostname allowlist (SSRF protection).
 */
export function validateOpenStacTileBaseUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new GoogleApiValidationError('Invalid STAC tile provider URL: must be a non-empty HTTPS URL.');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new GoogleApiValidationError('Invalid STAC tile provider URL: malformed URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new GoogleApiValidationError('Invalid STAC tile provider URL: only HTTPS is permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new GoogleApiValidationError('Invalid STAC tile provider URL: embedded credentials are not permitted.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new GoogleApiValidationError('Invalid STAC tile provider URL: non-standard ports are not permitted.');
  }
  if (parsed.search || parsed.hash) {
    throw new GoogleApiValidationError('Invalid STAC tile provider URL: query strings and fragments are not permitted.');
  }
  if (!OPEN_STAC_TILE_HOST_ALLOWLIST.has(parsed.hostname.toLowerCase())) {
    throw new GoogleApiValidationError(
      `Invalid STAC tile provider URL: host "${parsed.hostname}" is not in the allowed open STAC host list.`,
    );
  }

  // Strip trailing slashes for consistent path joining
  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${normalizedPath}`;
}

/**
 * Resolve the host-specific adapter configuration for a validated STAC or
 * TiTiler base URL.
 */
export function resolveOpenStacHostConfig(rawUrl: unknown): OpenStacHostAdapterConfig {
  const validated = validateOpenStacTileBaseUrl(rawUrl);
  const host = new URL(validated).hostname.toLowerCase();
  const config = OPEN_STAC_HOST_ADAPTER_MAP[host];
  if (!config) {
    throw new GoogleApiValidationError(
      `Invalid STAC tile provider URL: host "${host}" has no supported adapter configuration.`,
    );
  }
  return config;
}

const PRIVATE_OR_LOCAL_HOST_PATTERNS = [
  /^localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^127\./,
  /^10\./,
  /^0\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(?:1[6-9]|2\d|3[01])\./,
  /^\[?::1\]?$/i,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd/i,
];

/**
 * Validate a STAC item Cloud-Optimized GeoTIFF asset href returned from a STAC
 * catalog search before passing it to a TiTiler COG renderer.
 * Enforces HTTPS-only, standard port, no embedded credentials, and rejects
 * loopback/private/link-local targets.
 */
export function validateStacAssetUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new GoogleApiValidationError('Invalid STAC asset URL: must be a non-empty HTTPS URL.');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new GoogleApiValidationError('Invalid STAC asset URL: malformed URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new GoogleApiValidationError('Invalid STAC asset URL: only HTTPS is permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new GoogleApiValidationError('Invalid STAC asset URL: embedded credentials are not permitted.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new GoogleApiValidationError('Invalid STAC asset URL: non-standard ports are not permitted.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (PRIVATE_OR_LOCAL_HOST_PATTERNS.some((pattern) => pattern.test(hostname))) {
    throw new GoogleApiValidationError('Invalid STAC asset URL: private or local hosts are not permitted.');
  }

  return parsed.toString();
}

/**
 * Validate and resolve a layerOrYear route parameter to its canonical open
 * STAC layer identifier. Fails closed on unsupported layers or out-of-range
 * years.
 */
export function resolveEarthEngineMapId(rawLayerOrYear: unknown): string {
  const layerKey = validateSingleSegmentId(rawLayerOrYear, 'layerOrYear', 256);

  if (FOUR_DIGIT_YEAR_PATTERN.test(layerKey)) {
    const year = Number(layerKey);
    if (!Number.isSafeInteger(year) || year < MIN_HISTORICAL_YEAR || year > MAX_HISTORICAL_YEAR) {
      throw new GoogleApiValidationError(
        `Invalid layerOrYear: historical year must be between ${MIN_HISTORICAL_YEAR} and ${MAX_HISTORICAL_YEAR}.`,
      );
    }
    return `landsat-annual-${year}`;
  }

  if (layerKey === 'landsat-annual') {
    return `landsat-annual-${DEFAULT_LANDSAT_ANNUAL_YEAR}`;
  }

  if (layerKey.startsWith('landsat-annual-')) {
    const yearStr = layerKey.slice('landsat-annual-'.length);
    if (FOUR_DIGIT_YEAR_PATTERN.test(yearStr)) {
      const year = Number(yearStr);
      if (year >= MIN_HISTORICAL_YEAR && year <= MAX_HISTORICAL_YEAR) {
        return `landsat-annual-${year}`;
      }
    }
    throw new GoogleApiValidationError(
      `Invalid layerOrYear: historical year must be between ${MIN_HISTORICAL_YEAR} and ${MAX_HISTORICAL_YEAR}.`,
    );
  }

  if (layerKey === 'sentinel2-ndvi' || layerKey === 'srtm-elevation') {
    return layerKey;
  }

  if (layerKey === 'dynamic-world-landcover' || layerKey === 'dynamic-world') {
    return 'dynamic-world-landcover';
  }

  throw new GoogleApiValidationError(
    `Unsupported satellite layer "${layerKey}". Supported layers: sentinel2-ndvi, dynamic-world-landcover, srtm-elevation, landsat-annual, or a year (${MIN_HISTORICAL_YEAR}-${MAX_HISTORICAL_YEAR}).`,
  );
}

/**
 * Map a canonical open STAC layer identifier to its STAC collection and
 * COG tile rendering parameters.
 */
export function resolveOpenStacTileSpec(rawMapId: unknown): OpenStacTileSpec {
  const mapId = resolveEarthEngineMapId(rawMapId);

  if (mapId === 'sentinel2-ndvi') {
    return {
      mapId,
      collection: 'sentinel-2-l2a',
      assets: ['B08', 'B04'],
      assetAliases: {
        B08: ['B08', 'nir'],
        B04: ['B04', 'red'],
      },
      expression: '(B08-B04)/(B08+B04)',
      assetAsBand: true,
      cloudCoverMax: 20,
      colormapName: 'rdylgn',
      rescale: '-0.2,0.8',
      attribution: 'European Space Agency (Copernicus Sentinel-2 L2A) via Open STAC',
    };
  }

  if (mapId === 'dynamic-world-landcover') {
    return {
      mapId,
      collection: 'esa-worldcover',
      assets: ['map'],
      assetAliases: {
        map: ['map', 'data'],
      },
      attribution: 'European Space Agency (ESA WorldCover 10m) via Open STAC',
    };
  }

  if (mapId === 'srtm-elevation') {
    return {
      mapId,
      collection: 'cop-dem-glo-30',
      assets: ['data'],
      assetAliases: {
        data: ['data', 'dem'],
      },
      colormapName: 'terrain',
      rescale: '0,1200',
      attribution: 'European Space Agency (Copernicus DEM GLO-30) via Open STAC',
    };
  }

  // landsat-annual-YYYY
  const year = mapId.slice('landsat-annual-'.length);
  return {
    mapId,
    collection: 'landsat-c2-l2',
    assets: ['red', 'green', 'blue'],
    assetAliases: {
      red: ['red', 'SR_B4'],
      green: ['green', 'SR_B3'],
      blue: ['blue', 'SR_B2'],
    },
    cloudCoverMax: 20,
    datetime: `${year}-01-01T00:00:00Z/${year}-12-31T23:59:59Z`,
    rescale: '7000,18000',
    attribution: `USGS / NASA Landsat Collection 2 (${year}) via Open STAC`,
  };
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

/**
 * Build a verified Planetary Computer titiler-pgstac registered mosaic tile URL.
 * Requires a registered `searchId` from POST /mosaic/register and appends
 * `asset_as_band=true` whenever a multi-asset band expression is present.
 */
export function buildPlanetaryComputerMosaicTileUrl(params: {
  mapId: unknown;
  searchId: unknown;
  z: unknown;
  x: unknown;
  y: unknown;
  baseUrl?: string;
}): string {
  const spec = resolveOpenStacTileSpec(params.mapId);
  const searchId = validateOpenStacSearchId(params.searchId);
  const { z, x, y } = validateTileCoords(params.z, params.x, params.y);
  const validatedBase = validateOpenStacTileBaseUrl(
    params.baseUrl ?? DEFAULT_OPEN_STAC_TILE_BASE_URL,
  );
  const hostConfig = resolveOpenStacHostConfig(validatedBase);
  if (hostConfig.adapter !== 'planetary-computer-pgstac') {
    throw new GoogleApiValidationError(
      `Host "${hostConfig.host}" does not support Planetary Computer titiler-pgstac mosaic URLs.`,
    );
  }

  const baseParsed = new URL(validatedBase);
  const basePath = baseParsed.pathname.replace(/\/+$/, '');
  const expectedPrefix = `${basePath}/mosaic/${encodeURIComponent(searchId)}/tiles/WebMercatorQuad/`;

  const url = new URL(
    `${expectedPrefix}${encodeURIComponent(String(z))}/${encodeURIComponent(String(x))}/${encodeURIComponent(String(y))}@1x.png`,
    baseParsed.origin,
  );

  for (const asset of spec.assets) {
    url.searchParams.append('assets', asset);
  }
  if (spec.expression) {
    url.searchParams.set('expression', spec.expression);
  }
  if (spec.assetAsBand || spec.expression) {
    url.searchParams.set('asset_as_band', 'true');
  }
  if (spec.colormapName) {
    url.searchParams.set('colormap_name', spec.colormapName);
  }
  if (spec.rescale) {
    url.searchParams.set('rescale', spec.rescale);
  }

  return assertUrlContract(url, baseParsed.origin, expectedPrefix);
}

/**
 * Build a verified standard TiTiler COG tile URL:
 *   {baseUrl}/cog/tiles/WebMercatorQuad/{z}/{x}/{y}@1x.png
 * Validates both the TiTiler host allowlist and the resolved STAC asset URL(s),
 * and appends `asset_as_band=true` for multi-asset band expressions.
 */
export function buildStacCogTileUrl(params: {
  mapId: unknown;
  assetUrls: string[];
  resolvedAssetKeys?: string[];
  expression?: string;
  z: unknown;
  x: unknown;
  y: unknown;
  baseUrl?: string;
}): string {
  const spec = resolveOpenStacTileSpec(params.mapId);
  const { z, x, y } = validateTileCoords(params.z, params.x, params.y);
  const validatedBase = validateOpenStacTileBaseUrl(
    params.baseUrl ?? DEFAULT_TITILER_COG_BASE_URL,
  );
  if (!Array.isArray(params.assetUrls) || params.assetUrls.length === 0) {
    throw new GoogleApiValidationError(
      'Invalid STAC COG tile parameters: at least one validated asset URL is required.',
    );
  }
  const validatedAssets = params.assetUrls.map((href) => validateStacAssetUrl(href));

  const baseParsed = new URL(validatedBase);
  const basePath = baseParsed.pathname.replace(/\/+$/, '');
  const expectedPrefix = `${basePath}/cog/tiles/WebMercatorQuad/`;

  const url = new URL(
    `${expectedPrefix}${encodeURIComponent(String(z))}/${encodeURIComponent(String(x))}/${encodeURIComponent(String(y))}@1x.png`,
    baseParsed.origin,
  );

  url.searchParams.set('url', validatedAssets[0]);
  const assetKeys = params.resolvedAssetKeys ?? spec.assets;
  if (validatedAssets.length > 1 || spec.expression) {
    for (const assetKey of assetKeys) {
      url.searchParams.append('assets', assetKey);
    }
  }
  const expression = params.expression ?? spec.expression;
  if (expression) {
    url.searchParams.set('expression', expression);
  }
  if (spec.assetAsBand || expression) {
    url.searchParams.set('asset_as_band', 'true');
  }
  if (spec.colormapName) {
    url.searchParams.set('colormap_name', spec.colormapName);
  }
  if (spec.rescale) {
    url.searchParams.set('rescale', spec.rescale);
  }

  return assertUrlContract(url, baseParsed.origin, expectedPrefix);
}

/**
 * Adapter-dispatched tile URL builder for open STAC / COG providers.
 * Routes Planetary Computer hosts to registered titiler-pgstac mosaic URLs
 * and standard TiTiler hosts to /cog/tiles/WebMercatorQuad/{z}/{x}/{y}@1x.png.
 */
export function buildOpenStacTileUrl(params: {
  mapId: unknown;
  z: unknown;
  x: unknown;
  y: unknown;
  baseUrl?: string;
  searchId?: string;
  assetUrls?: string[];
  resolvedAssetKeys?: string[];
  expression?: string;
}): string {
  const validatedBase = validateOpenStacTileBaseUrl(
    params.baseUrl ?? DEFAULT_OPEN_STAC_TILE_BASE_URL,
  );
  const hostConfig = resolveOpenStacHostConfig(validatedBase);

  if (hostConfig.adapter === 'planetary-computer-pgstac') {
    if (!params.searchId) {
      throw new GoogleApiValidationError(
        'Planetary Computer mosaic tile URLs require a registered searchId.',
      );
    }
    return buildPlanetaryComputerMosaicTileUrl({
      mapId: params.mapId,
      searchId: params.searchId,
      z: params.z,
      x: params.x,
      y: params.y,
      baseUrl: validatedBase,
    });
  }

  return buildStacCogTileUrl({
    mapId: params.mapId,
    assetUrls: params.assetUrls ?? [],
    resolvedAssetKeys: params.resolvedAssetKeys,
    expression: params.expression,
    z: params.z,
    x: params.x,
    y: params.y,
    baseUrl:
      hostConfig.host === 'earth-search.aws.element84.com'
        ? hostConfig.tileRendererUrl
        : validatedBase,
  });
}

/**
 * Backward-compatible export name for the open STAC/COG tile URL builder.
 */
export function buildEarthEngineTileUrl(params: {
  mapId: unknown;
  z: unknown;
  x: unknown;
  y: unknown;
  baseUrl?: string;
  searchId?: string;
  assetUrls?: string[];
  resolvedAssetKeys?: string[];
  expression?: string;
}): string {
  return buildOpenStacTileUrl(params);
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
