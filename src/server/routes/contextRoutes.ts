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
 *   - Null-Island rejection uses |lon| < 0.001 && |lat| < 0.001; the exact error
 *     strings are contract-bearing and must not drift.
 *   - air-quality answers 503 with reason 'timeout' for ANY throw, not only
 *     timeouts — preserved from the original, do not "fix" it here.
 *   - OpenAQ failures are swallowed by design: modelled data still answers.
 *   - earth-observation maps Spatial*Failure messages to 400, everything else
 *     to 500, so the provider must keep throwing those literal prefixes.
 *   - 2026-12-26: Wired ProxyLruCache and SingleFlightProxyCoordinator into
 *     weather, air-quality, fires, and seismic handlers with TTLs matching
 *     Cache-Control headers, parallelized Open-Meteo + OpenAQ fetches in
 *     createAirQualityHandler, and added bounded AbortSignal timeouts on all
 *     six outbound fetch calls.
 *   - 2026-12-27: Replaced explicit-any annotations with concrete response/feature
 *     interfaces and unknown catch bindings to satisfy ESLint warning budget.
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
import {
  ProxyLruCache,
  SingleFlightProxyCoordinator,
} from '../http/proxyCoordinator.ts';
import type { RequestHandler, Response } from 'express';

export const WEATHER_CACHE_TTL_MS = 300 * 1000; // 5 min
export const AIR_QUALITY_CACHE_TTL_MS = 300 * 1000; // 5 min
export const FIRES_CACHE_TTL_MS = 1800 * 1000; // 30 min
export const SEISMIC_CACHE_TTL_MS = 900 * 1000; // 15 min
export const DEFAULT_CONTEXT_FETCH_TIMEOUT_MS = 10_000; // 10 s

export interface ContextCachedHandlerOptions<TOutcome = unknown> {
  cache?: ProxyLruCache;
  coordinator?: SingleFlightProxyCoordinator<TOutcome>;
  timeoutMs?: number;
  ttlMs?: number;
}

export interface StacObservationProvider {
  getParcelObservation(lon: number, lat: number): Promise<unknown>;
}

export interface ContextRouteDependencies {
  stacProvider: StacObservationProvider;
}

interface OpenMeteoAirQualityCurrent {
  time?: string;
  us_aqi?: number | null;
  pm2_5?: number | null;
  pm10?: number | null;
  nitrogen_dioxide?: number | null;
  ozone?: number | null;
  sulphur_dioxide?: number | null;
  carbon_monoxide?: number | null;
}

interface OpenMeteoAirQualityResponse {
  current?: OpenMeteoAirQualityCurrent;
}

interface OpenAqMeasurement {
  parameter: string;
  value: number;
}

interface FirmsFeature {
  type: 'Feature';
  geometry: {
    type: 'Point';
    coordinates: [number, number];
  };
  properties: {
    brightness: number;
    confidence: string;
    satellite: 'VIIRS_NOAA20';
  };
}

interface UsgsFeature {
  geometry?: {
    coordinates?: number[];
  };
  [key: string]: unknown;
}

type WeatherFetchOutcome =
  | { kind: 'ok'; body: Buffer }
  | { kind: 'upstream_status'; status: number }
  | { kind: 'error'; error: unknown }
  | { kind: 'aborted' };

type AirQualityPayload = {
  status: 'available' | 'unavailable';
  center: [number, number];
  current: {
    timestamp: string;
    usAqi: number | null;
    pm25: number | null;
    pm10: number | null;
    no2: number | null;
    o3: number | null;
    so2: number | null;
    co: number | null;
    dominantPollutant: string | null;
    role: 'current';
    attribution: string;
  } | null;
  measured: {
    stationId: unknown;
    stationName: unknown;
    distanceKm: number;
    coordinates: [number, number];
    measuredAt: string;
    parameters: {
      pm25: number | undefined;
      pm10: number | undefined;
      no2: number | undefined;
      o3: number | undefined;
      so2: number | undefined;
      co: number | undefined;
      bc: number | undefined;
    };
    unit: string;
    attribution: string;
    role: 'measured';
  } | null;
  historicalStations: unknown[];
  historicalNote: string;
  evidenceBadge: { tier: number; label: string; source: string };
  retrievedAt: string;
  warnings: string[];
};

type AirQualityFetchOutcome =
  | { kind: 'ok'; payload: AirQualityPayload }
  | { kind: 'error'; error: unknown }
  | { kind: 'aborted' };

type FiresFetchOutcome =
  | { kind: 'ok'; body: Buffer }
  | { kind: 'upstream_error' }
  | { kind: 'error'; error: unknown }
  | { kind: 'aborted' };

type SeismicFetchOutcome =
  | { kind: 'ok'; body: Buffer }
  | { kind: 'upstream_status'; status: number }
  | { kind: 'error'; error: unknown }
  | { kind: 'aborted' };

function attachClientAbort(res: Response): AbortController {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });
  return controller;
}

async function withTimedSignal<T>(
  upstreamSignal: AbortSignal,
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  const onUpstreamAbort = () => {
    controller.abort(
      upstreamSignal.reason ?? new DOMException('Upstream request aborted', 'AbortError')
    );
  };

  if (upstreamSignal.aborted) {
    onUpstreamAbort();
  } else {
    upstreamSignal.addEventListener('abort', onUpstreamAbort, { once: true });
  }

  const timer = setTimeout(() => {
    controller.abort(
      new DOMException(`Upstream request timed out after ${timeoutMs}ms`, 'TimeoutError')
    );
  }, timeoutMs);

  try {
    return await fn(controller.signal);
  } finally {
    clearTimeout(timer);
    upstreamSignal.removeEventListener('abort', onUpstreamAbort);
  }
}

/** GET /api/context/weather — Open-Meteo current conditions for a coordinate. */
export function createWeatherHandler(
  options: ContextCachedHandlerOptions<WeatherFetchOutcome> = {}
): RequestHandler {
  const ttlMs = options.ttlMs ?? WEATHER_CACHE_TTL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_CONTEXT_FETCH_TIMEOUT_MS;
  const cache =
    options.cache ??
    new ProxyLruCache({
      maxEntries: 256,
      maxTotalBytes: 8 * 1024 * 1024,
      maxEntryBytes: 512 * 1024,
      ttlMs,
    });
  const coordinator =
    options.coordinator ??
    new SingleFlightProxyCoordinator<WeatherFetchOutcome>(
      { kind: 'aborted' },
      { kind: 'aborted' }
    );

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

      const latKey = lat.toFixed(4);
      const lonKey = lon.toFixed(4);
      const cacheKey = `weather:${latKey},${lonKey}`;

      const cached = cache.get(cacheKey);
      if (cached) {
        res.setHeader('content-type', 'application/json');
        res.setHeader('cache-control', 'public, max-age=300'); // 5 min
        return res.send(cached.body);
      }

      const clientAbort = attachClientAbort(res);
      const reservation = coordinator.reserveOrJoin(cacheKey, clientAbort.signal);
      if (reservation.role === 'aborted') {
        return;
      }

      const outcome =
        reservation.role === 'waiter'
          ? await reservation.promise
          : await reservation.ticket.start(async (upstreamSignal): Promise<WeatherFetchOutcome> => {
              try {
                const url = `https://api.open-meteo.com/v1/forecast?latitude=${latKey}&longitude=${lonKey}&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m&timezone=Africa%2FJohannesburg`;
                const result = await withTimedSignal(upstreamSignal, timeoutMs, async (signal) => {
                  const response = await fetch(url, { signal });
                  if (!response.ok) {
                    return { kind: 'upstream_status' as const, status: response.status };
                  }
                  const data = await response.json();
                  const body = Buffer.from(JSON.stringify(data), 'utf8');
                  return { kind: 'ok' as const, body };
                });

                if (result.kind === 'ok') {
                  cache.set(cacheKey, {
                    contentType: 'application/json',
                    body: result.body,
                    cacheControl: 'public, max-age=300',
                    ttlMs,
                  });
                }
                return result;
              } catch (err: unknown) {
                if (upstreamSignal.aborted) {
                  return { kind: 'aborted' };
                }
                return { kind: 'error', error: err };
              }
            });

      if (clientAbort.signal.aborted || res.writableEnded || outcome.kind === 'aborted') {
        return;
      }
      if (outcome.kind === 'upstream_status') {
        return res.status(outcome.status).json({ error: `Open-Meteo returned HTTP ${outcome.status}` });
      }
      if (outcome.kind === 'error') {
        return sendSafeError(res, outcome.error);
      }

      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=300'); // 5 min
      return res.send(outcome.body);
    } catch (err: unknown) {
      return sendSafeError(res, err);
    }
  };
}

/** GET /api/context/air-quality — Open-Meteo modelled base, OpenAQ measured when close. */
export function createAirQualityHandler(
  options: ContextCachedHandlerOptions<AirQualityFetchOutcome> = {}
): RequestHandler {
  const ttlMs = options.ttlMs ?? AIR_QUALITY_CACHE_TTL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_CONTEXT_FETCH_TIMEOUT_MS;
  const cache =
    options.cache ??
    new ProxyLruCache({
      maxEntries: 256,
      maxTotalBytes: 8 * 1024 * 1024,
      maxEntryBytes: 512 * 1024,
      ttlMs,
    });
  const coordinator =
    options.coordinator ??
    new SingleFlightProxyCoordinator<AirQualityFetchOutcome>(
      { kind: 'aborted' },
      { kind: 'aborted' }
    );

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

      const latKey = lat.toFixed(4);
      const lonKey = lon.toFixed(4);
      const openAqKey = process.env.OPENAQ_API_KEY;
      const cacheKey = `air-quality:${latKey},${lonKey}:${openAqKey ? 'with-openaq' : 'no-openaq'}`;

      const cached = cache.get(cacheKey);
      if (cached) {
        const cachedPayload = JSON.parse(cached.body.toString('utf8')) as AirQualityPayload;
        res.setHeader('content-type', 'application/json');
        res.setHeader('cache-control', 'public, max-age=300');
        return res.json({
          ...cachedPayload,
          center: [lon, lat],
        });
      }

      const clientAbort = attachClientAbort(res);
      const reservation = coordinator.reserveOrJoin(cacheKey, clientAbort.signal);
      if (reservation.role === 'aborted') {
        return;
      }

      const outcome =
        reservation.role === 'waiter'
          ? await reservation.promise
          : await reservation.ticket.start(async (upstreamSignal): Promise<AirQualityFetchOutcome> => {
              try {
                // Start Open-Meteo fetch first, then OpenAQ lookup branch concurrently in the same tick.
                const openMeteoPromise = (async (): Promise<{ data: OpenMeteoAirQualityResponse | null; error: string | null }> => {
                  try {
                    const url = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${latKey}&longitude=${lonKey}&current=us_aqi,pm2_5,pm10,nitrogen_dioxide,ozone,sulphur_dioxide,carbon_monoxide&timezone=Africa%2FJohannesburg`;
                    return await withTimedSignal(upstreamSignal, timeoutMs, async (signal) => {
                      const response = await fetch(url, { signal });
                      if (response.ok) {
                        return { data: (await response.json()) as OpenMeteoAirQualityResponse, error: null };
                      }
                      return {
                        data: null,
                        error: `Open-Meteo air-quality returned HTTP ${response.status}`,
                      };
                    });
                  } catch (e: unknown) {
                    const errMessage =
                      e instanceof Error
                        ? e.message
                        : typeof e === 'object' && e !== null && 'message' in e && (e as { message?: unknown }).message !== undefined
                          ? String((e as { message?: unknown }).message)
                          : String(e);
                    return { data: null, error: errMessage };
                  }
                })();

                const openAqPromise = openAqKey
                  ? (async (): Promise<AirQualityPayload['measured']> => {
                      try {
                        // OpenAQ v3 API: latest measurements near a coordinate
                        const aqUrl = `https://api.openaq.org/v3/locations?coordinates=${lat},${lon}&radius=10000&limit=1&sort=distance&order=asc`;
                        const loc = await withTimedSignal(upstreamSignal, timeoutMs, async (signal) => {
                          const aqRes = await fetch(aqUrl, {
                            headers: { 'X-API-Key': openAqKey },
                            signal,
                          });
                          if (!aqRes.ok) return null;
                          const aqData = await aqRes.json();
                          return aqData?.results?.[0] ?? null;
                        });

                        if (!loc) return null;

                        // Fetch latest measurements for this location
                        const measUrl = `https://api.openaq.org/v3/locations/${loc.id}/latest?parameters=pm25,pm10,no2,o3,so2,co,bc`;
                        const measData = await withTimedSignal(upstreamSignal, timeoutMs, async (signal) => {
                          const measRes = await fetch(measUrl, {
                            headers: { 'X-API-Key': openAqKey },
                            signal,
                          });
                          if (!measRes.ok) return null;
                          return await measRes.json();
                        });

                        if (!measData) return null;

                        const params: Record<string, number> = {};
                        measData?.results?.[0]?.measurements?.forEach((m: OpenAqMeasurement) => {
                          params[m.parameter] = m.value;
                        });
                        const rawTimestamp = measData?.results?.[0]?.datetime?.utc
                          || measData?.results?.[0]?.datetime
                          || measData?.results?.[0]?.measurements?.[0]?.period?.datetimeTo?.utc
                          || measData?.results?.[0]?.measurements?.[0]?.datetime
                          || loc?.datetimeLast?.utc
                          || loc?.datetimeLast;
                        const measTime = rawTimestamp ? new Date(rawTimestamp).getTime() : 0;
                        const isFresh = Number.isFinite(measTime) && measTime > 0 && (Date.now() - measTime) <= 24 * 60 * 60 * 1000;
                        const distanceKm = Math.sqrt(
                          Math.pow(loc.coordinates.latitude - lat, 2) + Math.pow(loc.coordinates.longitude - lon, 2)
                        ) * 111; // rough km approximation

                        if (distanceKm <= 10 && isFresh) {
                          return {
                            stationId: loc.id,
                            stationName: loc.name,
                            distanceKm: Number(distanceKm.toFixed(2)),
                            coordinates: [loc.coordinates.longitude, loc.coordinates.latitude] as [number, number],
                            measuredAt: new Date(measTime).toISOString(),
                            parameters: {
                              pm25: params.pm25,
                              pm10: params.pm10,
                              no2: params.no2,
                              o3: params.o3,
                              so2: params.so2,
                              co: params.co,
                              bc: params.bc,
                            },
                            unit: 'µg/m³',
                            attribution: 'OpenAQ measured station',
                            role: 'measured',
                          };
                        }
                        return null;
                      } catch {
                        // OpenAQ fetch failed silently; modelled data still available
                        return null;
                      }
                    })()
                  : Promise.resolve(null);

                const [openMeteoResult, measured] = await Promise.all([
                  openMeteoPromise,
                  openAqPromise,
                ]);

                if (upstreamSignal.aborted) {
                  return { kind: 'aborted' };
                }

                const openMeteoData = openMeteoResult.data;
                const openMeteoError = openMeteoResult.error;

                // Build response with Open-Meteo base + OpenAQ measured when available
                const current = openMeteoData?.current ?? {};
                const dominant =
                  (['pm2_5', 'pm10', 'nitrogen_dioxide', 'ozone', 'sulphur_dioxide', 'carbon_monoxide'] as const)
                    .map((k) => ({ k, v: Number(current[k]) }))
                    .filter((e) => Number.isFinite(e.v))
                    .sort((a, b) => b.v - a.v)[0]?.k ?? null;

                const hasModelled = openMeteoData !== null;
                const hasMeasured = measured !== null;

                const payload: AirQualityPayload = {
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
                  measured,
                  historicalStations: [],
                  historicalNote: 'CoCT PM10 station feed (2022-2024 monthly aggregates) is historical context only; Open-Meteo above is current modelled (CAMS). OpenAQ measured stations merged when within 10km.',
                  evidenceBadge: { tier: 1, label: hasMeasured ? 'measured' : 'open-data', source: hasMeasured ? 'open-aq-measured' : 'open-meteo-air-quality' },
                  retrievedAt: new Date().toISOString(),
                  warnings: openMeteoError ? [`Open-Meteo: ${openMeteoError}`] : [],
                };

                if (payload.status === 'available') {
                  cache.set(cacheKey, {
                    contentType: 'application/json',
                    body: Buffer.from(JSON.stringify(payload), 'utf8'),
                    cacheControl: 'public, max-age=300',
                    ttlMs,
                  });
                }

                return { kind: 'ok', payload };
              } catch (err: unknown) {
                if (upstreamSignal.aborted) {
                  return { kind: 'aborted' };
                }
                return { kind: 'error', error: err };
              }
            });

      if (clientAbort.signal.aborted || res.writableEnded || outcome.kind === 'aborted') {
        return;
      }
      if (outcome.kind === 'error') {
        throw outcome.error;
      }

      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=300');
      return res.json({
        ...outcome.payload,
        center: [lon, lat],
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'air-quality lookup failed';
      return res.status(503).json({ status: 'unavailable', reason: 'timeout', provider: 'open-meteo-air-quality', message, tier: 1, retrievedAt: new Date().toISOString() });
    }
  };
}

/** GET /api/context/fires — NASA FIRMS VIIRS NRT hotspots over the Western Cape box. */
export function createFiresHandler(
  options: ContextCachedHandlerOptions<FiresFetchOutcome> = {}
): RequestHandler {
  const ttlMs = options.ttlMs ?? FIRES_CACHE_TTL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_CONTEXT_FETCH_TIMEOUT_MS;
  const cache =
    options.cache ??
    new ProxyLruCache({
      maxEntries: 8,
      maxTotalBytes: 8 * 1024 * 1024,
      maxEntryBytes: 8 * 1024 * 1024,
      ttlMs,
    });
  const coordinator =
    options.coordinator ??
    new SingleFlightProxyCoordinator<FiresFetchOutcome>(
      { kind: 'aborted' },
      { kind: 'aborted' }
    );

  return async (_req, res) => {
    try {
      const firmsKey = process.env.FIRMS_MAP_KEY;
      if (!firmsKey) {
        // Return structured keyless monitoring payload (never cached)
        return res.json({
          type: "FeatureCollection",
          features: [],
          provenance: {
            source: "NASA EOSDIS FIRMS",
            status: "keyless_baseline_monitoring",
            note: "Provide FIRMS_MAP_KEY in server environment for live NRT satellite thermal stream."
          }
        });
      }

      const cacheKey = 'fires:western-cape:viirs-noaa20:keyed';
      const cached = cache.get(cacheKey);
      if (cached) {
        res.setHeader('content-type', 'application/json');
        res.setHeader('cache-control', 'public, max-age=1800'); // 30 min
        return res.send(cached.body);
      }

      const clientAbort = attachClientAbort(res);
      const reservation = coordinator.reserveOrJoin(cacheKey, clientAbort.signal);
      if (reservation.role === 'aborted') {
        return;
      }

      const outcome =
        reservation.role === 'waiter'
          ? await reservation.promise
          : await reservation.ticket.start(async (upstreamSignal): Promise<FiresFetchOutcome> => {
              try {
                // Western Cape bounding box [17.5, -35.0, 24.5, -30.5]
                const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${firmsKey}/VIIRS_NOAA20_NRT/17.5,-35.0,24.5,-30.5/1`;
                const result = await withTimedSignal(upstreamSignal, timeoutMs, async (signal) => {
                  const response = await fetch(url, { signal });
                  if (!response.ok) {
                    return { kind: 'upstream_error' as const };
                  }

                  const csvText = await response.text();
                  const lines = csvText.trim().split(/\r?\n/);
                  const features: FirmsFeature[] = [];

                  if (lines.length > 1) {
                    const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
                    const latIdx = headers.indexOf('latitude');
                    const lonIdx = headers.indexOf('longitude');
                    const brightIdx = headers.indexOf('bright_ti4') !== -1 ? headers.indexOf('bright_ti4') : headers.indexOf('brightness');
                    const confIdx = headers.indexOf('confidence');

                    if (latIdx >= 0 && lonIdx >= 0) {
                      for (let i = 1; i < lines.length; i++) {
                        const cols = lines[i].split(',').map(c => c.trim());
                        if (cols.length > Math.max(latIdx, lonIdx)) {
                          const fLat = parseFloat(cols[latIdx]);
                          const fLon = parseFloat(cols[lonIdx]);
                          if (!isNaN(fLat) && !isNaN(fLon) && Number.isFinite(fLat) && Number.isFinite(fLon)) {
                            features.push({
                              type: "Feature",
                              geometry: {
                                type: "Point",
                                coordinates: [fLon, fLat]
                              },
                              properties: {
                                brightness: brightIdx >= 0 ? parseFloat(cols[brightIdx]) : 320,
                                confidence: confIdx >= 0 ? cols[confIdx] : 'nominal',
                                satellite: 'VIIRS_NOAA20'
                              }
                            });
                          }
                        }
                      }
                    }
                  }

                  const body = Buffer.from(JSON.stringify({ type: "FeatureCollection", features }), 'utf8');
                  return { kind: 'ok' as const, body };
                });

                if (result.kind === 'ok') {
                  cache.set(cacheKey, {
                    contentType: 'application/json',
                    body: result.body,
                    cacheControl: 'public, max-age=1800',
                    ttlMs,
                  });
                }
                return result;
              } catch (err: unknown) {
                if (upstreamSignal.aborted) {
                  return { kind: 'aborted' };
                }
                return { kind: 'error', error: err };
              }
            });

      if (clientAbort.signal.aborted || res.writableEnded || outcome.kind === 'aborted') {
        return;
      }
      if (outcome.kind === 'upstream_error') {
        return res.json({ type: "FeatureCollection", features: [] });
      }
      if (outcome.kind === 'error') {
        return res.status(500).json({ error: safeErrorMessage(outcome.error), features: [] });
      }

      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=1800'); // 30 min
      return res.send(outcome.body);
    } catch (err: unknown) {
      res.status(500).json({ error: safeErrorMessage(err), features: [] });
    }
  };
}

/** GET /api/context/seismic — USGS monthly feed clipped to the Southern Africa envelope. */
export function createSeismicHandler(
  options: ContextCachedHandlerOptions<SeismicFetchOutcome> = {}
): RequestHandler {
  const ttlMs = options.ttlMs ?? SEISMIC_CACHE_TTL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_CONTEXT_FETCH_TIMEOUT_MS;
  const cache =
    options.cache ??
    new ProxyLruCache({
      maxEntries: 4,
      maxTotalBytes: 4 * 1024 * 1024,
      maxEntryBytes: 4 * 1024 * 1024,
      ttlMs,
    });
  const coordinator =
    options.coordinator ??
    new SingleFlightProxyCoordinator<SeismicFetchOutcome>(
      { kind: 'aborted' },
      { kind: 'aborted' }
    );

  return async (_req, res) => {
    try {
      const cacheKey = 'seismic:southern-africa';
      const cached = cache.get(cacheKey);
      if (cached) {
        res.setHeader('content-type', 'application/json');
        res.setHeader('cache-control', 'public, max-age=900'); // 15 min
        return res.send(cached.body);
      }

      const clientAbort = attachClientAbort(res);
      const reservation = coordinator.reserveOrJoin(cacheKey, clientAbort.signal);
      if (reservation.role === 'aborted') {
        return;
      }

      const outcome =
        reservation.role === 'waiter'
          ? await reservation.promise
          : await reservation.ticket.start(async (upstreamSignal): Promise<SeismicFetchOutcome> => {
              try {
                const url = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_month.geojson';
                const result = await withTimedSignal(upstreamSignal, timeoutMs, async (signal) => {
                  const response = await fetch(url, { signal });
                  if (!response.ok) {
                    return { kind: 'upstream_status' as const, status: response.status };
                  }

                  const data = await response.json();
                  const [minLon, minLat, maxLon, maxLat] = [16.0, -35.5, 33.0, -22.0];

                  // Filter to Southern Africa before caching so the raw global feed is never stored
                  const filteredFeatures = (data.features || []).filter((f: UsgsFeature) => {
                    const coords = f.geometry?.coordinates;
                    if (!coords || coords.length < 2) return false;
                    return coords[0] >= minLon && coords[0] <= maxLon && coords[1] >= minLat && coords[1] <= maxLat;
                  });

                  const body = Buffer.from(
                    JSON.stringify({
                      type: "FeatureCollection",
                      features: filteredFeatures,
                      metadata: {
                        source: "USGS Earthquake Hazards Program",
                        region: "Southern Africa & Western Cape",
                        count: filteredFeatures.length
                      }
                    }),
                    'utf8'
                  );
                  return { kind: 'ok' as const, body };
                });

                if (result.kind === 'ok') {
                  cache.set(cacheKey, {
                    contentType: 'application/json',
                    body: result.body,
                    cacheControl: 'public, max-age=900',
                    ttlMs,
                  });
                }
                return result;
              } catch (err: unknown) {
                if (upstreamSignal.aborted) {
                  return { kind: 'aborted' };
                }
                return { kind: 'error', error: err };
              }
            });

      if (clientAbort.signal.aborted || res.writableEnded || outcome.kind === 'aborted') {
        return;
      }
      if (outcome.kind === 'upstream_status') {
        return res.status(outcome.status).json({ error: "USGS feed unreachable", features: [] });
      }
      if (outcome.kind === 'error') {
        return res.status(500).json({ error: safeErrorMessage(outcome.error), features: [] });
      }

      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=900'); // 15 min
      return res.send(outcome.body);
    } catch (err: unknown) {
      res.status(500).json({ error: safeErrorMessage(err), features: [] });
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
    } catch (err: unknown) {
      console.error('[EO-CONTEXT] Observation error:', err);
      const errMsg = err instanceof Error ? err.message : '';
      const status = errMsg.includes('SpatialThresholdFailure') || errMsg.includes('SpatialBoundaryFailure') ? 400 : 500;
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
    } catch (err: unknown) {
      console.error('[EO-CONTEXT] POST error:', err);
      const errMsg = err instanceof Error ? err.message : '';
      const status = errMsg.includes('SpatialThresholdFailure') || errMsg.includes('SpatialBoundaryFailure') ? 400 : 500;
      return res.status(status).json({
        error: safeErrorMessage(err, { status, message: "Failed to retrieve Sentinel-2 Earth Observation context" })
      });
    }
  };
}
