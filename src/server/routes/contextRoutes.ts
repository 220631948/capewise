/**
 * ============================================================
 * FILE: src/server/routes/contextRoutes.ts
 * PURPOSE:
 *   Handler factories for the public /api/context/* environmental and geospatial
 *   context family (weather, air-quality, fires, seismic, earth-observation).
 *   Extracted verbatim from server.ts as a behavior-preserving modularization
 *   slice: URLs, methods, validation order, response shapes, error contracts,
 *   cache headers, and provenance headers are unchanged.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 lon/lat bounds and reject Null-Island coordinates
 *   - Proxy Open-Meteo weather and air-quality feeds (modelled, tier 1)
 *   - Merge OpenAQ measured stations when fresh and within 10 km
 *   - Parse NASA FIRMS VIIRS CSV into a GeoJSON FeatureCollection
 *   - Filter the USGS monthly quake feed to the Southern Africa envelope
 *   - Delegate Sentinel-2 STAC observation lookups to an injected provider
 *
 * ARCHITECTURE ROLE:
 *   Backend route module for the Express host in server.ts. Registration stays
 *   inline in server.ts (app.get('/api/context/weather', createWeatherHandler()))
 *   so middleware/registration order is untouched and scripts/route-auth-parity.test.ts
 *   keeps asserting against real source text that these paths remain public.
 *
 * KEY ELEMENTS:
 *   - ContextRouteDependencies, StacObservationProvider
 *   - createWeatherHandler, createAirQualityHandler
 *   - createFiresHandler, createSeismicHandler
 *   - createEarthObservationGetHandler, createEarthObservationPostHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler, Response)
 *   - ../services/contextFeedService.ts (ContextFeedService)
 *   - stacSentinelProvider (injected, not imported, so tests stay offline)
 *
 * DATA FLOW:
 *   Input: unauthenticated HTTP GET/POST with lat/lon query or [lon, lat] body.
 *   Output: provider JSON, GeoJSON FeatureCollection, or a structured 400/500/503.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Injected ContextFeedService into weather, air-quality, fires,
 *     and seismic handler factories for SWR caching, single-flight coalescing,
 *     parallel Open-Meteo/OpenAQ lookups, and bounded AbortSignal timeouts.
 *   - Null-Island rejection uses |lon| < 0.001 && |lat| < 0.001; the exact
 *     error strings are contract-bearing and must not drift.
 *   - air-quality answers 503 with reason 'timeout' for ANY throw, not only
 *     timeouts — preserved from the original, do not "fix" it here.
 *   - OpenAQ failures are swallowed by design: modelled data still answers.
 *   - earth-observation maps Spatial*Failure messages to 400, everything else
 *     to 500, so the provider must keep throwing those literal prefixes.
 *
 * AI AGENT NOTES:
 *   - These routes are PUBLIC by design: never add requireAuth()/adminRequireRole()
 *     here, and never move registration out of server.ts without migrating
 *     route-auth-parity.test.ts to executable HTTP behavior tests first.
 *   - Coordinates leave this module as EPSG:4326 [longitude, latitude] only.
 *   - No rate limiter is applied at registration; do not add one silently.
 * ============================================================
 */

import { safeErrorMessage, sendSafeError } from '../http/sendSafeError.ts';
import { ContextFeedService } from '../services/contextFeedService.ts';
import type { RequestHandler, Response } from 'express';

export interface StacObservationProvider {
  getParcelObservation(lon: number, lat: number): Promise<unknown>;
}

export interface ContextRouteDependencies {
  stacProvider: StacObservationProvider;
}

function attachClientAbort(res: Response): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.once('close', onClose);
  return {
    signal: controller.signal,
    cleanup: () => {
      res.off('close', onClose);
    },
  };
}

/** GET /api/context/weather — Open-Meteo current conditions for a coordinate. */
export function createWeatherHandler(
  feedService: ContextFeedService = new ContextFeedService()
): RequestHandler {
  return async (req, res) => {
    const clientAbort = attachClientAbort(res);
    try {
      const lat = parseFloat(req.query.lat as string);
      const lon = parseFloat(req.query.lon as string);

      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
        return res.status(400).json({ error: "Missing or invalid geographic lat/lon parameters" });
      }

      if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
        return res.status(400).json({ error: "SpatialThresholdFailure: Null-Island coordinates rejected" });
      }

      const result = await feedService.getWeather(lat, lon, clientAbort.signal);
      if (clientAbort.signal.aborted || res.writableEnded) return;
      if (result.ok === false) {
        return res.status(result.status).json({ error: result.error });
      }

      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=300'); // 5 min
      return res.json(result.data);
    } catch (err: any) {
      if (clientAbort.signal.aborted || res.writableEnded) return;
      return sendSafeError(res, err);
    } finally {
      clientAbort.cleanup();
    }
  };
}

/** GET /api/context/air-quality — Open-Meteo modelled base, OpenAQ measured when close. */
export function createAirQualityHandler(
  feedService: ContextFeedService = new ContextFeedService()
): RequestHandler {
  return async (req, res) => {
    const clientAbort = attachClientAbort(res);
    try {
      const lat = parseFloat(req.query.lat as string);
      const lon = parseFloat(req.query.lon as string);

      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
        return res.status(400).json({ error: "Missing or invalid geographic lat/lon parameters. Expected EPSG:4326." });
      }
      if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
        return res.status(400).json({ error: "SpatialThresholdFailure: Null-Island coordinates rejected" });
      }

      const payload = await feedService.getAirQuality(lat, lon, clientAbort.signal);
      if (clientAbort.signal.aborted || res.writableEnded) return;

      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=300');
      return res.json(payload);
    } catch (err: unknown) {
      if (clientAbort.signal.aborted || res.writableEnded) return;
      const message = err instanceof Error ? err.message : 'air-quality lookup failed';
      return res.status(503).json({ status: 'unavailable', reason: 'timeout', provider: 'open-meteo-air-quality', message, tier: 1, retrievedAt: new Date().toISOString() });
    } finally {
      clientAbort.cleanup();
    }
  };
}

/** GET /api/context/fires — NASA FIRMS VIIRS NRT hotspots over the Western Cape box. */
export function createFiresHandler(
  feedService: ContextFeedService = new ContextFeedService()
): RequestHandler {
  return async (_req, res) => {
    const clientAbort = attachClientAbort(res);
    try {
      const result = await feedService.getFires(clientAbort.signal);
      if (clientAbort.signal.aborted || res.writableEnded) return;

      if (result.ok && !result.keyless) {
        res.setHeader('content-type', 'application/json');
        res.setHeader('cache-control', 'public, max-age=1800'); // 30 min
      }
      return res.json(result.payload);
    } catch (err: any) {
      if (clientAbort.signal.aborted || res.writableEnded) return;
      res.status(500).json({ error: safeErrorMessage(err), features: [] });
    } finally {
      clientAbort.cleanup();
    }
  };
}

/** GET /api/context/seismic — USGS monthly feed clipped to the Southern Africa envelope. */
export function createSeismicHandler(
  feedService: ContextFeedService = new ContextFeedService()
): RequestHandler {
  return async (_req, res) => {
    const clientAbort = attachClientAbort(res);
    try {
      const result = await feedService.getSeismic(clientAbort.signal);
      if (clientAbort.signal.aborted || res.writableEnded) return;

      if (result.ok === false) {
        return res.status(result.status).json({ error: result.error, features: [] });
      }

      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=900'); // 15 min
      return res.json(result.payload);
    } catch (err: any) {
      if (clientAbort.signal.aborted || res.writableEnded) return;
      res.status(500).json({ error: safeErrorMessage(err), features: [] });
    } finally {
      clientAbort.cleanup();
    }
  };
}

/** GET /api/context/earth-observation?lat=&lon= — Sentinel-2 STAC scene context. */
export function createEarthObservationGetHandler(deps: ContextRouteDependencies): RequestHandler {
  return async (req, res) => {
    try {
      const lat = parseFloat(req.query.lat as string);
      const lon = parseFloat(req.query.lon as string);

      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
        return res.status(400).json({
          error: "SpatialBoundaryFailure: Missing or invalid geographic lat/lon parameters. Latitude [-90, 90], Longitude [-180, 180]."
        });
      }

      if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
        return res.status(400).json({
          error: "SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected."
        });
      }

      const observation = await deps.stacProvider.getParcelObservation(lon, lat);

      res.setHeader('content-type', 'application/json');
      res.setHeader('x-capewise-provenance', 'copernicus-sentinel-stac');
      return res.json(observation);
    } catch (err: any) {
      console.error('[EO-CONTEXT] Observation error:', err);
      const status = err.message?.includes('SpatialThresholdFailure') || err.message?.includes('SpatialBoundaryFailure') ? 400 : 500;
      return res.status(status).json({
        error: safeErrorMessage(err, { status, message: "Failed to retrieve Sentinel-2 Earth Observation context" })
      });
    }
  };
}

/** POST /api/context/earth-observation — same lookup from a [longitude, latitude] body. */
export function createEarthObservationPostHandler(deps: ContextRouteDependencies): RequestHandler {
  return async (req, res) => {
    try {
      const { coordinates } = req.body;

      if (!coordinates || !Array.isArray(coordinates) || coordinates.length !== 2) {
        return res.status(400).json({
          error: "Invalid coordinates. Expected [longitude, latitude] array in EPSG:4326 format."
        });
      }

      const numLon = Number(coordinates[0]);
      const numLat = Number(coordinates[1]);

      if (!Number.isFinite(numLon) || !Number.isFinite(numLat)) {
        return res.status(400).json({
          error: "SpatialBoundaryFailure: Coordinates must be valid finite numbers."
        });
      }

      if (Math.abs(numLon) < 0.001 && Math.abs(numLat) < 0.001) {
        return res.status(400).json({
          error: "SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected."
        });
      }
      if (numLon < -180 || numLon > 180 || numLat < -90 || numLat > 90) {
        return res.status(400).json({
          error: `SpatialBoundaryFailure: Coordinates [${numLon}, ${numLat}] exceed valid geographic bounds.`
        });
      }

      const observation = await deps.stacProvider.getParcelObservation(numLon, numLat);

      res.setHeader('content-type', 'application/json');
      res.setHeader('x-capewise-provenance', 'copernicus-sentinel-stac');
      return res.json(observation);
    } catch (err: any) {
      console.error('[EO-CONTEXT] POST error:', err);
      const status = err.message?.includes('SpatialThresholdFailure') || err.message?.includes('SpatialBoundaryFailure') ? 400 : 500;
      return res.status(status).json({
        error: safeErrorMessage(err, { status, message: "Failed to retrieve Sentinel-2 Earth Observation context" })
      });
    }
  };
}
