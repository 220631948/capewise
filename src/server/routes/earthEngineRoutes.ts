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

import { safeErrorMessage, sendSafeError } from '../http/sendSafeError.ts';
import {
  DEFAULT_OPEN_STAC_TILE_BASE_URL,
  GoogleApiValidationError,
  buildOpenStacTileUrl,
  resolveEarthEngineMapId,
  validateOpenStacTileBaseUrl,
  validateTileCoords,
} from '../googleApiUrl.ts';
import {
  fetchEarthEngineTile,
  isEarthEngineConfigured,
  parseEarthEngineServiceAccount,
  type EarthEngineRuntimeOptions,
} from '../earthEngineService.ts';
import type { RequestHandler } from 'express';

export const OPEN_STAC_TILE_TIMEOUT_MS = 10_000;
export const OPEN_STAC_TILE_CACHE_CONTROL = 'public, max-age=86400, stale-while-revalidate=604800';

const DISABLED_VALUES = new Set(['disabled', 'off', 'false', 'none', '0']);

export interface OpenStacTileBackendStatus {
  configured: boolean;
  status: 'configured' | 'disabled' | 'unconfigured';
  provider: 'open-stac-cog';
  providerBaseUrl: string | null;
  providerHost: string | null;
  message: string;
}

export interface EarthEngineTileHandlerOptions extends EarthEngineRuntimeOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Single shared readiness check for Open STAC fallback across /api/earth-engine/status
 * and /api/earth-engine/tiles/*. Defaults to the public Microsoft Planetary
 * Computer open STAC/COG tile renderer so deployments work out of the box
 * when Google Earth Engine credentials are not configured.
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

/** GET /api/earth-engine/status — GEE OAuth2 primary readiness with Open STAC fallback. */
export function createEarthEngineStatusHandler(options: EarthEngineRuntimeOptions = {}): RequestHandler {
  return (_req, res) => {
    const supportedLayers = [
      'sentinel2-ndvi',
      'dynamic-world-landcover',
      'srtm-elevation',
      'landsat-annual',
    ];

    if (isEarthEngineConfigured(options.env)) {
      return res.json({
        configured: true,
        status: 'configured',
        provider: 'google-earth-engine',
        providerHost: 'earthengine.googleapis.com',
        message: 'Google Earth Engine active on server',
        supportedLayers,
        setupGuide: 'https://developers.google.com/earth-engine/guides/service_account',
      });
    }

    const readiness = resolveOpenStacTileBackendStatus(options.env);
    return res.json({
      configured: readiness.configured,
      status: readiness.status,
      provider: readiness.provider,
      providerHost: readiness.providerHost,
      message: readiness.message,
      supportedLayers,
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
 * (also aliased as :layerId) — GEE REST v1 OAuth2 raster tile proxy when
 * EE_SERVICE_ACCOUNT is configured, falling back to Open STAC / COG tiles.
 */
export function createEarthEngineTileHandler(
  options: EarthEngineTileHandlerOptions = {},
): RequestHandler {
  const timeoutMs = options.timeoutMs ?? OPEN_STAC_TILE_TIMEOUT_MS;

  return async (req, res) => {
    const rawLayerOrYear = req.params.layerOrYear || req.params.layerId;
    let canonicalLayer: string;
    let z: number;
    let x: number;
    let y: number;
    try {
      canonicalLayer = resolveEarthEngineMapId(rawLayerOrYear);
      ({ z, x, y } = validateTileCoords(req.params.z, req.params.x, req.params.y));
    } catch (err: unknown) {
      res.setHeader('Cache-Control', 'no-store');
      if (err instanceof GoogleApiValidationError) {
        return res.status(400).json({ error: safeErrorMessage(err, { status: 400 }) });
      }
      return res.status(400).json({ error: 'Invalid satellite tile parameters.' });
    }

    const serviceAccount = parseEarthEngineServiceAccount(options.env);
    if (serviceAccount) {
      try {
        const tileBytes = await fetchEarthEngineTile({
          sa: serviceAccount,
          layerOrYear: canonicalLayer,
          z,
          x,
          y,
          now: options.now,
          mapSessionTtlMs: options.mapSessionTtlMs,
          timeoutMs: options.timeoutMs,
        });

        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return res.send(tileBytes);
      } catch (err: unknown) {
        const safeMsg = err instanceof Error ? err.message : 'Earth Engine tile fetch failed';
        console.error('Earth Engine tile proxy error:', safeMsg);
        return sendSafeError(res, err);
      }
    }

    const readiness = resolveOpenStacTileBackendStatus(options.env);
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
        mapId: canonicalLayer,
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

    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    try {
      const imgRes = await fetchImpl(tileUrl, {
        headers: { Accept: 'image/png' },
        signal: AbortSignal.timeout(timeoutMs),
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
      return res.send(Buffer.from(arrayBuffer));
    } catch (err: unknown) {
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
