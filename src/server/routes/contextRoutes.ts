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
 *   - express (RequestHandler)
 *   - global fetch; env OPENAQ_API_KEY, FIRMS_MAP_KEY, NODE_ENV
 *   - stacSentinelProvider (injected, not imported, so tests stay offline)
 *
 * DATA FLOW:
 *   Input: unauthenticated HTTP GET/POST with lat/lon query or [lon, lat] body.
 *   Output: provider JSON, GeoJSON FeatureCollection, or a structured 400/500/503.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: createFiresHandler() now delegates to the shared server-side
 *     firmsLoader and emits acq_date, acq_time, acq_datetime, and bright_ti4
 *     alongside brightness, confidence, and satellite while preserving HTTP 503
 *     fail-loud contracts.
 *   - 2026-12-28: createFiresHandler() now returns HTTP 503 with structured
 *     unavailable provenance when FIRMS_MAP_KEY is unset or NASA FIRMS fails,
 *     and both createFiresHandler() and createSeismicHandler() attach
 *     AbortSignal.timeout to upstream fetches.
 *   - Null-Island rejection uses |lon| < 0.001 && |lat| < 0.001, per §3 of the
 *     handbook; the exact error strings are contract-bearing and must not drift.
 *   - air-quality answers 503 with reason 'timeout' for ANY throw, not only
 *     timeouts — preserved from the original, do not "fix" it here.
 *   - OpenAQ failures are swallowed by design: modelled data still answers.
 *   - earth-observation maps Spatial*Failure messages to 400, everything else
 *     to 500, so the provider must keep throwing those literal prefixes.
 *   - 2026-12-29: Validated OpenAQ v3 /locations and /latest responses with Zod,
 *     mapped flat sensorsId readings via loc.sensors, switched station distance
 *     to haversineKilometers, and gated measured badge promotion on at least one
 *     finite pollutant value.
 *   - 2026-12-29: Guarded earth-observation GET/POST against null, undefined,
 *     and UNAVAILABLE / data:null GovernedResponse payloads (returns HTTP 503
 *     with status: 'unavailable' and omits x-capewise-provenance).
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
import type { RequestHandler, Response } from 'express';
import {
  fetchMeasuredOpenAqStation,
  type MeasuredAirQualityStation,
} from '../connectors/openAqV3Connector.ts';
import { FirmsLoaderError, loadFirmsRecords } from '../services/firmsLoader.ts';

export interface StacObservationProvider {
  getParcelObservation(lon: number, lat: number): Promise<unknown>;
}

export interface NearestFireStationContextProvider {
  getNearestFireStation(lon: number, lat: number): Promise<unknown>;
}

export interface SeasonalSpectralDeltaContextProvider {
  getSeasonalSpectralDelta(lon: number, lat: number): Promise<unknown>;
}

export interface TransitContextProvider {
  getPropertyTransitSummary(
    lon: number,
    lat: number,
    radiusMeters?: number,
  ): Promise<{
    data: unknown;
    state: string;
    error?: string;
    sourceAttribution?: string;
  }>;
  checkHealth(): Promise<{
    status: 'ready' | 'degraded' | 'offline' | 'unconfigured';
    message: string;
    lastChecked: string;
    latencyMs?: number;
  }>;
}

export interface ContextRouteDependencies {
  stacProvider: StacObservationProvider;
  fireStationProvider?: NearestFireStationContextProvider;
  spectralDeltaProvider?: SeasonalSpectralDeltaContextProvider;
  transitProvider?: TransitContextProvider;
}

/** GET /api/context/weather — Open-Meteo current conditions for a coordinate. */
export function createWeatherHandler(): RequestHandler {
  return async (req, res) => {
    try {
      const lat = parseFloat(req.query.lat as string);
      const lon = parseFloat(req.query.lon as string);

      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
        return res.status(400).json({ error: "Missing or invalid geographic lat/lon parameters" });
      }

      if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
        return res.status(400).json({ error: "SpatialThresholdFailure: Null-Island coordinates rejected" });
      }

      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m&timezone=Africa%2FJohannesburg`;

      const response = await fetch(url);
      if (!response.ok) {
        return res.status(response.status).json({ error: `Open-Meteo returned HTTP ${response.status}` });
      }

      const data = await response.json();
      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=300'); // 5 min
      return res.json(data);
    } catch (err: any) {
      return sendSafeError(res, err);
    }
  };
}

/** GET /api/context/air-quality — Open-Meteo modelled base, OpenAQ measured when close. */
export function createAirQualityHandler(): RequestHandler {
  return async (req, res) => {
    try {
      const lat = parseFloat(req.query.lat as string);
      const lon = parseFloat(req.query.lon as string);

      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
        return res.status(400).json({ error: "Missing or invalid geographic lat/lon parameters. Expected EPSG:4326." });
      }
      if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
        return res.status(400).json({ error: "SpatialThresholdFailure: Null-Island coordinates rejected" });
      }

      // Fetch Open-Meteo modelled data (always available, labelled as modelled)
      let openMeteoData: any = null;
      let openMeteoError: string | null = null;
      try {
        const url = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=us_aqi,pm2_5,pm10,nitrogen_dioxide,ozone,sulphur_dioxide,carbon_monoxide&timezone=Africa%2FJohannesburg`;
        const response = await fetch(url);
        if (response.ok) {
          openMeteoData = await response.json();
        } else {
          openMeteoError = `Open-Meteo air-quality returned HTTP ${response.status}`;
        }
      } catch (e: any) {
        openMeteoError = e.message;
      }

      // Fetch OpenAQ measured station if API key present (Phase 3: measured-primary when nearby)
      let measured: MeasuredAirQualityStation | null = null;
      const openAqKey = process.env.OPENAQ_API_KEY;
      if (openAqKey) {
        try {
          measured = await fetchMeasuredOpenAqStation({
            lat,
            lon,
            apiKey: openAqKey,
          });
        } catch {
          // OpenAQ fetch failed silently; modelled data still available
        }
      }

      // Build response with Open-Meteo base + OpenAQ measured when available
      const current = openMeteoData?.current ?? {};
      const dominant =
        (['pm2_5', 'pm10', 'nitrogen_dioxide', 'ozone', 'sulphur_dioxide', 'carbon_monoxide'] as const)
          .map((k) => ({ k, v: Number(current[k]) }))
          .filter((e) => Number.isFinite(e.v))
          .sort((a, b) => b.v - a.v)[0]?.k ?? null;

      const hasModelled = openMeteoData !== null;
      const hasMeasured = measured !== null;

      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=300');
      return res.json({
        status: hasModelled || hasMeasured ? 'available' : 'unavailable',
        center: [lon, lat],
        current: hasModelled ? {
          timestamp: openMeteoData?.current?.time ?? new Date().toISOString(),
          usAqi: openMeteoData?.current?.us_aqi ?? null,
          pm25: openMeteoData?.current?.pm2_5 ?? null,
          pm10: openMeteoData?.current?.pm10 ?? null,
          no2: openMeteoData?.current?.nitrogen_dioxide ?? null,
          o3: openMeteoData?.current?.ozone ?? null,
          so2: openMeteoData?.current?.sulphur_dioxide ?? null,
          co: openMeteoData?.current?.carbon_monoxide ?? null,
          dominantPollutant: dominant,
          role: 'current',
          attribution: 'Open-Meteo air-quality (modelled, CAMS). Not a CoCT station reading.',
        } : null,
        measured: measured,
        historicalStations: [],
        historicalNote: 'CoCT PM10 station feed (2022-2024 monthly aggregates) is historical context only; Open-Meteo above is current modelled (CAMS). OpenAQ measured stations merged when within 10km.',
        evidenceBadge: { tier: 1, label: hasMeasured ? 'measured' : 'open-data', source: hasMeasured ? 'open-aq-measured' : 'open-meteo-air-quality' },
        retrievedAt: new Date().toISOString(),
        warnings: openMeteoError ? [`Open-Meteo: ${openMeteoError}`] : [],
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'air-quality lookup failed';
      return res.status(503).json({ status: 'unavailable', reason: 'timeout', provider: 'open-meteo-air-quality', message, tier: 1, retrievedAt: new Date().toISOString() });
    }
  };
}

/** GET /api/context/fires — NASA FIRMS VIIRS NRT hotspots over the Western Cape box. */
export function createFiresHandler(): RequestHandler {
  return async (_req, res) => {
    try {
      const records = await loadFirmsRecords({ timeoutMs: 10_000 });
      const features = records.map((record) => ({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [record.longitude, record.latitude],
        },
        properties: {
          acq_date: record.acq_date,
          acq_time: record.acq_time,
          acq_datetime: record.acq_datetime,
          bright_ti4: record.bright_ti4,
          brightness: record.brightness,
          confidence: record.confidence,
          satellite: record.satellite,
        },
      }));

      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=1800'); // 30 min
      return res.json({ type: 'FeatureCollection', features });
    } catch (err: unknown) {
      if (err instanceof FirmsLoaderError && err.reason === 'missing_api_key') {
        return res.status(503).json({
          status: 'unavailable',
          reason: 'missing_api_key',
          error: 'NASA FIRMS live fire feed unavailable: FIRMS_MAP_KEY is not configured',
          type: 'FeatureCollection',
          features: [],
          provenance: {
            source: 'NASA EOSDIS FIRMS',
            status: 'unavailable',
            reason: 'missing_api_key',
            note: 'Provide FIRMS_MAP_KEY in server environment for live NRT satellite thermal stream.',
          },
        });
      }

      if (err instanceof FirmsLoaderError && err.upstreamStatus !== undefined) {
        return res.status(503).json({
          status: 'unavailable',
          reason: 'upstream_error',
          upstreamStatus: err.upstreamStatus,
          error: `NASA FIRMS upstream returned HTTP ${err.upstreamStatus}`,
          type: 'FeatureCollection',
          features: [],
          provenance: {
            source: 'NASA EOSDIS FIRMS',
            status: 'unavailable',
            reason: 'upstream_error',
            upstreamStatus: err.upstreamStatus,
          },
        });
      }

      const isTimeout =
        (err instanceof FirmsLoaderError && err.reason === 'timeout')
        || (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'));
      const reason = isTimeout ? 'timeout' : 'upstream_error';
      return res.status(503).json({
        status: 'unavailable',
        reason,
        error: safeErrorMessage(err, { status: 503, message: 'NASA FIRMS upstream unavailable' }),
        type: 'FeatureCollection',
        features: [],
        provenance: {
          source: 'NASA EOSDIS FIRMS',
          status: 'unavailable',
          reason,
        },
      });
    }
  };
}

/** GET /api/context/seismic — USGS monthly feed clipped to the Southern Africa envelope. */
export function createSeismicHandler(): RequestHandler {
  return async (_req, res) => {
    try {
      const url = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_month.geojson';
      const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) {
        return res.status(response.status).json({ error: "USGS feed unreachable", features: [] });
      }

      const data = await response.json();
      const [minLon, minLat, maxLon, maxLat] = [16.0, -35.5, 33.0, -22.0];

      // Filter to Southern Africa
      const filteredFeatures = (data.features || []).filter((f: any) => {
        const coords = f.geometry?.coordinates;
        if (!coords || coords.length < 2) return false;
        return coords[0] >= minLon && coords[0] <= maxLon && coords[1] >= minLat && coords[1] <= maxLat;
      });

      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=900'); // 15 min
      return res.json({
        type: "FeatureCollection",
        features: filteredFeatures,
        metadata: {
          source: "USGS Earthquake Hazards Program",
          region: "Southern Africa & Western Cape",
          count: filteredFeatures.length
        }
      });
    } catch (err: any) {
      res.status(500).json({ error: safeErrorMessage(err), features: [] });
    }
  };
}

const STAC_PROVENANCE_PROVIDER = 'copernicus-sentinel-stac';
const DEFAULT_EO_UNAVAILABLE_MESSAGE = 'Sentinel-2 Earth Observation data is currently unavailable.';

function resolveUnavailableObservation(
  observation: unknown,
): { status: 'unavailable'; provider: typeof STAC_PROVENANCE_PROVIDER; message: string; retrievedAt: string } | null {
  if (observation === null || observation === undefined) {
    return {
      status: 'unavailable',
      provider: STAC_PROVENANCE_PROVIDER,
      message: DEFAULT_EO_UNAVAILABLE_MESSAGE,
      retrievedAt: new Date().toISOString(),
    };
  }

  if (typeof observation === 'object') {
    const record = observation as Record<string, unknown>;
    if (record.state === 'UNAVAILABLE' || record.data === null) {
      const message =
        typeof record.error === 'string' && record.error.trim().length > 0
          ? record.error
          : DEFAULT_EO_UNAVAILABLE_MESSAGE;
      let retrievedAt: string;
      if (typeof record.retrievedAt === 'number' && Number.isFinite(record.retrievedAt) && record.retrievedAt > 0) {
        retrievedAt = new Date(record.retrievedAt).toISOString();
      } else if (typeof record.retrievedAt === 'string' && record.retrievedAt.trim().length > 0) {
        retrievedAt = record.retrievedAt;
      } else {
        retrievedAt = new Date().toISOString();
      }
      return {
        status: 'unavailable',
        provider: STAC_PROVENANCE_PROVIDER,
        message,
        retrievedAt,
      };
    }
  }

  return null;
}

function sendEarthObservationResponse(res: Response, observation: unknown) {
  const unavailable = resolveUnavailableObservation(observation);
  if (unavailable) {
    return res.status(503).json(unavailable);
  }

  res.setHeader('content-type', 'application/json');
  res.setHeader('x-capewise-provenance', STAC_PROVENANCE_PROVIDER);
  return res.json(observation);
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

      return sendEarthObservationResponse(res, observation);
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

      return sendEarthObservationResponse(res, observation);
    } catch (err: any) {
      console.error('[EO-CONTEXT] POST error:', err);
      const status = err.message?.includes('SpatialThresholdFailure') || err.message?.includes('SpatialBoundaryFailure') ? 400 : 500;
      return res.status(status).json({
        error: safeErrorMessage(err, { status, message: "Failed to retrieve Sentinel-2 Earth Observation context" })
      });
    }
  };
}

/** GET /api/context/nearest-fire-station?lat=&lon= — CoCT nearest fire station proximity. */
export function createNearestFireStationHandler(
  deps: Pick<ContextRouteDependencies, 'fireStationProvider'>,
): RequestHandler {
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

      if (!deps.fireStationProvider) {
        return res.status(503).json({
          status: 'unavailable',
          name: null,
          distanceMeters: null,
          coordinates: null,
          source: 'City of Cape Town Open Data Portal',
          dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
          retrievedAt: new Date().toISOString(),
          unavailableReason: 'provider_unconfigured',
        });
      }

      const summary = await deps.fireStationProvider.getNearestFireStation(lon, lat);
      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=300');
      res.setHeader('x-capewise-provenance', 'coct-fire-stations');
      return res.json(summary);
    } catch (err: unknown) {
      return sendSafeError(res, err, { message: "Failed to resolve nearest fire station" });
    }
  };
}

/** GET /api/context/seasonal-spectral-delta?lat=&lon= — Sentinel-2 180-day seasonal spectral delta. */
export function createSeasonalSpectralDeltaHandler(
  deps: Pick<ContextRouteDependencies, 'spectralDeltaProvider'>,
): RequestHandler {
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

      if (!deps.spectralDeltaProvider) {
        return res.status(503).json({
          status: 'unavailable',
          recentNdvi: null,
          recentNdwi: null,
          recentNbr: null,
          recentSceneDate: null,
          priorNdvi: null,
          priorNdwi: null,
          priorNbr: null,
          priorSceneDate: null,
          ndviDelta: null,
          ndwiDelta: null,
          nbrDelta: null,
          attribution: 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling',
          unavailableReason: 'provider_unconfigured',
        });
      }

      const delta = await deps.spectralDeltaProvider.getSeasonalSpectralDelta(lon, lat);
      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=900');
      res.setHeader('x-capewise-provenance', 'copernicus-sentinel-stac-seasonal');
      return res.json(delta);
    } catch (err: unknown) {
      return sendSafeError(res, err, { message: "Failed to compute seasonal spectral delta" });
    }
  };
}

/** GET /api/context/transit?lat=&lon=&radiusMeters= — Gateway-governed OSM transit summary. */
export function createTransitContextHandler(
  deps: Pick<ContextRouteDependencies, 'transitProvider'>,
): RequestHandler {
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

      const rawRadius = req.query.radiusMeters !== undefined ? Number(req.query.radiusMeters) : 800;
      const radiusMeters = Number.isFinite(rawRadius)
        ? Math.min(Math.max(Math.round(rawRadius), 50), 5000)
        : 800;

      if (!deps.transitProvider) {
        return res.status(503).json({
          status: 'unavailable',
          error: 'Transit context provider is not configured.',
          attribution: '© OpenStreetMap contributors (ODbL 1.0)',
          retrievedAt: new Date().toISOString(),
        });
      }

      const governed = await deps.transitProvider.getPropertyTransitSummary(lon, lat, radiusMeters);
      if (!governed || governed.state === 'UNAVAILABLE' || !governed.data) {
        return res.status(503).json({
          status: 'unavailable',
          error: governed?.error || 'Overpass transit service is currently unavailable.',
          attribution: governed?.sourceAttribution || '© OpenStreetMap contributors (ODbL 1.0)',
          retrievedAt: new Date().toISOString(),
        });
      }

      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=300');
      res.setHeader('x-capewise-provenance', 'osm-overpass-gateway');
      return res.json(governed.data);
    } catch (err: unknown) {
      return sendSafeError(res, err, { message: "Failed to resolve transit context" });
    }
  };
}

/** GET /api/context/transit/health — Gateway-governed active Overpass endpoint health probe. */
export function createTransitHealthHandler(
  deps: Pick<ContextRouteDependencies, 'transitProvider'>,
): RequestHandler {
  return async (_req, res) => {
    try {
      if (!deps.transitProvider) {
        return res.status(503).json({
          status: 'offline',
          message: 'Transit context provider is not configured.',
          lastChecked: new Date().toISOString(),
        });
      }

      const health = await deps.transitProvider.checkHealth();
      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'no-store');
      res.setHeader('x-capewise-provenance', 'osm-overpass-gateway');
      return res.status(200).json(health);
    } catch (err: unknown) {
      return sendSafeError(res, err, { message: "Failed to check transit provider health" });
    }
  };
}
