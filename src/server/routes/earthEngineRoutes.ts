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
  buildOpenStacMosaicRegisterPayload,
  buildOpenStacMosaicRegisterUrl,
  buildOpenStacTileUrl,
  resolveEarthEngineMapId,
  validateOpenStacSearchId,
  validateOpenStacTileBaseUrl,
  validateTileCoords,
} from '../googleApiUrl.ts';
import type { RequestHandler } from 'express';

export const OPEN_STAC_TILE_TIMEOUT_MS = 10_000;
export const OPEN_STAC_TILE_CACHE_CONTROL = 'public, max-age=86400, stale-while-revalidate=604800';
export const OPEN_STAC_MOSAIC_CACHE_TTL_MS = 15 * 60 * 1000;
export const OPEN_STAC_STATUS_PROBE_TTL_MS = 60 * 1000;
export const OPEN_STAC_STATUS_DEGRADED_TTL_MS = 15 * 1000;
export const OPEN_STAC_STATUS_PROBE_LAYER = 'dynamic-world-landcover';
export const OPEN_STAC_STATUS_PROBE_TILE = { z: 12, x: 2257, y: 2457 } as const;

const DISABLED_VALUES = new Set(['disabled', 'off', 'false', 'none', '0']);

export interface OpenStacTileBackendStatus {
  configured: boolean;
  status: 'configured' | 'degraded' | 'disabled' | 'unconfigured';
  provider: 'open-stac-cog';
  providerBaseUrl: string | null;
  providerHost: string | null;
  message: string;
}

class OpenStacUpstreamError extends Error {
  readonly upstreamStatus: number;

  constructor(upstreamStatus: number, message: string) {
    super(message);
    this.name = 'OpenStacUpstreamError';
    this.upstreamStatus = upstreamStatus;
  }
}

interface MosaicCacheEntry {
  searchId: string;
  expiresAt: number;
}

export interface OpenStacMosaicRegistryOptions {
  ttlMs?: number;
  now?: () => number;
}

export class OpenStacMosaicRegistry {
  private readonly cache = new Map<string, MosaicCacheEntry>();
  private readonly inFlight = new Map<string, Promise<string>>();
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: OpenStacMosaicRegistryOptions = {}) {
    this.ttlMs = options.ttlMs ?? OPEN_STAC_MOSAIC_CACHE_TTL_MS;
    this.now = options.now ?? (() => Date.now());
  }

  private cacheKey(baseUrl: string, mapId: string): string {
    return `${baseUrl}::${mapId}`;
  }

  invalidate(baseUrl: string, mapId: string, expectedSearchId?: string): void {
    const key = this.cacheKey(baseUrl, mapId);
    const current = this.cache.get(key);
    if (!current) return;
    if (!expectedSearchId || current.searchId === expectedSearchId) {
      this.cache.delete(key);
    }
  }

  clear(): void {
    this.cache.clear();
    this.inFlight.clear();
  }

  async getSearchId(params: {
    baseUrl: string;
    mapId: string;
    fetchImpl: typeof fetch;
    timeoutMs: number;
    forceRefresh?: boolean;
  }): Promise<string> {
    const { baseUrl, mapId, fetchImpl, timeoutMs, forceRefresh = false } = params;
    const key = this.cacheKey(baseUrl, mapId);

    if (!forceRefresh) {
      const cached = this.cache.get(key);
      if (cached && this.now() < cached.expiresAt) {
        return cached.searchId;
      }
    } else {
      this.cache.delete(key);
    }

    const existing = this.inFlight.get(key);
    if (existing) {
      return existing;
    }

    const registerPromise = (async () => {
      const registerUrl = buildOpenStacMosaicRegisterUrl(baseUrl);
      const payload = buildOpenStacMosaicRegisterPayload(mapId);
      const regRes = await fetchImpl(registerUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(Math.max(1, timeoutMs)),
      });

      if (!regRes.ok) {
        throw new OpenStacUpstreamError(
          regRes.status,
          `Open STAC mosaic registration returned HTTP ${regRes.status}`,
        );
      }

      let data: { searchid?: unknown; id?: unknown } | null = null;
      try {
        data = (await regRes.json()) as { searchid?: unknown; id?: unknown };
      } catch {
        throw new OpenStacUpstreamError(502, 'Open STAC mosaic registration returned invalid JSON');
      }

      const rawSearchId = data?.searchid ?? data?.id;
      let searchId: string;
      try {
        searchId = validateOpenStacSearchId(rawSearchId);
      } catch {
        throw new OpenStacUpstreamError(
          502,
          'Open STAC mosaic registration returned an invalid search ID',
        );
      }

      this.cache.set(key, {
        searchId,
        expiresAt: this.now() + this.ttlMs,
      });
      return searchId;
    })();

    this.inFlight.set(key, registerPromise);
    try {
      return await registerPromise;
    } finally {
      if (this.inFlight.get(key) === registerPromise) {
        this.inFlight.delete(key);
      }
    }
  }
}

const defaultMosaicRegistry = new OpenStacMosaicRegistry();

export function createOpenStacMosaicRegistry(
  options?: OpenStacMosaicRegistryOptions,
): OpenStacMosaicRegistry {
  return new OpenStacMosaicRegistry(options);
}

export function resetOpenStacCachesForTesting(): void {
  defaultMosaicRegistry.clear();
}

export interface EarthEngineStatusHandlerOptions {
  timeoutMs?: number;
  probeTtlMs?: number;
  degradedTtlMs?: number;
  fetchImpl?: typeof fetch;
  mosaicRegistry?: OpenStacMosaicRegistry;
  now?: () => number;
}

export interface EarthEngineTileHandlerOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  mosaicRegistry?: OpenStacMosaicRegistry;
}

function createRemainingTimeoutHelper(timeoutMs: number): () => number {
  const deadline = Date.now() + timeoutMs;
  return () => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      const err = new Error('Open STAC tile request timed out');
      err.name = 'TimeoutError';
      throw err;
    }
    return remaining;
  };
}

async function fetchRegisteredTileWithSingleRetry(params: {
  baseUrl: string;
  mapId: string;
  z: number;
  x: number;
  y: number;
  fetchImpl: typeof fetch;
  mosaicRegistry: OpenStacMosaicRegistry;
  remainingMs: () => number;
}): Promise<Response> {
  const { baseUrl, mapId, z, x, y, fetchImpl, mosaicRegistry, remainingMs } = params;

  const searchId = await mosaicRegistry.getSearchId({
    baseUrl,
    mapId,
    fetchImpl,
    timeoutMs: remainingMs(),
  });
  const tileUrl = buildOpenStacTileUrl({ mapId, searchId, z, x, y, baseUrl });
  const imgRes = await fetchImpl(tileUrl, {
    headers: { Accept: 'image/png' },
    signal: AbortSignal.timeout(remainingMs()),
  });

  if (imgRes.status !== 404) {
    return imgRes;
  }

  // Expired mosaic search ID: invalidate and re-register once transparently.
  mosaicRegistry.invalidate(baseUrl, mapId, searchId);
  const refreshedSearchId = await mosaicRegistry.getSearchId({
    baseUrl,
    mapId,
    fetchImpl,
    timeoutMs: remainingMs(),
    forceRefresh: true,
  });
  const retryTileUrl = buildOpenStacTileUrl({
    mapId,
    searchId: refreshedSearchId,
    z,
    x,
    y,
    baseUrl,
  });
  return fetchImpl(retryTileUrl, {
    headers: { Accept: 'image/png' },
    signal: AbortSignal.timeout(remainingMs()),
  });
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

interface StatusProbeResult {
  ok: boolean;
  reason?: string;
  expiresAt: number;
}

const SUPPORTED_LAYERS = [
  'sentinel2-ndvi',
  'dynamic-world-landcover',
  'srtm-elevation',
  'landsat-annual',
] as const;

/** GET /api/earth-engine/status — open STAC tile backend readiness with short-TTL live probe. */
export function createEarthEngineStatusHandler(
  options: EarthEngineStatusHandlerOptions = {},
): RequestHandler {
  const timeoutMs = options.timeoutMs ?? OPEN_STAC_TILE_TIMEOUT_MS;
  const probeTtlMs = options.probeTtlMs ?? OPEN_STAC_STATUS_PROBE_TTL_MS;
  const degradedTtlMs = options.degradedTtlMs ?? OPEN_STAC_STATUS_DEGRADED_TTL_MS;
  const mosaicRegistry = options.mosaicRegistry ?? defaultMosaicRegistry;
  const now = options.now ?? (() => Date.now());

  const probeCache = new Map<string, StatusProbeResult>();
  const probeInFlight = new Map<string, Promise<StatusProbeResult>>();

  const runProbe = (baseUrl: string, fetchImpl: typeof fetch): Promise<StatusProbeResult> => {
    const cached = probeCache.get(baseUrl);
    if (cached && now() < cached.expiresAt) {
      return Promise.resolve(cached);
    }

    const existing = probeInFlight.get(baseUrl);
    if (existing) {
      return existing;
    }

    const promise = (async (): Promise<StatusProbeResult> => {
      try {
        const remainingMs = createRemainingTimeoutHelper(timeoutMs);
        const res = await fetchRegisteredTileWithSingleRetry({
          baseUrl,
          mapId: OPEN_STAC_STATUS_PROBE_LAYER,
          z: OPEN_STAC_STATUS_PROBE_TILE.z,
          x: OPEN_STAC_STATUS_PROBE_TILE.x,
          y: OPEN_STAC_STATUS_PROBE_TILE.y,
          fetchImpl,
          mosaicRegistry,
          remainingMs,
        });
        if (!res.ok) {
          const degraded: StatusProbeResult = {
            ok: false,
            reason: `Upstream tile probe returned HTTP ${res.status}`,
            expiresAt: now() + degradedTtlMs,
          };
          probeCache.set(baseUrl, degraded);
          return degraded;
        }
        const healthy: StatusProbeResult = {
          ok: true,
          expiresAt: now() + probeTtlMs,
        };
        probeCache.set(baseUrl, healthy);
        return healthy;
      } catch (err: unknown) {
        const reason =
          err instanceof OpenStacUpstreamError
            ? err.message
            : err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
              ? 'Upstream tile probe timed out'
              : 'Upstream Open STAC tile provider is unreachable';
        const degraded: StatusProbeResult = {
          ok: false,
          reason,
          expiresAt: now() + degradedTtlMs,
        };
        probeCache.set(baseUrl, degraded);
        return degraded;
      }
    })();

    probeInFlight.set(baseUrl, promise);
    promise.finally(() => {
      if (probeInFlight.get(baseUrl) === promise) {
        probeInFlight.delete(baseUrl);
      }
    });
    return promise;
  };

  return async (_req, res) => {
    const readiness = resolveOpenStacTileBackendStatus();

    if (!readiness.configured || !readiness.providerBaseUrl) {
      return res.json({
        configured: false,
        status: readiness.status,
        provider: readiness.provider,
        providerHost: readiness.providerHost,
        message: readiness.message,
        supportedLayers: [...SUPPORTED_LAYERS],
        setupGuide: 'https://planetarycomputer.microsoft.com/docs/overview/about',
      });
    }

    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const probe = await runProbe(readiness.providerBaseUrl, fetchImpl);

    if (!probe.ok) {
      return res.json({
        configured: false,
        status: 'degraded',
        provider: readiness.provider,
        providerHost: readiness.providerHost,
        message: `Open STAC tile service via ${readiness.providerHost} is degraded: ${probe.reason ?? 'upstream probe failed'}.`,
        supportedLayers: [...SUPPORTED_LAYERS],
        setupGuide: 'https://planetarycomputer.microsoft.com/docs/overview/about',
      });
    }

    return res.json({
      configured: true,
      status: 'configured',
      provider: readiness.provider,
      providerHost: readiness.providerHost,
      message: readiness.message,
      supportedLayers: [...SUPPORTED_LAYERS],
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

/**
 * GET /api/earth-engine/tiles/:layerOrYear/:z/:x/:y
 * (also aliased as :layerId) — Open STAC / COG raster tile proxy.
 */
export function createEarthEngineTileHandler(
  options: EarthEngineTileHandlerOptions = {},
): RequestHandler {
  const timeoutMs = options.timeoutMs ?? OPEN_STAC_TILE_TIMEOUT_MS;
  const mosaicRegistry = options.mosaicRegistry ?? defaultMosaicRegistry;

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

    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    try {
      const remainingMs = createRemainingTimeoutHelper(timeoutMs);
      const imgRes = await fetchRegisteredTileWithSingleRetry({
        baseUrl: readiness.providerBaseUrl,
        mapId,
        z,
        x,
        y,
        fetchImpl,
        mosaicRegistry,
        remainingMs,
      });

      if (!imgRes.ok) {
        res.setHeader('Cache-Control', 'no-store');
        const statusCode = imgRes.status === 503 || imgRes.status === 504 ? 503 : 502;
        return res.status(statusCode).json({
          error: `Open STAC tile provider returned HTTP ${imgRes.status}`,
          code: statusCode === 503 ? 'UPSTREAM_UNAVAILABLE' : 'UPSTREAM_ERROR',
        });
      }

      const arrayBuffer = await imgRes.arrayBuffer();
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', OPEN_STAC_TILE_CACHE_CONTROL);
      res.send(Buffer.from(arrayBuffer));
    } catch (err: unknown) {
      if (err instanceof GoogleApiValidationError) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(400).json({
          error: safeErrorMessage(err, { status: 400 }),
        });
      }
      if (err instanceof OpenStacUpstreamError) {
        res.setHeader('Cache-Control', 'no-store');
        const statusCode = err.upstreamStatus === 503 || err.upstreamStatus === 504 ? 503 : 502;
        return res.status(statusCode).json({
          error: err.message,
          code: statusCode === 503 ? 'UPSTREAM_UNAVAILABLE' : 'UPSTREAM_ERROR',
        });
      }
      console.error('Open STAC tile proxy error:', err);
      res.setHeader('Cache-Control', 'no-store');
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
