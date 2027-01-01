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
 *     parameter validation, SSRF host allowlisting, bounded timeouts, and
 *     caching headers
 *
 * ARCHITECTURE ROLE:
 *   Backend route module for the Express host in server.ts. Registration stays
 *   inline in server.ts so middleware/registration order is untouched and the
 *   route table remains legible in one place.
 *
 * KEY ELEMENTS:
 *   - SUPPORTED_EARTH_ENGINE_LAYERS
 *   - resolveOpenStacTileBackendStatus
 *   - createEarthEngineStatusHandler, createEarthEngineCatalogHandler,
 *     createEarthEngineTileHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - ../googleApiUrl.ts
 *   - ../stacTileAdapters.ts
 *   - ../http/sendSafeError.ts
 *   - global fetch; optional env OPEN_STAC_TILE_PROVIDER_URL,
 *     OPEN_STAC_TILE_FALLBACK_URL, OPEN_STAC_CATALOG_API_URL,
 *     OPEN_STAC_TILES_DISABLED
 *
 * DATA FLOW:
 *   Input: unauthenticated HTTP GET; the tile route takes z/x/y params plus a
 *   layerOrYear (or layerId) segment.
 *   Output: JSON status (with per-layer live probes) / catalog, image/png tile
 *   bytes, or a structured 400/502/503 error.
 *
 * CHANGE NOTES:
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
import type { RequestHandler } from 'express';

export const OPEN_STAC_TILE_TIMEOUT_MS = 10_000;
export const OPEN_STAC_STATUS_PROBE_TTL_MS = 60_000;
export const OPEN_STAC_TILE_CACHE_CONTROL = 'public, max-age=86400, stale-while-revalidate=604800';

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

export interface EarthEngineStatusHandlerOptions {
  timeoutMs?: number;
  probeCacheTtlMs?: number;
  fetchImpl?: typeof fetch;
}

export interface EarthEngineTileHandlerOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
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

/**
 * GET /api/earth-engine/status — open STAC tile backend readiness with cached
 * live per-layer probes and automatic provider failover reporting.
 */
export function createEarthEngineStatusHandler(
  options: EarthEngineStatusHandlerOptions = {},
): RequestHandler {
  const timeoutMs = options.timeoutMs ?? OPEN_STAC_TILE_TIMEOUT_MS;
  const probeCacheTtlMs = options.probeCacheTtlMs ?? OPEN_STAC_STATUS_PROBE_TTL_MS;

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
      return res.json(cachedStatus.payload);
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

      cachedStatus = {
        cacheKey,
        expiresAt: Date.now() + probeCacheTtlMs,
        payload,
      };
      return payload;
    };

    try {
      if (!inFlightProbe || forceRefresh) {
        inFlightProbe = runProbes().finally(() => {
          inFlightProbe = null;
        });
      }
      const payload = await inFlightProbe;
      return res.json(payload);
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

/**
 * GET /api/earth-engine/tiles/:layerOrYear/:z/:x/:y
 * (also aliased as :layerId) — Provider-agnostic Open STAC / COG raster tile proxy.
 */
export function createEarthEngineTileHandler(
  options: EarthEngineTileHandlerOptions = {},
): RequestHandler {
  const timeoutMs = options.timeoutMs ?? OPEN_STAC_TILE_TIMEOUT_MS;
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

    let coordinator: StacTileFailoverCoordinator;
    try {
      coordinator = getChain(readiness.providerBaseUrl);
    } catch (err: unknown) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({
        error: safeErrorMessage(err, { status: 503 }),
        configured: false,
        status: 'unconfigured',
      });
    }

    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    try {
      const result = await coordinator.fetchTile({
        mapId,
        z,
        x,
        y,
        fetchImpl,
        timeoutMs,
      });

      if (!result.ok || !result.body) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(result.status).json({
          error: result.error ?? 'Open STAC tile provider error',
          code: result.code ?? 'UPSTREAM_ERROR',
        });
      }

      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', OPEN_STAC_TILE_CACHE_CONTROL);
      res.setHeader('X-Tile-Provider', result.providerHost);
      res.setHeader('X-Tile-Adapter', result.adapterKind);
      return res.send(result.body);
    } catch (err: unknown) {
      res.setHeader('Cache-Control', 'no-store');
      if (err instanceof GoogleApiValidationError) {
        return res.status(400).json({ error: safeErrorMessage(err, { status: 400 }) });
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
