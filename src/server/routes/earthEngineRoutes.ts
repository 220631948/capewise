/**
 * ============================================================
 * FILE: src/server/routes/earthEngineRoutes.ts
 * PURPOSE:
 *   Handler factories for the public /api/earth-engine/* family (status,
 *   catalog, tile proxy). Preserves the /api/earth-engine/* URL contract while
 *   routing raster tile requests to open STAC & Cloud-Optimized GeoTIFF (COG)
 *   tile renderers without requiring Google Earth Engine credentials.
 *
 * RESPONSIBILITIES:
 *   - Share a single open STAC tile backend readiness check across status and
 *     tile handlers so both endpoints report identical readiness
 *   - Serve the open STAC dataset catalog (Sentinel-2 L2A, ESA WorldCover 10m,
 *     Copernicus DEM GLO-30, USGS/NASA Landsat Collection 2) with honest
 *     attribution
 *   - Proxy STAC/COG raster tiles with strict parameter validation, explicit
 *     hostname allowlisting (SSRF prevention), upstream timeouts, and caching
 *     headers
 *   - Return clear HTTP 503 errors only when the open tile provider is
 *     disabled/misconfigured or unreachable
 *
 * ARCHITECTURE ROLE:
 *   Backend route module for the Express host in server.ts. Registration stays
 *   inline in server.ts so middleware/registration order is untouched and the
 *   route table remains legible in one place.
 *
 * KEY ELEMENTS:
 *   - resolveOpenStacTileBackendStatus
 *   - createEarthEngineStatusHandler, createEarthEngineCatalogHandler,
 *     createEarthEngineTileHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - ../googleApiUrl.ts (DEFAULT_OPEN_STAC_TILE_BASE_URL,
 *     validateOpenStacTileBaseUrl, resolveEarthEngineMapId,
 *     validateTileCoords, buildOpenStacTileUrl)
 *   - ../http/sendSafeError.ts
 *   - global fetch; optional env OPEN_STAC_TILE_PROVIDER_URL,
 *     OPEN_STAC_TILES_DISABLED
 *
 * DATA FLOW:
 *   Input: unauthenticated HTTP GET; the tile route takes z/x/y params plus a
 *   layerOrYear (or layerId) segment.
 *   Output: JSON status/catalog, image/png tile bytes, or a structured
 *   400/502/503 error.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Registered and cached TiTiler-pgSTAC mosaic search IDs via
 *     OpenStacMosaicRegistry, added 404 search-ID re-registration retry,
 *     hardened outbound fetches (redirect: 'manual', 3xx rejection, image/*
 *     Content-Type check, 2 MiB tile byte cap), and added short-TTL cached
 *     upstream readiness probing to /api/earth-engine/status.
 *   - 2026-12-29: Replaced static Google Earth Engine public map URLs and
 *     inconsistent GEE credential checks with open STAC/COG tile routing and a
 *     single shared readiness check.
 *   - Malformed layerOrYear/mapId, unsupported layer IDs, or non-integer/
 *     out-of-range z/x/y are rejected with HTTP 400 before calling fetch.
 *   - When disabled or configured with a non-allowlisted host, both status and
 *     tiles fail closed without issuing outbound requests.
 *
 * AI AGENT NOTES:
 *   - These routes are PUBLIC by contract: never add requireAuth()/adminRequireRole().
 *   - Keep the /api/earth-engine/tiles/:layerOrYear/:z/:x/:y (and :layerId)
 *     route contract intact for MapPage.tsx and EarthEngineProvider.
 *   - Never echo raw unvalidated environment variable values in responses.
 * ============================================================
 */

import { safeErrorMessage } from '../http/sendSafeError.ts';
import {
  DEFAULT_OPEN_STAC_TILE_BASE_URL,
  GoogleApiValidationError,
  buildOpenStacTileUrl,
  resolveOpenStacTileSpec,
  validateOpenStacTileBaseUrl,
  validateTileCoords,
} from '../googleApiUrl.ts';
import {
  DEFAULT_STATUS_PROBE_TTL_MS,
  OpenStacMosaicRegistrationError,
  defaultOpenStacMosaicRegistry,
  type OpenStacMosaicRegistry,
} from '../openStacMosaicRegistry.ts';
import type { RequestHandler } from 'express';

export const OPEN_STAC_TILE_TIMEOUT_MS = 10_000;
export const OPEN_STAC_TILE_CACHE_CONTROL = 'public, max-age=86400, stale-while-revalidate=604800';
export const MAX_OPEN_STAC_TILE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const OPEN_STAC_STATUS_PROBE_TTL_MS = DEFAULT_STATUS_PROBE_TTL_MS;

const SUPPORTED_LAYERS = [
  'sentinel2-ndvi',
  'dynamic-world-landcover',
  'srtm-elevation',
  'landsat-annual',
] as const;

const OPEN_STAC_SETUP_GUIDE = 'https://planetarycomputer.microsoft.com/docs/overview/about';

const DISABLED_VALUES = new Set(['disabled', 'off', 'false', 'none', '0']);

class TilePayloadTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Open STAC tile response exceeded maximum allowed size (${maxBytes} bytes)`);
    this.name = 'TilePayloadTooLargeError';
  }
}

function isRedirectResponse(res: Response): boolean {
  return res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
}

async function readBoundedTileBytes(imgRes: Response, maxBytes: number): Promise<Buffer> {
  const rawContentLength = imgRes.headers?.get('content-length');
  if (rawContentLength !== null && rawContentLength !== undefined && rawContentLength.trim() !== '') {
    const declaredBytes = Number(rawContentLength);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      imgRes.body?.cancel?.().catch(() => {});
      throw new TilePayloadTooLargeError(maxBytes);
    }
  }

  if (imgRes.body && typeof imgRes.body.getReader === 'function') {
    const reader = imgRes.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new TilePayloadTooLargeError(maxBytes);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    return Buffer.concat(chunks, totalBytes);
  }

  const arrayBuffer = await imgRes.arrayBuffer();
  if (arrayBuffer.byteLength > maxBytes) {
    throw new TilePayloadTooLargeError(maxBytes);
  }
  return Buffer.from(arrayBuffer);
}

export interface OpenStacTileBackendStatus {
  configured: boolean;
  status: 'configured' | 'disabled' | 'unconfigured' | 'degraded';
  provider: 'open-stac-cog';
  providerBaseUrl: string | null;
  providerHost: string | null;
  message: string;
}

export interface EarthEngineStatusHandlerOptions {
  timeoutMs?: number;
  probeCacheTtlMs?: number;
  fetchImpl?: typeof fetch;
  registry?: OpenStacMosaicRegistry;
}

export interface EarthEngineTileHandlerOptions {
  timeoutMs?: number;
  maxTileBytes?: number;
  fetchImpl?: typeof fetch;
  registry?: OpenStacMosaicRegistry;
}

/**
 * Single shared readiness check for both /api/earth-engine/status and
 * /api/earth-engine/tiles/*. Defaults to the public Microsoft Planetary
 * Computer open STAC/COG tile renderer so deployments work out of the box
 * without Google Earth Engine credentials.
 */
export function resolveOpenStacTileBackendStatus(
  env: NodeJS.ProcessEnv = process.env,
): OpenStacTileBackendStatus {
  const disabledFlag = (env.OPEN_STAC_TILES_DISABLED ?? '').trim().toLowerCase();
  const rawProviderUrl = (env.OPEN_STAC_TILE_PROVIDER_URL ?? '').trim();

  if (
    disabledFlag === 'true' ||
    disabledFlag === '1' ||
    (rawProviderUrl.length > 0 && DISABLED_VALUES.has(rawProviderUrl.toLowerCase()))
  ) {
    return {
      configured: false,
      status: 'disabled',
      provider: 'open-stac-cog',
      providerBaseUrl: null,
      providerHost: null,
      message: 'Open STAC tile service is disabled by server configuration.',
    };
  }

  const candidateUrl = rawProviderUrl || DEFAULT_OPEN_STAC_TILE_BASE_URL;
  try {
    const validatedBaseUrl = validateOpenStacTileBaseUrl(candidateUrl);
    const providerHost = new URL(validatedBaseUrl).hostname;
    return {
      configured: true,
      status: 'configured',
      provider: 'open-stac-cog',
      providerBaseUrl: validatedBaseUrl,
      providerHost,
      message: `Open STAC & COG tile service active via ${providerHost} (no GEE credentials required).`,
    };
  } catch {
    return {
      configured: false,
      status: 'unconfigured',
      provider: 'open-stac-cog',
      providerBaseUrl: null,
      providerHost: null,
      message:
        'Configured OPEN_STAC_TILE_PROVIDER_URL is invalid or not in the allowed open STAC host list.',
    };
  }
}

/** GET /api/earth-engine/status — open STAC tile backend readiness. */
export function createEarthEngineStatusHandler(
  options: EarthEngineStatusHandlerOptions = {},
): RequestHandler {
  const timeoutMs = options.timeoutMs ?? OPEN_STAC_TILE_TIMEOUT_MS;
  const probeCacheTtlMs = options.probeCacheTtlMs ?? OPEN_STAC_STATUS_PROBE_TTL_MS;
  const registry = options.registry ?? defaultOpenStacMosaicRegistry;

  return async (_req, res) => {
    const readiness = resolveOpenStacTileBackendStatus();

    if (!readiness.configured || !readiness.providerBaseUrl) {
      return res.json({
        configured: readiness.configured,
        status: readiness.status,
        provider: readiness.provider,
        providerHost: readiness.providerHost,
        message: readiness.message,
        supportedLayers: [...SUPPORTED_LAYERS],
        setupGuide: OPEN_STAC_SETUP_GUIDE,
      });
    }

    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const probe = await registry.probeReadiness(readiness.providerBaseUrl, {
      fetchImpl,
      timeoutMs,
      probeCacheTtlMs,
    });

    if (!probe.ok) {
      return res.json({
        configured: false,
        status: 'degraded',
        provider: readiness.provider,
        providerHost: readiness.providerHost,
        message: probe.message
          ? `Open STAC tile service degraded: ${probe.message}.`
          : 'Open STAC tile service is temporarily unavailable.',
        supportedLayers: [...SUPPORTED_LAYERS],
        setupGuide: OPEN_STAC_SETUP_GUIDE,
      });
    }

    return res.json({
      configured: true,
      status: readiness.status,
      provider: readiness.provider,
      providerHost: readiness.providerHost,
      message: readiness.message,
      supportedLayers: [...SUPPORTED_LAYERS],
      setupGuide: OPEN_STAC_SETUP_GUIDE,
    });
  };
}

/** GET /api/earth-engine/catalog — open STAC satellite dataset metadata. */
export function createEarthEngineCatalogHandler(): RequestHandler {
  return (_req, res) => {
    res.json({
      catalog: [
        {
          id: 'sentinel2-ndvi',
          title: 'Copernicus Sentinel-2 NDVI (Vegetation Index)',
          resolutionMeters: 10,
          revisitDays: 5,
          bands: ['B04_Red', 'B08_NIR'],
          formula: '(NIR - Red) / (NIR + Red)',
          collection: 'sentinel-2-l2a',
          provider: 'European Space Agency (Copernicus) via Open STAC',
        },
        {
          id: 'dynamic-world-landcover',
          title: 'ESA WorldCover 10m Global Land Cover',
          resolutionMeters: 10,
          classes: [
            'tree_cover',
            'shrubland',
            'grassland',
            'cropland',
            'built_up',
            'bare_sparse_vegetation',
            'snow_and_ice',
            'permanent_water_bodies',
            'herbaceous_wetland',
            'mangroves',
            'moss_and_lichen',
          ],
          collection: 'esa-worldcover',
          provider: 'European Space Agency (ESA WorldCover) via Open STAC',
        },
        {
          id: 'srtm-elevation',
          title: 'Copernicus DEM GLO-30 (30m Digital Elevation & Slope)',
          resolutionMeters: 30,
          metrics: ['elevation_m', 'slope_deg', 'aspect_deg'],
          collection: 'cop-dem-glo-30',
          provider: 'European Space Agency (Copernicus DEM GLO-30) via Open STAC',
        },
        {
          id: 'landsat-annual',
          title: 'USGS Landsat Collection 2 Annual Surface Reflectance (1984-2025)',
          resolutionMeters: 30,
          metrics: ['annual_composite_timeseries'],
          collection: 'landsat-c2-l2',
          provider: 'USGS / NASA Landsat Collection 2 via Open STAC',
        },
      ],
    });
  };
}

/**
 * GET /api/earth-engine/tiles/:layerOrYear/:z/:x/:y
 * (also aliased as :layerId) — Open STAC / COG raster tile proxy.
 */
export function createEarthEngineTileHandler(
  options: EarthEngineTileHandlerOptions = {},
): RequestHandler {
  const timeoutMs = options.timeoutMs ?? OPEN_STAC_TILE_TIMEOUT_MS;
  const maxTileBytes = options.maxTileBytes ?? MAX_OPEN_STAC_TILE_BYTES;
  const registry = options.registry ?? defaultOpenStacMosaicRegistry;

  return async (req, res) => {
    const rawLayerOrYear = req.params.layerOrYear || req.params.layerId;
    let spec: ReturnType<typeof resolveOpenStacTileSpec>;
    let z: number;
    let x: number;
    let y: number;
    try {
      spec = resolveOpenStacTileSpec(rawLayerOrYear);
      ({ z, x, y } = validateTileCoords(req.params.z, req.params.x, req.params.y));
    } catch (err: unknown) {
      res.setHeader('Cache-Control', 'no-store');
      if (err instanceof GoogleApiValidationError) {
        return res.status(400).json({ error: safeErrorMessage(err, { status: 400 }) });
      }
      return res.status(400).json({ error: 'Invalid satellite tile parameters.' });
    }

    const readiness = resolveOpenStacTileBackendStatus();
    if (!readiness.configured || !readiness.providerBaseUrl) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({
        error: 'Open STAC tile service unavailable',
        configured: false,
        status: readiness.status,
        message: readiness.message,
      });
    }

    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const providerBaseUrl = readiness.providerBaseUrl;

    const fetchTile = (searchId: string) => {
      const tileUrl = buildOpenStacTileUrl({
        mapId: spec.mapId,
        searchId,
        z,
        x,
        y,
        baseUrl: providerBaseUrl,
      });
      return fetchImpl(tileUrl, {
        headers: { Accept: 'image/png' },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    };

    try {
      let searchId = await registry.getOrRegister(providerBaseUrl, spec, {
        fetchImpl,
        timeoutMs,
      });

      let imgRes = await fetchTile(searchId);

      // Expired upstream mosaic search ID: invalidate and re-register once on 404.
      if (imgRes.status === 404) {
        imgRes.body?.cancel?.().catch(() => {});
        registry.invalidate(providerBaseUrl, spec.mapId, searchId);
        searchId = await registry.getOrRegister(providerBaseUrl, spec, {
          fetchImpl,
          timeoutMs,
        });
        imgRes = await fetchTile(searchId);
      }

      if (isRedirectResponse(imgRes)) {
        imgRes.body?.cancel?.().catch(() => {});
        res.setHeader('Cache-Control', 'no-store');
        return res.status(502).json({
          error: `Open STAC tile provider returned disallowed redirect HTTP ${imgRes.status}`,
          code: 'UPSTREAM_ERROR',
        });
      }

      if (!imgRes.ok) {
        imgRes.body?.cancel?.().catch(() => {});
        res.setHeader('Cache-Control', 'no-store');
        const statusCode = imgRes.status === 503 || imgRes.status === 504 ? 503 : 502;
        return res.status(statusCode).json({
          error: `Open STAC tile provider returned HTTP ${imgRes.status}`,
          code: statusCode === 503 ? 'UPSTREAM_UNAVAILABLE' : 'UPSTREAM_ERROR',
        });
      }

      const rawContentType = (imgRes.headers?.get('content-type') ?? '').trim();
      const mediaType = rawContentType.split(';')[0].trim().toLowerCase();
      if (!mediaType.startsWith('image/')) {
        imgRes.body?.cancel?.().catch(() => {});
        res.setHeader('Cache-Control', 'no-store');
        return res.status(502).json({
          error: 'Open STAC tile provider returned a non-image content type',
          code: 'UPSTREAM_ERROR',
        });
      }

      const tileBuffer = await readBoundedTileBytes(imgRes, maxTileBytes);
      res.setHeader('Content-Type', mediaType);
      res.setHeader('Cache-Control', OPEN_STAC_TILE_CACHE_CONTROL);
      return res.send(tileBuffer);
    } catch (err: unknown) {
      res.setHeader('Cache-Control', 'no-store');
      if (err instanceof TilePayloadTooLargeError) {
        return res.status(502).json({
          error: 'Open STAC tile response exceeded maximum allowed size',
          code: 'UPSTREAM_ERROR',
        });
      }
      if (err instanceof OpenStacMosaicRegistrationError) {
        return res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
        });
      }
      if (err instanceof GoogleApiValidationError) {
        return res.status(400).json({
          error: safeErrorMessage(err, { status: 400 }),
        });
      }
      console.error('Open STAC tile proxy error:', err);
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      return res.status(503).json({
        error: isTimeout
          ? 'Open STAC tile provider timed out'
          : 'Open STAC tile provider is unreachable',
        code: 'UPSTREAM_UNREACHABLE',
      });
    }
  };
}
