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
 *     hostname allowlisting (SSRF prevention), upstream timeouts, byte-bounded
 *     in-memory LRU caching, single-flight request coalescing, and caching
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
 *   - OPEN_STAC_TILE_CACHE_* defaults and OpenStacTileFetchOutcome
 *   - createEarthEngineStatusHandler, createEarthEngineCatalogHandler,
 *     createEarthEngineTileHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler, Response)
 *   - ../googleApiUrl.ts (DEFAULT_OPEN_STAC_TILE_BASE_URL,
 *     validateOpenStacTileBaseUrl, resolveEarthEngineMapId,
 *     validateTileCoords, buildOpenStacTileUrl)
 *   - ../http/proxyCoordinator.ts (ProxyLruCache, SingleFlightProxyCoordinator)
 *   - ../http/sendSafeError.ts
 *   - global fetch; optional env OPEN_STAC_TILE_PROVIDER_URL,
 *     OPEN_STAC_TILES_DISABLED
 *
 * DATA FLOW:
 *   Input: unauthenticated HTTP GET; the tile route takes z/x/y params plus a
 *   layerOrYear (or layerId) segment.
 *   Output: JSON status/catalog, image/png tile bytes (with X-Capewise-Cache
 *   HIT/MISS), or a structured 400/502/503 error.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Replaced static Google Earth Engine public map URLs and
 *     inconsistent GEE credential checks with open STAC/COG tile routing and a
 *     single shared readiness check.
 *   - 2026-12-30: Wired byte-bounded ProxyLruCache (64 MiB / 1000 entries /
 *     2 MiB max entry / 1h TTL) and SingleFlightProxyCoordinator into
 *     createEarthEngineTileHandler with per-waiter abort safety and
 *     X-Capewise-Cache HIT/MISS headers.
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

import {
  ProxyLruCache,
  SingleFlightProxyCoordinator,
} from '../http/proxyCoordinator.ts';
import { safeErrorMessage } from '../http/sendSafeError.ts';
import {
  DEFAULT_OPEN_STAC_TILE_BASE_URL,
  GoogleApiValidationError,
  buildOpenStacTileUrl,
  resolveEarthEngineMapId,
  validateOpenStacTileBaseUrl,
  validateTileCoords,
} from '../googleApiUrl.ts';
import type { RequestHandler, Response as ExpressResponse } from 'express';

export const OPEN_STAC_TILE_TIMEOUT_MS = 10_000;
export const OPEN_STAC_TILE_CACHE_CONTROL = 'public, max-age=86400, stale-while-revalidate=604800';
export const OPEN_STAC_TILE_CACHE_MAX_TOTAL_BYTES = 64 * 1024 * 1024; // 64 MiB
export const OPEN_STAC_TILE_CACHE_MAX_ENTRIES = 1000;
export const OPEN_STAC_TILE_CACHE_MAX_ENTRY_BYTES = 2 * 1024 * 1024; // 2 MiB
export const OPEN_STAC_TILE_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

const DISABLED_VALUES = new Set(['disabled', 'off', 'false', 'none', '0']);

export interface OpenStacTileBackendStatus {
  configured: boolean;
  status: 'configured' | 'disabled' | 'unconfigured';
  provider: 'open-stac-cog';
  providerBaseUrl: string | null;
  providerHost: string | null;
  message: string;
}

export type OpenStacTileFetchOutcome =
  | { kind: 'ok'; body: Buffer }
  | { kind: 'upstream_status'; status: number }
  | { kind: 'timeout' }
  | { kind: 'unreachable' }
  | { kind: 'aborted' }
  | { kind: 'retry' };

export interface EarthEngineTileHandlerOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  cache?: ProxyLruCache;
  coordinator?: SingleFlightProxyCoordinator<OpenStacTileFetchOutcome>;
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
export function createEarthEngineStatusHandler(): RequestHandler {
  return (_req, res) => {
    const readiness = resolveOpenStacTileBackendStatus();

    res.json({
      configured: readiness.configured,
      status: readiness.status,
      provider: readiness.provider,
      providerHost: readiness.providerHost,
      message: readiness.message,
      supportedLayers: [
        'sentinel2-ndvi',
        'dynamic-world-landcover',
        'srtm-elevation',
        'landsat-annual',
      ],
      setupGuide: 'https://planetarycomputer.microsoft.com/docs/overview/about',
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

function attachClientAbort(res: ExpressResponse): AbortController {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });
  return controller;
}

function sendOpenStacTileOutcome(
  res: ExpressResponse,
  outcome: OpenStacTileFetchOutcome,
  clientSignal: AbortSignal,
): void {
  if (clientSignal.aborted || res.writableEnded) return;

  switch (outcome.kind) {
    case 'aborted':
    case 'retry':
      return;
    case 'ok':
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', OPEN_STAC_TILE_CACHE_CONTROL);
      res.setHeader('X-Capewise-Cache', 'MISS');
      res.status(200).send(outcome.body);
      return;
    case 'upstream_status': {
      res.setHeader('Cache-Control', 'no-store');
      const statusCode = outcome.status === 503 || outcome.status === 504 ? 503 : 502;
      res.status(statusCode).json({
        error: `Open STAC tile provider returned HTTP ${outcome.status}`,
        code: statusCode === 503 ? 'UPSTREAM_UNAVAILABLE' : 'UPSTREAM_ERROR',
      });
      return;
    }
    case 'timeout':
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json({
        error: 'Open STAC tile provider timed out',
        code: 'UPSTREAM_UNREACHABLE',
      });
      return;
    case 'unreachable':
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json({
        error: 'Open STAC tile provider is unreachable',
        code: 'UPSTREAM_UNREACHABLE',
      });
      return;
  }
}

/**
 * GET /api/earth-engine/tiles/:layerOrYear/:z/:x/:y
 * (also aliased as :layerId) — Open STAC / COG raster tile proxy.
 */
export function createEarthEngineTileHandler(
  options: EarthEngineTileHandlerOptions = {},
): RequestHandler {
  const timeoutMs = options.timeoutMs ?? OPEN_STAC_TILE_TIMEOUT_MS;
  const cache =
    options.cache ??
    new ProxyLruCache({
      maxTotalBytes: OPEN_STAC_TILE_CACHE_MAX_TOTAL_BYTES,
      maxEntries: OPEN_STAC_TILE_CACHE_MAX_ENTRIES,
      maxEntryBytes: OPEN_STAC_TILE_CACHE_MAX_ENTRY_BYTES,
      ttlMs: OPEN_STAC_TILE_CACHE_TTL_MS,
    });
  const coordinator =
    options.coordinator ??
    new SingleFlightProxyCoordinator<OpenStacTileFetchOutcome>(
      { kind: 'aborted' },
      { kind: 'retry' },
    );

  const executeTileFetch = async (
    tileUrl: string,
    upstreamSignal: AbortSignal,
  ): Promise<OpenStacTileFetchOutcome> => {
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = AbortSignal.any([upstreamSignal, timeoutSignal]);

    try {
      const imgRes = await fetchImpl(tileUrl, {
        headers: { Accept: 'image/png' },
        signal,
      });

      if (upstreamSignal.aborted) {
        return { kind: 'aborted' };
      }

      if (!imgRes.ok) {
        return { kind: 'upstream_status', status: imgRes.status };
      }

      const arrayBuffer = await imgRes.arrayBuffer();
      if (upstreamSignal.aborted) {
        return { kind: 'aborted' };
      }

      const body = Buffer.from(arrayBuffer);
      if (imgRes.status === 200) {
        cache.set(tileUrl, {
          contentType: 'image/png',
          body,
          cacheControl: OPEN_STAC_TILE_CACHE_CONTROL,
        });
      }

      return { kind: 'ok', body };
    } catch (err: unknown) {
      if (upstreamSignal.aborted) {
        return { kind: 'aborted' };
      }
      console.error('Open STAC tile proxy error:', err);
      const isTimeout =
        timeoutSignal.aborted ||
        (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'));
      return isTimeout ? { kind: 'timeout' } : { kind: 'unreachable' };
    }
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
    if (!readiness.configured || !readiness.providerBaseUrl) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({
        error: 'Open STAC tile service unavailable',
        configured: false,
        status: readiness.status,
        message: readiness.message,
      });
    }

    let tileUrl: string;
    try {
      tileUrl = buildOpenStacTileUrl({
        mapId,
        z,
        x,
        y,
        baseUrl: readiness.providerBaseUrl,
      });
    } catch (err: unknown) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(400).json({
        error: safeErrorMessage(err, { status: 400 }),
      });
    }

    const cached = cache.get(tileUrl);
    if (cached) {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', OPEN_STAC_TILE_CACHE_CONTROL);
      res.setHeader('X-Capewise-Cache', 'HIT');
      res.status(200).send(cached.body);
      return;
    }

    const clientAbort = attachClientAbort(res);
    const reservation = coordinator.reserveOrJoin(tileUrl, clientAbort.signal);
    if (reservation.role === 'aborted') {
      return;
    }

    if (reservation.role === 'leader') {
      reservation.ticket.start((upstreamSignal) =>
        executeTileFetch(tileUrl, upstreamSignal),
      );
    }

    const outcome = await reservation.promise;
    sendOpenStacTileOutcome(res, outcome, clientAbort.signal);
  };
}
