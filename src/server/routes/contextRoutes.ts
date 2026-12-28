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
 *   - Null-Island rejection uses |lon| < 0.001 && |lat| < 0.001, per §3 of the
 *     handbook; the exact error strings are contract-bearing and must not drift.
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
import type { RequestHandler } from 'express';

export const UPSTREAM_FETCH_TIMEOUT_MS = 10_000;

/**
 * WHO 2021 Air Quality Guideline reference thresholds (µg/m³) used to normalize
 * Open-Meteo pollutant concentrations before selecting `dominantPollutant`.
 * Dividing by guideline thresholds prevents high raw mass gases (such as CO
 * measured in hundreds of µg/m³) from masking elevated PM2.5, PM10, NO2, O3, or SO2.
 */
export const POLLUTANT_WHO_2021_THRESHOLDS_UG_M3 = {
  pm2_5: 15,
  pm10: 45,
  nitrogen_dioxide: 25,
  ozone: 100,
  sulphur_dioxide: 40,
  carbon_monoxide: 4000,
} as const;

export type OpenMeteoPollutantKey = keyof typeof POLLUTANT_WHO_2021_THRESHOLDS_UG_M3;

export function computeDominantPollutant(
  current: Record<string, unknown> | null | undefined,
): OpenMeteoPollutantKey | null {
  if (!current) return null;
  const entries = (Object.keys(POLLUTANT_WHO_2021_THRESHOLDS_UG_M3) as OpenMeteoPollutantKey[])
    .map((k) => {
      const raw = current[k];
      if (raw === null || raw === undefined || raw === '') return null;
      const v = Number(raw);
      if (!Number.isFinite(v) || v < 0) return null;
      return { k, ratio: v / POLLUTANT_WHO_2021_THRESHOLDS_UG_M3[k] };
    })
    .filter((entry): entry is { k: OpenMeteoPollutantKey; ratio: number } => entry !== null)
    .sort((a, b) => b.ratio - a.ratio);

  return entries[0]?.k ?? null;
}

const OPENAQ_PARAMETER_ALIASES: Record<string, string> = {
  pm25: 'pm25',
  pm2_5: 'pm25',
  'pm2.5': 'pm25',
  pm10: 'pm10',
  no2: 'no2',
  o3: 'o3',
  so2: 'so2',
  co: 'co',
  bc: 'bc',
};

export interface StacObservationProvider {
  getParcelObservation(lon: number, lat: number): Promise<unknown>;
}

export interface ContextRouteDependencies {
  stacProvider: StacObservationProvider;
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

      const response = await fetch(url, { signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS) });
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
        const response = await fetch(url, { signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS) });
        if (response.ok) {
          openMeteoData = await response.json();
        } else {
          openMeteoError = `Open-Meteo air-quality returned HTTP ${response.status}`;
        }
      } catch (e: any) {
        openMeteoError = e.message;
      }

      // Fetch OpenAQ measured station if API key present (Phase 3: measured-primary when nearby)
      let measured: any = null;
      const openAqKey = process.env.OPENAQ_API_KEY;
      if (openAqKey) {
        try {
          // OpenAQ v3 API: find closest location and its sensor metadata
          const aqUrl = `https://api.openaq.org/v3/locations?coordinates=${lat},${lon}&radius=10000&limit=1&sort=distance&order=asc`;
          const aqRes = await fetch(aqUrl, {
            headers: { 'X-API-Key': openAqKey },
            signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
          });
          if (aqRes.ok) {
            const aqData = await aqRes.json();
            const loc = aqData?.results?.[0];
            if (loc) {
              // Build sensorId -> { parameterName, units } lookup from OpenAQ v3 loc.sensors
              const sensorMetaById = new Map<number, { parameterName: string; units?: string }>();
              if (Array.isArray(loc.sensors)) {
                for (const sensor of loc.sensors) {
                  const sid = Number(sensor?.id);
                  const rawParam = typeof sensor?.parameter?.name === 'string'
                    ? sensor.parameter.name.trim().toLowerCase()
                    : '';
                  const normalizedParam = OPENAQ_PARAMETER_ALIASES[rawParam];
                  if (Number.isFinite(sid) && normalizedParam) {
                    sensorMetaById.set(sid, {
                      parameterName: normalizedParam,
                      units: typeof sensor?.parameter?.units === 'string' ? sensor.parameter.units : undefined,
                    });
                  }
                }
              }

              // Fetch latest measurements for this location (OpenAQ v3: results[].sensorsId + results[].value)
              const measUrl = `https://api.openaq.org/v3/locations/${loc.id}/latest?parameters=pm25,pm10,no2,o3,so2,co,bc`;
              const measRes = await fetch(measUrl, {
                headers: { 'X-API-Key': openAqKey },
                signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
              });
              if (measRes.ok) {
                const measData = await measRes.json();
                const params: Record<string, number> = {};
                const parameterUnits: Record<string, string> = {};
                let latestReadingMs = 0;

                const results = Array.isArray(measData?.results) ? measData.results : [];
                for (const item of results) {
                  const sid = Number(item?.sensorsId ?? item?.sensorId);
                  const meta = Number.isFinite(sid) ? sensorMetaById.get(sid) : undefined;
                  const val = Number(item?.value);
                  if (meta && Number.isFinite(val)) {
                    params[meta.parameterName] = val;
                    if (meta.units) {
                      parameterUnits[meta.parameterName] = meta.units;
                    }
                    const itemTs = item?.datetime?.utc || (typeof item?.datetime === 'string' ? item.datetime : null);
                    const parsedTs = itemTs ? new Date(itemTs).getTime() : 0;
                    if (Number.isFinite(parsedTs) && parsedTs > latestReadingMs) {
                      latestReadingMs = parsedTs;
                    }
                  }
                }

                const fallbackTimestamp = loc?.datetimeLast?.utc
                  || (typeof loc?.datetimeLast === 'string' ? loc.datetimeLast : null);
                const fallbackMs = fallbackTimestamp ? new Date(fallbackTimestamp).getTime() : 0;
                const measTime = latestReadingMs > 0 ? latestReadingMs : fallbackMs;
                const isFresh = Number.isFinite(measTime) && measTime > 0 && (Date.now() - measTime) <= 24 * 60 * 60 * 1000;
                const distanceKm = Math.sqrt(
                  Math.pow(loc.coordinates.latitude - lat, 2) + Math.pow(loc.coordinates.longitude - lon, 2)
                ) * 111; // rough km approximation

                if (distanceKm <= 10 && isFresh && Object.keys(params).length > 0) {
                  measured = {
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
                    ...(Object.keys(parameterUnits).length > 0 ? { units: parameterUnits } : {}),
                    unit: 'µg/m³',
                    attribution: 'OpenAQ measured station',
                    role: 'measured',
                  };
                }
              }
            }
          }
        } catch {
          // OpenAQ fetch failed silently; modelled data still available
        }
      }

      // Build response with Open-Meteo base + OpenAQ measured when available
      const current = openMeteoData?.current ?? {};
      const dominant = computeDominantPollutant(current);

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
      const firmsKey = process.env.FIRMS_MAP_KEY;
      if (!firmsKey) {
        // Return structured keyless monitoring payload (no active fires reported without key)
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

      // Western Cape bounding box [17.5, -35.0, 24.5, -30.5]
      const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${firmsKey}/VIIRS_NOAA20_NRT/17.5,-35.0,24.5,-30.5/1`;
      const response = await fetch(url, { signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS) });
      if (!response.ok) {
        return res.json({ type: "FeatureCollection", features: [] });
      }

      const csvText = await response.text();
      const lines = csvText.trim().split(/\r?\n/);
      const features: any[] = [];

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

      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'public, max-age=1800'); // 30 min
      return res.json({ type: "FeatureCollection", features });
    } catch (err: any) {
      res.status(500).json({ error: safeErrorMessage(err), features: [] });
    }
  };
}

/** GET /api/context/seismic — USGS monthly feed clipped to the Southern Africa envelope. */
export function createSeismicHandler(): RequestHandler {
  return async (_req, res) => {
    try {
      const url = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_month.geojson';
      const response = await fetch(url, { signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS) });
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
