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
 *   - Proxy STAC/COG raster tiles via stateless STAC item search + TiTiler
 *     item-tile rendering with strict parameter validation, explicit hostname
 *     allowlisting (SSRF prevention), redirect blocking, image/* Content-Type
 *     validation, bounded chunked payload reading, upstream timeouts, and
 *     caching headers
 *   - Probe both STAC catalog search and tile renderer health in
 *     /api/earth-engine/status and report degraded status on upstream failure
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
 *   - ../googleApiUrl.ts (DEFAULT_OPEN_STAC_API_BASE_URL,
 *     DEFAULT_OPEN_STAC_TILE_BASE_URL, validateOpenStacTileBaseUrl,
 *     resolveEarthEngineMapId, resolveOpenStacTileSpec, validateTileCoords)
 *   - ../stacTileAdapter.ts (StatelessStacTileAdapter, StacUpstreamError)
 *   - ../http/sendSafeError.ts
 *   - global fetch; optional env OPEN_STAC_TILE_PROVIDER_URL,
 *     OPEN_STAC_API_URL, OPEN_STAC_TILES_DISABLED
 *
 * DATA FLOW:
 *   Input: unauthenticated HTTP GET; the tile route takes z/x/y params plus a
 *   layerOrYear (or layerId) segment.
 *   Output: JSON status/catalog, image/png tile bytes, or a structured
 *   400/502/503 error.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Migrated from stateful Planetary Computer mosaic paths to a
 *     stateless STAC item-search tile adapter supporting both Planetary
 *     Computer and generic allowlisted TiTiler hosts, hardened proxy egress
 *     (redirect: 'manual', image/* validation, 2 MiB bounded chunked read),
 *     and added cached STAC + tile renderer health probing to /status.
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
  DEFAULT_OPEN_STAC_API_BASE_URL,
  DEFAULT_OPEN_STAC_TILE_BASE_URL,
  GoogleApiValidationError,
  resolveEarthEngineMapId,
  resolveOpenStacTileSpec,
  validateOpenStacTileBaseUrl,
  validateTileCoords,
} from '../googleApiUrl.ts';
import {
  StacUpstreamError,
  StatelessStacTileAdapter,
  type StacTileProviderAdapter,
} from '../stacTileAdapter.ts';
import type { RequestHandler } from 'express';

export const OPEN_STAC_TILE_TIMEOUT_MS = 10_000;
export const OPEN_STAC_TILE_MAX_BYTES = 2 * 1024 * 1024; // 2 MiB max per tile
export const OPEN_STAC_TILE_CACHE_CONTROL = 'public, max-age=86400, stale-while-revalidate=604800';

const DISABLED_VALUES = new Set(['disabled', 'off', 'false', 'none', '0']);

class TilePayloadTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Open STAC tile payload exceeded maximum allowed size of ${maxBytes} bytes`);
    this.name = 'TilePayloadTooLargeError';
  }
}

export interface OpenStacTileBackendStatus {
  configured: boolean;
  status: 'configured' | 'degraded' | 'disabled' | 'unconfigured';
  provider: 'open-stac-cog';
  providerBaseUrl: string | null;
  providerHost: string | null;
  stacApiBaseUrl: string | null;
  stacApiHost: string | null;
  message: string;
}

export interface EarthEngineStatusHandlerOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  adapter?: StacTileProviderAdapter;
  healthCacheTtlMs?: number;
}

export interface EarthEngineTileHandlerOptions {
  timeoutMs?: number;
  maxTileBytes?: number;
  fetchImpl?: typeof fetch;
  adapter?: StacTileProviderAdapter;
  searchCacheTtlMs?: number;
}

/**
 * Read a fetch response body in bounded chunks up to `maxBytes`.
 * Cancels the upstream stream immediately if the payload exceeds `maxBytes`.
 */
async function readBoundedResponseBody(
  res: globalThis.Response,
  maxBytes: number,
): Promise<Buffer> {
  const rawLength = res.headers?.get?.('content-length');
  if (rawLength !== null && rawLength !== undefined && rawLength !== '') {
    const parsedLength = Number(rawLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      await res.body?.cancel?.().catch(() => {});
      throw new TilePayloadTooLargeError(maxBytes);
    }
  }

  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new TilePayloadTooLargeError(maxBytes);
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }

    return Buffer.concat(chunks, totalBytes);
  }

  const arrayBuffer = await res.arrayBuffer();
  if (arrayBuffer.byteLength > maxBytes) {
    throw new TilePayloadTooLargeError(maxBytes);
  }
  return Buffer.from(arrayBuffer);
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
  const rawStacApiUrl = (env.OPEN_STAC_API_URL ?? '').trim();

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
      stacApiBaseUrl: null,
      stacApiHost: null,
      message: 'Open STAC tile service is disabled by server configuration.',
    };
  }

  const candidateProviderUrl = rawProviderUrl || DEFAULT_OPEN_STAC_TILE_BASE_URL;
  const candidateStacApiUrl = rawStacApiUrl || DEFAULT_OPEN_STAC_API_BASE_URL;
  try {
    const validatedBaseUrl = validateOpenStacTileBaseUrl(candidateProviderUrl);
    const validatedStacApiUrl = validateOpenStacTileBaseUrl(candidateStacApiUrl);
    const providerHost = new URL(validatedBaseUrl).hostname;
    const stacApiHost = new URL(validatedStacApiUrl).hostname;
    return {
      configured: true,
      status: 'configured',
      provider: 'open-stac-cog',
      providerBaseUrl: validatedBaseUrl,
      providerHost,
      stacApiBaseUrl: validatedStacApiUrl,
      stacApiHost,
      message: `Open STAC & COG tile service active via ${providerHost} (no GEE credentials required).`,
    };
  } catch {
    return {
      configured: false,
      status: 'unconfigured',
      provider: 'open-stac-cog',
      providerBaseUrl: null,
      providerHost: null,
      stacApiBaseUrl: null,
      stacApiHost: null,
      message:
        'Configured OPEN_STAC_TILE_PROVIDER_URL or OPEN_STAC_API_URL is invalid or not in the allowed open STAC host list.',
    };
  }
}

/** GET /api/earth-engine/status — open STAC tile backend readiness with live upstream probe. */
export function createEarthEngineStatusHandler(
  options: EarthEngineStatusHandlerOptions = {},
): RequestHandler {
  const timeoutMs = options.timeoutMs ?? OPEN_STAC_TILE_TIMEOUT_MS;
  let cachedAdapterKey = '';
  let cachedAdapter: StacTileProviderAdapter | null = options.adapter ?? null;

  const getAdapter = (stacApiBaseUrl: string, providerBaseUrl: string): StacTileProviderAdapter => {
    if (options.adapter) {
      return options.adapter;
    }
    const key = `${stacApiBaseUrl}|${providerBaseUrl}`;
    if (!cachedAdapter || cachedAdapterKey !== key) {
      cachedAdapterKey = key;
      cachedAdapter = new StatelessStacTileAdapter({
        stacApiBaseUrl,
        tileBaseUrl: providerBaseUrl,
        fetchImpl: options.fetchImpl,
        healthCacheTtlMs: options.healthCacheTtlMs,
      });
    }
    return cachedAdapter;
  };

  return async (_req, res) => {
    const readiness = resolveOpenStacTileBackendStatus();
    const supportedLayers = [
      'sentinel2-ndvi',
      'dynamic-world-landcover',
      'srtm-elevation',
      'landsat-annual',
    ];
    const setupGuide = 'https://planetarycomputer.microsoft.com/docs/overview/about';

    if (!readiness.configured || !readiness.providerBaseUrl || !readiness.stacApiBaseUrl) {
      return res.json({
        configured: readiness.configured,
        status: readiness.status,
        provider: readiness.provider,
        providerHost: readiness.providerHost,
        stacApiHost: readiness.stacApiHost,
        message: readiness.message,
        supportedLayers,
        setupGuide,
      });
    }

    const adapter = getAdapter(readiness.stacApiBaseUrl, readiness.providerBaseUrl);
    const probe = await adapter.checkHealth({ signal: AbortSignal.timeout(timeoutMs) });

    if (!probe.healthy) {
      return res.json({
        configured: false,
        status: 'degraded',
        provider: readiness.provider,
        providerHost: readiness.providerHost,
        stacApiHost: readiness.stacApiHost,
        message: probe.message,
        supportedLayers,
        setupGuide,
        health: {
          stacReachable: probe.stacReachable,
          tileRendererReachable: probe.tileRendererReachable,
          checkedAt: probe.checkedAt,
        },
      });
    }

    return res.json({
      configured: true,
      status: 'configured',
      provider: readiness.provider,
      providerHost: readiness.providerHost,
      stacApiHost: readiness.stacApiHost,
      message: readiness.message,
      supportedLayers,
      setupGuide,
      health: {
        stacReachable: probe.stacReachable,
        tileRendererReachable: probe.tileRendererReachable,
        checkedAt: probe.checkedAt,
      },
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
 * (also aliased as :layerId) — Stateless Open STAC item-search + COG tile proxy.
 */
export function createEarthEngineTileHandler(
  options: EarthEngineTileHandlerOptions = {},
): RequestHandler {
  const timeoutMs = options.timeoutMs ?? OPEN_STAC_TILE_TIMEOUT_MS;
  const maxTileBytes = options.maxTileBytes ?? OPEN_STAC_TILE_MAX_BYTES;
  let cachedAdapterKey = '';
  let cachedAdapter: StacTileProviderAdapter | null = options.adapter ?? null;

  const getAdapter = (stacApiBaseUrl: string, providerBaseUrl: string): StacTileProviderAdapter => {
    if (options.adapter) {
      return options.adapter;
    }
    const key = `${stacApiBaseUrl}|${providerBaseUrl}`;
    if (!cachedAdapter || cachedAdapterKey !== key) {
      cachedAdapterKey = key;
      cachedAdapter = new StatelessStacTileAdapter({
        stacApiBaseUrl,
        tileBaseUrl: providerBaseUrl,
        fetchImpl: options.fetchImpl,
        searchCacheTtlMs: options.searchCacheTtlMs,
      });
    }
    return cachedAdapter;
  };

  return async (req, res) => {
    const rawLayerOrYear = req.params.layerOrYear || req.params.layerId;
    let mapId: string;
    let z: number;
    let x: number;
    let y: number;
    try {
      mapId = resolveEarthEngineMapId(rawLayerOrYear);
      ({ z, x, y } = validateTileCoords(req.params.z, req.params.x, req.params.y));
    } catch (err: unknown) {
      res.setHeader('Cache-Control', 'no-store');
      if (err instanceof GoogleApiValidationError) {
        return res.status(400).json({ error: safeErrorMessage(err, { status: 400 }) });
      }
      return res.status(400).json({ error: 'Invalid satellite tile parameters.' });
    }

    const readiness = resolveOpenStacTileBackendStatus();
    if (!readiness.configured || !readiness.providerBaseUrl || !readiness.stacApiBaseUrl) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({
        error: 'Open STAC tile service unavailable',
        configured: false,
        status: readiness.status,
        message: readiness.message,
      });
    }

    const spec = resolveOpenStacTileSpec(mapId);
    const adapter = getAdapter(readiness.stacApiBaseUrl, readiness.providerBaseUrl);
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;

    try {
      const item = await adapter.searchItem({
        spec,
        z,
        x,
        y,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!item) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(502).json({
          error: 'No open STAC imagery item found covering the requested tile',
          code: 'UPSTREAM_NO_ITEM',
        });
      }

      let tileUrl: string;
      try {
        tileUrl = adapter.buildTileUrl({ spec, item, z, x, y });
      } catch (err: unknown) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(502).json({
          error: safeErrorMessage(err, { status: 502 }),
          code: 'UPSTREAM_INVALID_URL',
        });
      }

      const imgRes = await fetchImpl(tileUrl, {
        headers: { Accept: 'image/png' },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (imgRes.status >= 300 && imgRes.status < 400) {
        await imgRes.body?.cancel?.().catch(() => {});
        res.setHeader('Cache-Control', 'no-store');
        return res.status(502).json({
          error: 'Open STAC tile provider attempted a redirect, which is not permitted',
          code: 'UPSTREAM_REDIRECT_BLOCKED',
        });
      }

      if (!imgRes.ok) {
        await imgRes.body?.cancel?.().catch(() => {});
        res.setHeader('Cache-Control', 'no-store');
        const statusCode = imgRes.status === 503 || imgRes.status === 504 ? 503 : 502;
        return res.status(statusCode).json({
          error: `Open STAC tile provider returned HTTP ${imgRes.status}`,
          code: statusCode === 503 ? 'UPSTREAM_UNAVAILABLE' : 'UPSTREAM_ERROR',
        });
      }

      const contentType = (imgRes.headers?.get?.('content-type') ?? '').trim().toLowerCase();
      if (!contentType.startsWith('image/')) {
        await imgRes.body?.cancel?.().catch(() => {});
        res.setHeader('Cache-Control', 'no-store');
        return res.status(502).json({
          error: 'Open STAC tile provider returned a non-image content type',
          code: 'UPSTREAM_INVALID_CONTENT_TYPE',
        });
      }

      const tileBuffer = await readBoundedResponseBody(imgRes, maxTileBytes);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', OPEN_STAC_TILE_CACHE_CONTROL);
      return res.send(tileBuffer);
    } catch (err: unknown) {
      res.setHeader('Cache-Control', 'no-store');
      if (err instanceof TilePayloadTooLargeError) {
        return res.status(502).json({
          error: err.message,
          code: 'UPSTREAM_PAYLOAD_TOO_LARGE',
        });
      }
      if (err instanceof StacUpstreamError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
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
