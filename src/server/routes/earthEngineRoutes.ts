/**
 * ============================================================
 * FILE: src/server/routes/earthEngineRoutes.ts
 * PURPOSE:
 *   Handler factories for the public /api/earth-engine/* family (status,
 *   catalog, tile proxy). Extracted verbatim from server.ts as a
 *   behavior-preserving modularization slice: URLs, the aliased tile route's
 *   array-path form, validation, response shapes, headers, and error contracts
 *   are unchanged.
 *
 * RESPONSIBILITIES:
 *   - Report whether server-side GEE credentials are configured, without
 *     revealing any key material
 *   - Serve the static dataset catalog (resolution, bands, providers)
 *   - Proxy GEE map tiles, resolving a 4-digit year to landsat-annual-<year>
 *   - Fail closed with 503 when unconfigured and 500 on upstream error
 *
 * ARCHITECTURE ROLE:
 *   Backend route module for the Express host in server.ts. Registration stays
 *   inline in server.ts so middleware/registration order is untouched and the
 *   route table remains legible in one place.
 *
 * KEY ELEMENTS:
 *   - createEarthEngineStatusHandler, createEarthEngineCatalogHandler,
 *     createEarthEngineTileHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - ../googleApiUrl.ts (resolveEarthEngineMapId, validateTileCoords, buildEarthEngineTileUrl)
 *   - ../http/sendSafeError.ts
 *   - global fetch; env GOOGLE_EARTH_ENGINE_API, EE_SERVICE_ACCOUNT
 *
 * DATA FLOW:
 *   Input: unauthenticated HTTP GET; the tile route takes z/x/y params plus a
 *   layerOrYear (or layerId) segment.
 *   Output: JSON status/catalog, image/png tile bytes, or a structured 400/503/500.
 *
 * CHANGE NOTES:
 *   - Status reports only the PRESENCE of credentials, never their value. The
 *     env names are public-safe and intentionally echoed in the message.
 *   - The tile handler reads its key at request time, so toggling the env
 *     without a restart changes behavior exactly as before.
 *   - Year detection is /^\d{4}$/ on the first path segment; a non-year layer
 *     id passes through unchanged. `landsat-annual` alone defaults to 2024.
 *   - Malformed layerOrYear/mapId or non-integer/out-of-range z/x/y are
 *     rejected with HTTP 400 before checking credentials or calling fetch.
 *   - The unconfigured 503 returns before any fetch, so no request leaks out
 *     without a key.
 *
 * AI AGENT NOTES:
 *   - These routes are PUBLIC by contract: never add requireAuth()/adminRequireRole().
 *   - Keep the array-path alias on the tile registration in server.ts, but know
 *     what it is worth: :layerOrYear and :layerId are single-segment patterns
 *     differing only in param NAME, so they are structurally equivalent and
 *     removing the second is undetectable at runtime (confirmed by positive
 *     control). What genuinely needs coverage is the handler's
 *     `layerOrYear || layerId` fallback — earthEngineRoutes.test.ts exercises it
 *     by binding :layerId alone.
 *   - Do not log apiKey, and do not add the key to any response body.
 * ============================================================
 */

import { safeErrorMessage, sendSafeError } from '../http/sendSafeError.ts';
import {
  GoogleApiValidationError,
  resolveEarthEngineMapId,
  validateTileCoords,
} from '../googleApiUrl.ts';
import {
  fetchEarthEngineTile,
  isEarthEngineConfigured,
  parseEarthEngineServiceAccount,
  type EarthEngineRuntimeOptions,
} from '../earthEngineService.ts';
import type { RequestHandler } from 'express';

/** GET /api/earth-engine/status — OAuth2 service account readiness, never credential values. */
export function createEarthEngineStatusHandler(options: EarthEngineRuntimeOptions = {}): RequestHandler {
  return (_req, res) => {
    const isConfigured = isEarthEngineConfigured(options.env);

    res.json({
      configured: isConfigured,
      status: isConfigured ? 'configured' : 'unconfigured',
      message: isConfigured
        ? 'Google Earth Engine active on server'
        : 'Server-side GEE Service Account unconfigured. Real-time satellite tiles and zonal stats require a valid EE_SERVICE_ACCOUNT JSON credential in backend .env.',
      supportedLayers: [
        'sentinel2-ndvi',
        'dynamic-world-landcover',
        'srtm-elevation',
        'landsat-annual'
      ],
      setupGuide: 'https://developers.google.com/earth-engine/guides/service_account'
    });
  };
}

/** GET /api/earth-engine/catalog — static dataset metadata. */
export function createEarthEngineCatalogHandler(): RequestHandler {
  return (_req, res) => {
    res.json({
      catalog: [
        {
          id: 'sentinel2-ndvi',
          title: 'Copernicus Sentinel-2 NDVI (Vegetation Index)',
          resolutionMeters: 10,
          revisitDays: 5,
          bands: ['B4_Red', 'B8_NIR'],
          formula: '(NIR - Red) / (NIR + Red)',
          provider: 'European Space Agency (Copernicus) / Google Earth Engine'
        },
        {
          id: 'dynamic-world-landcover',
          title: 'Dynamic World 10m Near Real-Time Land Use',
          resolutionMeters: 10,
          classes: ['water', 'trees', 'grass', 'flooded_vegetation', 'crops', 'shrub_and_scrub', 'built', 'bare', 'snow_and_ice'],
          provider: 'Google / World Resources Institute'
        },
        {
          id: 'srtm-elevation',
          title: 'NASA SRTM 30m Digital Elevation & Slope Model',
          resolutionMeters: 30,
          metrics: ['elevation_m', 'slope_deg', 'aspect_deg'],
          provider: 'NASA / USGS'
        },
        {
          id: 'landsat-annual',
          title: 'USGS Landsat Annual Surface Reflectance (2020-2025)',
          resolutionMeters: 30,
          metrics: ['annual_composite_timeseries'],
          provider: 'USGS / NASA'
        }
      ]
    });
  };
}

/**
 * GET /api/earth-engine/tiles/:layerOrYear/:z/:x/:y
 * (also aliased as :layerId) — GEE REST v1 OAuth2 raster tile proxy.
 */
export function createEarthEngineTileHandler(options: EarthEngineRuntimeOptions = {}): RequestHandler {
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
      if (err instanceof GoogleApiValidationError) {
        return res.status(400).json({ error: safeErrorMessage(err, { status: 400 }) });
      }
      return res.status(400).json({ error: 'Invalid Earth Engine tile parameters.' });
    }

    const serviceAccount = parseEarthEngineServiceAccount(options.env);
    if (!serviceAccount) {
      return res.status(503).json({
        error: 'Google Earth Engine unconfigured on server',
        configured: false,
        message: 'Server-side GEE OAuth2 service account not configured. Please supply a valid EE_SERVICE_ACCOUNT JSON credential in backend .env.'
      });
    }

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
      res.send(tileBytes);
    } catch (err: unknown) {
      const safeMsg = err instanceof Error ? err.message : 'Earth Engine tile fetch failed';
      console.error('Earth Engine tile proxy error:', safeMsg);
      sendSafeError(res, err);
    }
  };
}
