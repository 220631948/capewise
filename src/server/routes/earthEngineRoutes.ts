/**
 * ============================================================
 * FILE: src/server/routes/earthEngineRoutes.ts
 * PURPOSE:
 *   Handler factories for the public /api/earth-engine/* family (status,
 *   catalog, tile proxy). Preserves the /api/earth-engine/* URL contract while
 *   routing raster tile requests through provider-agnostic STAC item tiling
 *   adapters (Planetary Computer titiler-pgstac and standard STAC-to-TiTiler
 *   COG) with live per-layer health probes and automatic provider failover.
 *
 * RESPONSIBILITIES:
 *   - Share open STAC tile backend configuration validation across status and
 *     tile handlers so disabled or non-allowlisted hosts fail closed with zero
 *     outbound requests
 *   - Execute cached live per-layer probes on /api/earth-engine/status across
 *     all four satellite layers and report per-layer availability and failover
 *   - Serve the open STAC dataset catalog (Sentinel-2 L2A, ESA WorldCover 10m,
 *     Copernicus DEM GLO-30, USGS/NASA Landsat Collection 2) with honest
 *     attribution
 *   - Proxy STAC/COG raster tiles via StacTileFailoverCoordinator with strict
 *     parameter validation, SSRF host allowlisting, bounded timeouts,
 *     byte-bounded in-memory LRU caching, single-flight request coalescing,
 *     and caching headers
 *   - Return clear HTTP 503 errors only when the open tile provider is
 *     disabled/misconfigured or unreachable
 *
 * ARCHITECTURE ROLE:
 *   Backend route module for the Express host in server.ts. Registration stays
 *   inline in server.ts so middleware/registration order is untouched and the
 *   route table remains legible in one place.
 *
 * KEY ELEMENTS:
 *   - SUPPORTED_EARTH_ENGINE_LAYERS
 *   - resolveOpenStacTileBackendStatus
 *   - OPEN_STAC_TILE_CACHE_* defaults, OpenStacTileFetchOutcome
 *   - createEarthEngineStatusHandler, createEarthEngineCatalogHandler,
 *     createEarthEngineTileHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler, Response)
 *   - ../googleApiUrl.ts
 *   - ../stacTileAdapters.ts
 *   - ../http/proxyCoordinator.ts (ProxyLruCache, SingleFlightProxyCoordinator)
 *   - ../http/sendSafeError.ts
 *   - global fetch; optional env OPEN_STAC_TILE_PROVIDER_URL,
 *     OPEN_STAC_TILE_FALLBACK_URL, OPEN_STAC_CATALOG_API_URL,
 *     OPEN_STAC_TILES_DISABLED
 *
 * DATA FLOW:
 *   Input: unauthenticated HTTP GET; the tile route takes z/x/y params plus a
 *   layerOrYear (or layerId) segment.
 *   Output: JSON status (with per-layer live probes) / catalog, image/png tile
 *   bytes (with X-Capewise-Cache: HIT|MISS, X-Tile-Provider, X-Tile-Adapter),
 *   or a structured 400/502/503 error.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Shortened negative caching for complete STAC outages to 5s
 *     (OPEN_STAC_STATUS_UNAVAILABLE_TTL_MS / unavailableCacheTtlMs) and added
 *     sendStatusResponse() so /api/earth-engine/status returns HTTP 503 on
 *     unavailable payloads and Cache-Control: no-store on degraded,
 *     unavailable, and unconfigured payloads.
 *   - 2026-12-31: Integrated byte-bounded ProxyLruCache and
 *     SingleFlightProxyCoordinator with StacTileFailoverCoordinator while
 *     preserving X-Tile-Provider / X-Tile-Adapter headers and abort propagation.
 *   - 2026-12-30: Wired byte-bounded ProxyLruCache (64 MiB cap, 1000 entries,
 *     2 MiB max entry, 1h TTL) and SingleFlightProxyCoordinator into
 *     createEarthEngineTileHandler with per-waiter client disconnect aborts.
 *   - 2026-12-30: Replaced syntax-only status readiness with cached live
 *     per-layer probes and wired tile proxy through StacTileFailoverCoordinator
 *     supporting both Planetary Computer titiler-pgstac and standard TiTiler
 *     COG adapters.
 *   - 2026-12-29: Replaced static Google Earth Engine public map URLs and
 *     inconsistent GEE credential checks with open STAC/COG tile routing.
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
  resolveEarthEngineMapId,
  resolveOpenStacHostConfig,
  validateOpenStacTileBaseUrl,
  validateTileCoords,
  type StacTileAdapterKind,
} from '../googleApiUrl.ts';
import {
  createStacTileAdapterChain,
  type LayerProbeResult,
  type StacTileFailoverCoordinator,
} from '../stacTileAdapters.ts';
import type { RequestHandler, Response as ExpressResponse } from 'express';

export const OPEN_STAC_TILE_TIMEOUT_MS = 10_000;
export const OPEN_STAC_STATUS_PROBE_TTL_MS = 60_000;
export const OPEN_STAC_STATUS_UNAVAILABLE_TTL_MS = 5_000;
export const OPEN_STAC_TILE_CACHE_CONTROL = 'public, max-age=86400, stale-while-revalidate=604800';
export const OPEN_STAC_TILE_CACHE_MAX_TOTAL_BYTES = 64 * 1024 * 1024; // 64 MiB
export const OPEN_STAC_TILE_CACHE_MAX_ENTRIES = 1000;
export const OPEN_STAC_TILE_CACHE_MAX_ENTRY_BYTES = 2 * 1024 * 1024; // 2 MiB
export const OPEN_STAC_TILE_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

export const SUPPORTED_EARTH_ENGINE_LAYERS = [
  'sentinel2-ndvi',
  'dynamic-world-landcover',
  'srtm-elevation',
  'landsat-annual',
] as const;

const DISABLED_VALUES = new Set(['disabled', 'off', 'false', 'none', '0']);

export interface OpenStacTileBackendStatus {
  configured: boolean;
  status: 'configured' | 'disabled' | 'unconfigured';
  provider: 'open-stac-cog';
  providerBaseUrl: string | null;
  providerHost: string | null;
  adapterKind: StacTileAdapterKind | null;
  message: string;
}

export type OpenStacTileFetchOutcome =
  | {
      kind: 'ok';
      body: Buffer;
      providerHost: string;
      adapterKind: StacTileAdapterKind;
    }
  | {
      kind: 'upstream_error';
      status: number;
      error: string;
      code: string;
    }
  | { kind: 'validation_error'; error: string }
  | { kind: 'timeout' }
  | { kind: 'network_error' }
  | { kind: 'aborted' }
  | { kind: 'retry' };

export interface EarthEngineStatusHandlerOptions {
  timeoutMs?: number;
  probeCacheTtlMs?: number;
  unavailableCacheTtlMs?: number;
  fetchImpl?: typeof fetch;
}

export interface EarthEngineTileHandlerOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  cache?: ProxyLruCache;
  coordinator?: SingleFlightProxyCoordinator<OpenStacTileFetchOutcome>;
}

/**
 * Shared configuration validation for both /api/earth-engine/status and
 * /api/earth-engine/tiles/*. Defaults to Microsoft Planetary Computer with
 * automatic fallback to standard STAC + TiTiler COG when upstream fails.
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
      adapterKind: null,
      message: 'Open STAC tile service is disabled by server configuration.',
    };
  }

  const candidateUrl = rawProviderUrl || DEFAULT_OPEN_STAC_TILE_BASE_URL;
  try {
    const validatedBaseUrl = validateOpenStacTileBaseUrl(candidateUrl);
    const hostConfig = resolveOpenStacHostConfig(validatedBaseUrl);
    return {
      configured: true,
      status: 'configured',
      provider: 'open-stac-cog',
      providerBaseUrl: validatedBaseUrl,
      providerHost: hostConfig.host,
      adapterKind: hostConfig.adapter,
      message: `Open STAC & COG tile service active via ${hostConfig.host} (${hostConfig.adapter}).`,
    };
  } catch {
    return {
      configured: false,
      status: 'unconfigured',
      provider: 'open-stac-cog',
      providerBaseUrl: null,
      providerHost: null,
      adapterKind: null,
      message:
        'Configured OPEN_STAC_TILE_PROVIDER_URL is invalid or not in the allowed open STAC host list.',
    };
  }
}

function buildAdapterCacheKey(
  providerBaseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return [
    providerBaseUrl,
    (env.OPEN_STAC_CATALOG_API_URL ?? '').trim(),
    (env.OPEN_STAC_TILE_FALLBACK_URL ?? '').trim(),
  ].join('|');
}

interface CachedStatusPayload {
  cacheKey: string;
  expiresAt: number;
  payload: Record<string, unknown>;
}

function sendStatusResponse(
  res: ExpressResponse,
  payload: Record<string, unknown>,
): ExpressResponse {
  const status = typeof payload.status === 'string' ? payload.status : undefined;
  if (
    status === 'degraded' ||
    status === 'unavailable' ||
    status === 'unconfigured' ||
    status === 'disabled'
  ) {
    res.setHeader('Cache-Control', 'no-store');
  }
  return res.status(status === 'unavailable' ? 503 : 200).json(payload);
}

/**
 * GET /api/earth-engine/status — open STAC tile backend readiness with cached
 * live per-layer probes and automatic provider failover reporting.
 */
export function createEarthEngineStatusHandler(
  options: EarthEngineStatusHandlerOptions = {},
): RequestHandler {
  const timeoutMs = options.timeoutMs ?? OPEN_STAC_TILE_TIMEOUT_MS;
  const probeCacheTtlMs = options.probeCacheTtlMs ?? OPEN_STAC_STATUS_PROBE_TTL_MS;
  const unavailableCacheTtlMs =
    options.unavailableCacheTtlMs ?? OPEN_STAC_STATUS_UNAVAILABLE_TTL_MS;

  let cachedStatus: CachedStatusPayload | null = null;
  let inFlightProbe: Promise<Record<string, unknown>> | null = null;
  let cachedChainKey: string | null = null;
  let cachedChain: StacTileFailoverCoordinator | null = null;

  const getChain = (providerBaseUrl: string): StacTileFailoverCoordinator => {
    const key = buildAdapterCacheKey(providerBaseUrl);
    if (!cachedChain || cachedChainKey !== key) {
      cachedChain = createStacTileAdapterChain(providerBaseUrl);
      cachedChainKey = key;
    }
    return cachedChain;
  };

  return async (req, res) => {
    const readiness = resolveOpenStacTileBackendStatus();

    if (!readiness.configured || !readiness.providerBaseUrl) {
      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        configured: false,
        status: readiness.status,
        provider: readiness.provider,
        providerHost: null,
        adapterKind: null,
        failoverActive: false,
        availableLayerCount: 0,
        totalLayerCount: SUPPORTED_EARTH_ENGINE_LAYERS.length,
        layers: {},
        message: readiness.message,
        supportedLayers: [...SUPPORTED_EARTH_ENGINE_LAYERS],
        setupGuide: 'https://planetarycomputer.microsoft.com/docs/overview/about',
      });
    }

    const cacheKey = buildAdapterCacheKey(readiness.providerBaseUrl);
    const forceRefresh = req.query?.refresh === 'true' || req.query?.refresh === '1';
    const now = Date.now();

    if (!forceRefresh && cachedStatus && cachedStatus.cacheKey === cacheKey && cachedStatus.expiresAt > now) {
      return sendStatusResponse(res, cachedStatus.payload);
    }

    const runProbes = async (): Promise<Record<string, unknown>> => {
      let coordinator: StacTileFailoverCoordinator;
      try {
        coordinator = getChain(readiness.providerBaseUrl!);
      } catch {
        return {
          configured: false,
          status: 'unconfigured',
          provider: readiness.provider,
          providerHost: null,
          adapterKind: null,
          failoverActive: false,
          availableLayerCount: 0,
          totalLayerCount: SUPPORTED_EARTH_ENGINE_LAYERS.length,
          layers: {},
          message: 'Configured STAC catalog or fallback URL is invalid or not allowlisted.',
          supportedLayers: [...SUPPORTED_EARTH_ENGINE_LAYERS],
          setupGuide: 'https://planetarycomputer.microsoft.com/docs/overview/about',
        };
      }

      const fetchImpl = options.fetchImpl ?? globalThis.fetch;
      const results = await Promise.all(
        SUPPORTED_EARTH_ENGINE_LAYERS.map(async (layerId) => {
          const { probe, failoverUsed } = await coordinator.probeLayer({
            layerId,
            fetchImpl,
            timeoutMs,
          });
          return { layerId, probe, failoverUsed };
        }),
      );

      const layers: Record<string, LayerProbeResult> = {};
      let availableCount = 0;
      let anyFailover = false;
      let activeHost = coordinator.primary.providerHost;
      let activeAdapter = coordinator.primary.kind;

      for (const { layerId, probe, failoverUsed } of results) {
        layers[layerId] = probe;
        if (probe.available) {
          availableCount += 1;
        }
        if (failoverUsed) {
          anyFailover = true;
          activeHost = probe.providerHost;
          activeAdapter = probe.adapterKind;
        }
      }

      const totalCount = SUPPORTED_EARTH_ENGINE_LAYERS.length;
      const allReady = availableCount === totalCount;
      const anyReady = availableCount > 0;
      const overallStatus = allReady
        ? 'configured'
        : anyReady
          ? 'degraded'
          : 'unavailable';

      let message: string;
      if (allReady && !anyFailover) {
        message = `Open STAC & COG tile service active via ${activeHost} (${availableCount}/${totalCount} layers verified).`;
      } else if (allReady && anyFailover) {
        message = `Open STAC & COG tile service active via fallback provider ${activeHost} after primary host ${coordinator.primary.providerHost} failed (${availableCount}/${totalCount} layers verified).`;
      } else if (anyReady) {
        message = `Open STAC & COG tile service partially degraded via ${activeHost} (${availableCount}/${totalCount} layers available).`;
      } else {
        message = `Open STAC & COG tile service unavailable: all ${totalCount} layer probes failed on ${coordinator.primary.providerHost}${coordinator.fallback ? ` and fallback ${coordinator.fallback.providerHost}` : ''}.`;
      }

      const payload: Record<string, unknown> = {
        configured: anyReady,
        status: overallStatus,
        provider: readiness.provider,
        providerHost: activeHost,
        primaryProviderHost: coordinator.primary.providerHost,
        adapterKind: activeAdapter,
        failoverActive: anyFailover,
        availableLayerCount: availableCount,
        totalLayerCount: totalCount,
        layers,
        message,
        supportedLayers: [...SUPPORTED_EARTH_ENGINE_LAYERS],
        setupGuide: 'https://planetarycomputer.microsoft.com/docs/overview/about',
      };

      const cacheTtlMs =
        overallStatus === 'unavailable' ? unavailableCacheTtlMs : probeCacheTtlMs;
      if (cacheTtlMs > 0) {
        cachedStatus = {
          cacheKey,
          expiresAt: Date.now() + cacheTtlMs,
          payload,
        };
      } else {
        cachedStatus = null;
      }
      return payload;
    };

    try {
      if (!inFlightProbe || forceRefresh) {
        inFlightProbe = runProbes().finally(() => {
          inFlightProbe = null;
        });
      }
      const payload = await inFlightProbe;
      return sendStatusResponse(res, payload);
    } catch (err: unknown) {
      console.error('Open STAC status probe error:', err);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({
        configured: false,
        status: 'unavailable',
        provider: readiness.provider,
        providerHost: readiness.providerHost,
        adapterKind: readiness.adapterKind,
        failoverActive: false,
        availableLayerCount: 0,
        totalLayerCount: SUPPORTED_EARTH_ENGINE_LAYERS.length,
        layers: {},
        message: 'Failed to probe Open STAC tile service availability.',
        supportedLayers: [...SUPPORTED_EARTH_ENGINE_LAYERS],
        setupGuide: 'https://planetarycomputer.microsoft.com/docs/overview/about',
      });
    }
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

function sendTileOutcome(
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
      res.setHeader('X-Tile-Provider', outcome.providerHost);
      res.setHeader('X-Tile-Adapter', outcome.adapterKind);
      res.setHeader('X-Capewise-Cache', 'MISS');
      res.status(200).send(outcome.body);
      return;
    case 'upstream_error':
      res.setHeader('Cache-Control', 'no-store');
      res.status(outcome.status).json({
        error: outcome.error,
        code: outcome.code,
      });
      return;
    case 'validation_error':
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).json({ error: outcome.error });
      return;
    case 'timeout':
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json({
        error: 'Open STAC tile provider timed out',
        code: 'UPSTREAM_UNREACHABLE',
      });
      return;
    case 'network_error':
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
 * (also aliased as :layerId) — Provider-agnostic Open STAC / COG raster tile proxy.
 */
export function createEarthEngineTileHandler(
  options: EarthEngineTileHandlerOptions = {},
): RequestHandler {
  const timeoutMs = options.timeoutMs ?? OPEN_STAC_TILE_TIMEOUT_MS;
  const cache =
    options.cache ??
    new ProxyLruCache({
      maxEntries: OPEN_STAC_TILE_CACHE_MAX_ENTRIES,
      maxTotalBytes: OPEN_STAC_TILE_CACHE_MAX_TOTAL_BYTES,
      maxEntryBytes: OPEN_STAC_TILE_CACHE_MAX_ENTRY_BYTES,
      ttlMs: OPEN_STAC_TILE_CACHE_TTL_MS,
    });
  const tileMeta = new Map<
    string,
    { providerHost: string; adapterKind: StacTileAdapterKind }
  >();
  const singleFlight =
    options.coordinator ??
    new SingleFlightProxyCoordinator<OpenStacTileFetchOutcome>(
      { kind: 'aborted' },
      { kind: 'retry' },
    );

  let cachedChainKey: string | null = null;
  let cachedChain: StacTileFailoverCoordinator | null = null;

  const getChain = (providerBaseUrl: string): StacTileFailoverCoordinator => {
    const key = buildAdapterCacheKey(providerBaseUrl);
    if (!cachedChain || cachedChainKey !== key) {
      cachedChain = createStacTileAdapterChain(providerBaseUrl);
      cachedChainKey = key;
    }
    return cachedChain;
  };

  const executeTileFetch = async (
    tileCacheKey: string,
    failoverCoordinator: StacTileFailoverCoordinator,
    mapId: string,
    z: number,
    x: number,
    y: number,
    upstreamSignal: AbortSignal,
  ): Promise<OpenStacTileFetchOutcome> => {
    const baseFetchImpl = options.fetchImpl ?? globalThis.fetch;
    const abortAwareFetch: typeof fetch = (input, init) => {
      const signal = init?.signal
        ? AbortSignal.any([upstreamSignal, init.signal])
        : upstreamSignal;
      return baseFetchImpl(input, { ...init, signal });
    };

    try {
      const result = await failoverCoordinator.fetchTile({
        mapId,
        z,
        x,
        y,
        fetchImpl: abortAwareFetch,
        timeoutMs,
      });

      if (upstreamSignal.aborted) {
        return { kind: 'aborted' };
      }

      if (!result.ok || !result.body) {
        return {
          kind: 'upstream_error',
          status: result.status,
          error: result.error ?? 'Open STAC tile provider error',
          code: result.code ?? 'UPSTREAM_ERROR',
        };
      }

      if (result.status === 200) {
        if (
          cache.set(tileCacheKey, {
            contentType: 'image/png',
            body: result.body,
          })
        ) {
          tileMeta.set(tileCacheKey, {
            providerHost: result.providerHost,
            adapterKind: result.adapterKind,
          });
          if (tileMeta.size > cache.size) {
            const activeKeys = new Set(cache.keys());
            for (const key of tileMeta.keys()) {
              if (!activeKeys.has(key)) {
                tileMeta.delete(key);
              }
            }
          }
        }
      }

      return {
        kind: 'ok',
        body: result.body,
        providerHost: result.providerHost,
        adapterKind: result.adapterKind,
      };
    } catch (err: unknown) {
      if (upstreamSignal.aborted) {
        return { kind: 'aborted' };
      }
      if (err instanceof GoogleApiValidationError) {
        return {
          kind: 'validation_error',
          error: safeErrorMessage(err, { status: 400 }),
        };
      }
      console.error('Open STAC tile proxy error:', err);
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      return isTimeout ? { kind: 'timeout' } : { kind: 'network_error' };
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

    let failoverCoordinator: StacTileFailoverCoordinator;
    try {
      failoverCoordinator = getChain(readiness.providerBaseUrl);
    } catch (err: unknown) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({
        error: safeErrorMessage(err, { status: 503 }),
        configured: false,
        status: 'unconfigured',
      });
    }

    const tileCacheKey = `${buildAdapterCacheKey(readiness.providerBaseUrl)}|${mapId}|${z}|${x}|${y}`;
    const cached = cache.get(tileCacheKey);
    if (cached) {
      const meta = tileMeta.get(tileCacheKey);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', OPEN_STAC_TILE_CACHE_CONTROL);
      res.setHeader('X-Tile-Provider', meta?.providerHost ?? failoverCoordinator.primary.providerHost);
      res.setHeader('X-Tile-Adapter', meta?.adapterKind ?? failoverCoordinator.primary.kind);
      res.setHeader('X-Capewise-Cache', 'HIT');
      return res.status(200).send(cached.body);
    }

    const clientAbort = attachClientAbort(res);
    const reservation = singleFlight.reserveOrJoin(tileCacheKey, clientAbort.signal);
    if (reservation.role === 'aborted') {
      return;
    }

    if (reservation.role === 'leader') {
      reservation.ticket.start((upstreamSignal) =>
        executeTileFetch(tileCacheKey, failoverCoordinator, mapId, z, x, y, upstreamSignal),
      );
    }

    const outcome = await reservation.promise;
    sendTileOutcome(res, outcome, clientAbort.signal);
    return;
  };
}
