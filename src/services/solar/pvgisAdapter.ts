/**
 * ============================================================
 * FILE: src/services/solar/pvgisAdapter.ts
 * PURPOSE:
 *   Pure client module for fetching and parsing European Commission JRC
 *   PVGIS Typical Meteorological Year (TMY) datasets for Cape Town solar
 *   screening (PBI-047, FEAT-SOL-001, Decision D-19).
 *
 * RESPONSIBILITIES:
 *   - Enforce Decision D-19: HTTP GET queries only with URL parameters;
 *     NEVER use POST or multipart/form-data.
 *   - Validate Cape Town bounding box (-34.5 to -33.5 S, 18.2 to 19.2 E).
 *   - Enforce query parameter precision (4-6 decimal places).
 *   - Parse PVGIS TMY response: extract hourly and aggregated monthly G(h),
 *     D(h), Bn, T2m, and WS10m.
 *   - Return structured TmyDataset with provenance 'PVGIS_TMY_V6'.
 *   - Zero synthetic fallback: fail closed with NO_METEOROLOGICAL_DATA when
 *     offline and no cached data exists.
 *
 * ARCHITECTURE ROLE:
 *   Meteorological adapter layer feeding solar yield simulation in FEAT-SOL-001.
 *   Interacts with PvgisCache (src/services/solar/pvgisCache.ts).
 *
 * KEY ELEMENTS:
 *   - PVGIS_TMY_ENDPOINT, CAPE_TOWN_BOUNDS, PROVENANCE_TAG
 *   - validateCapeTownCoordinates, buildPvgisTmyUrl
 *   - parsePvgisTmyResponse, fetchPvgisTmy
 *   - HourlyRecord, MonthlyAggregate, TmyDataset
 * ============================================================
 */

import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeParameterHash, type PvgisCache } from './pvgisCache.ts';

export const PVGIS_TMY_ENDPOINT = 'https://re.jrc.ec.europa.eu/api/v6/meteorological/typical-meteorological-year';

export const CAPE_TOWN_BOUNDS = {
  minLat: -34.5,
  maxLat: -33.5,
  minLon: 18.2,
  maxLon: 19.2,
} as const;

export const PROVENANCE_TAG = 'PVGIS_TMY_V6' as const;

/**
 * Validates that coordinates fall strictly within the Cape Town metropolitan bounding box.
 * Rejects invalid, non-finite, or out-of-bounds coordinates.
 */
export function validateCapeTownCoordinates(lat: number, lon: number): void {
  if (typeof lat !== 'number' || typeof lon !== 'number' || Number.isNaN(lat) || Number.isNaN(lon)) {
    throw new Error(`INVALID_COORDINATES: Latitude and longitude must be valid numbers (received lat=${lat}, lon=${lon})`);
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new Error(`INVALID_COORDINATES: Coordinates must be finite numbers (received lat=${lat}, lon=${lon})`);
  }
  if (
    lat < CAPE_TOWN_BOUNDS.minLat ||
    lat > CAPE_TOWN_BOUNDS.maxLat ||
    lon < CAPE_TOWN_BOUNDS.minLon ||
    lon > CAPE_TOWN_BOUNDS.maxLon
  ) {
    throw new Error(
      `OUT_OF_BOUNDS: Coordinates (${lat}, ${lon}) lie outside Cape Town bounding box ` +
      `[${CAPE_TOWN_BOUNDS.minLat}..${CAPE_TOWN_BOUNDS.maxLat} lat, ${CAPE_TOWN_BOUNDS.minLon}..${CAPE_TOWN_BOUNDS.maxLon} lon]`
    );
  }
}

export interface PvgisTmyOptions {
  lat: number;
  lon: number;
  startyear?: number;
  endyear?: number;
}

/**
 * Constructs the canonical PVGIS TMY GET URL.
 * STRICT CONSTRAINT (Decision D-19): GET only with query parameters; NEVER POST.
 * Coordinate parameters are formatted to 4 decimal places.
 */
export function buildPvgisTmyUrl(options: PvgisTmyOptions): string {
  const { lat, lon, startyear, endyear } = options;
  validateCapeTownCoordinates(lat, lon);

  const formattedLat = lat.toFixed(4);
  const formattedLon = lon.toFixed(4);

  const url = new URL(PVGIS_TMY_ENDPOINT);
  url.searchParams.set('lat', formattedLat);
  url.searchParams.set('lon', formattedLon);
  url.searchParams.set('outputformat', 'json');

  if (startyear !== undefined) {
    url.searchParams.set('startyear', String(startyear));
  }
  if (endyear !== undefined) {
    url.searchParams.set('endyear', String(endyear));
  }

  return url.toString();
}

export interface HourlyRecord {
  time: string;
  month: number;
  day: number;
  hour: number;
  gh: number; // Global horizontal irradiance (W/m2)
  dh: number; // Diffuse irradiance (W/m2)
  bn: number; // Direct normal irradiance (W/m2)
  t2m: number; // 2m temperature (°C)
  ws10m: number; // 10m wind speed (m/s)
}

export interface MonthlyAggregate {
  month: number; // 1-12
  ghSumKwhM2: number; // Total G(h) for month in kWh/m2
  dhSumKwhM2: number; // Total D(h) for month in kWh/m2
  bnSumKwhM2: number; // Total Bn for month in kWh/m2
  avgT2m: number; // Mean temperature (°C)
  avgWs10m: number; // Mean wind speed (m/s)
}

export interface TmyDataset {
  provenance: typeof PROVENANCE_TAG;
  calculatedAt: string;
  location: {
    latitude: number;
    longitude: number;
    elevation?: number;
  };
  metadata: {
    meteoDb?: string;
    startYear?: number;
    endYear?: number;
    parameterHash: string;
    cached: boolean;
    source: 'live' | 'cache' | 'fixture' | 'fallback_disk';
  };
  annualGhKwhM2: number;
  annualDhKwhM2: number;
  annualBnKwhM2: number;
  monthlyAggregates: MonthlyAggregate[];
  hourlyData: HourlyRecord[];
}

function parseTimePart(timeStr: string): { month: number; day: number; hour: number } {
  if (timeStr.includes('-') && timeStr.includes('T')) {
    const d = new Date(timeStr);
    return {
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours(),
    };
  }

  const [datePart, timePart] = timeStr.split(':');
  let month = 1;
  let day = 1;
  if (datePart && datePart.length === 8) {
    month = parseInt(datePart.slice(4, 6), 10);
    day = parseInt(datePart.slice(6, 8), 10);
  } else if (datePart && datePart.length === 4) {
    month = parseInt(datePart.slice(0, 2), 10);
    day = parseInt(datePart.slice(2, 4), 10);
  }

  const hour = timePart ? parseInt(timePart.slice(0, 2), 10) : 0;
  return { month, day, hour };
}

/**
 * Parses raw PVGIS TMY JSON response into structured TmyDataset.
 */
export function parsePvgisTmyResponse(
  raw: any,
  meta: {
    lat: number;
    lon: number;
    parameterHash: string;
    source?: 'live' | 'cache' | 'fixture' | 'fallback_disk';
    cached?: boolean;
    calculatedAt?: string;
  }
): TmyDataset {
  if (!raw || typeof raw !== 'object') {
    throw new Error('INVALID_PVGIS_PAYLOAD: Expected object response from PVGIS API');
  }

  const inputs = raw.inputs || {};
  const outputs = raw.outputs || {};
  const rawHourly: any[] = outputs.tmy_hourly || [];
  const rawMonthly: any[] = outputs.monthly || [];

  const location = {
    latitude: Number(inputs.location?.latitude ?? meta.lat),
    longitude: Number(inputs.location?.longitude ?? meta.lon),
    elevation: inputs.location?.elevation !== undefined ? Number(inputs.location.elevation) : undefined,
  };

  const hourlyData: HourlyRecord[] = [];
  const monthlyBuckets = new Map<number, {
    ghSumWh: number;
    dhSumWh: number;
    bnSumWh: number;
    t2mSum: number;
    ws10mSum: number;
    count: number;
  }>();

  for (let m = 1; m <= 12; m++) {
    monthlyBuckets.set(m, {
      ghSumWh: 0,
      dhSumWh: 0,
      bnSumWh: 0,
      t2mSum: 0,
      ws10mSum: 0,
      count: 0,
    });
  }

  for (const row of rawHourly) {
    const timeStr = String(row['time(UTC)'] ?? row['time'] ?? '');
    const { month, day, hour } = parseTimePart(timeStr);

    const gh = Number(row['G(h)'] ?? row['gh'] ?? 0);
    const dh = Number(row['D(h)'] ?? row['Gd(h)'] ?? row['dh'] ?? 0);
    const bn = Number(row['Bn'] ?? row['Gb(n)'] ?? row['bn'] ?? 0);
    const t2m = Number(row['T2m'] ?? row['t2m'] ?? 0);
    const ws10m = Number(row['WS10m'] ?? row['ws10m'] ?? 0);

    hourlyData.push({
      time: timeStr,
      month,
      day,
      hour,
      gh,
      dh,
      bn,
      t2m,
      ws10m,
    });

    const bucket = monthlyBuckets.get(month);
    if (bucket) {
      bucket.ghSumWh += gh;
      bucket.dhSumWh += dh;
      bucket.bnSumWh += bn;
      bucket.t2mSum += t2m;
      bucket.ws10mSum += ws10m;
      bucket.count++;
    }
  }

  const monthlyAggregates: MonthlyAggregate[] = [];
  for (let m = 1; m <= 12; m++) {
    const rawM = rawMonthly.find((item: any) => Number(item.month) === m);
    if (rawM) {
      monthlyAggregates.push({
        month: m,
        ghSumKwhM2: Number(rawM['G(h)_m'] ?? rawM['H(h)_m'] ?? 0),
        dhSumKwhM2: Number(rawM['D(h)_m'] ?? rawM['H(d)_m'] ?? 0),
        bnSumKwhM2: Number(rawM['Bn_m'] ?? rawM['Hb(n)_m'] ?? 0),
        avgT2m: Number(rawM['T2m'] ?? 0),
        avgWs10m: Number(rawM['WS10m'] ?? 0),
      });
    } else {
      const bucket = monthlyBuckets.get(m)!;
      if (bucket.count > 0) {
        monthlyAggregates.push({
          month: m,
          ghSumKwhM2: Number((bucket.ghSumWh / 1000).toFixed(2)),
          dhSumKwhM2: Number((bucket.dhSumWh / 1000).toFixed(2)),
          bnSumKwhM2: Number((bucket.bnSumWh / 1000).toFixed(2)),
          avgT2m: Number((bucket.t2mSum / bucket.count).toFixed(2)),
          avgWs10m: Number((bucket.ws10mSum / bucket.count).toFixed(2)),
        });
      } else {
        monthlyAggregates.push({
          month: m,
          ghSumKwhM2: 0,
          dhSumKwhM2: 0,
          bnSumKwhM2: 0,
          avgT2m: 0,
          avgWs10m: 0,
        });
      }
    }
  }

  const annualGhKwhM2 = Number(
    monthlyAggregates.reduce((acc, m) => acc + m.ghSumKwhM2, 0).toFixed(2)
  );
  const annualDhKwhM2 = Number(
    monthlyAggregates.reduce((acc, m) => acc + m.dhSumKwhM2, 0).toFixed(2)
  );
  const annualBnKwhM2 = Number(
    monthlyAggregates.reduce((acc, m) => acc + m.bnSumKwhM2, 0).toFixed(2)
  );

  return {
    provenance: PROVENANCE_TAG,
    calculatedAt: meta.calculatedAt ?? new Date().toISOString(),
    location,
    metadata: {
      meteoDb: inputs.meteo_db,
      startYear: inputs.year_min !== undefined ? Number(inputs.year_min) : undefined,
      endYear: inputs.year_max !== undefined ? Number(inputs.year_max) : undefined,
      parameterHash: meta.parameterHash,
      cached: meta.cached ?? false,
      source: meta.source ?? 'live',
    },
    annualGhKwhM2,
    annualDhKwhM2,
    annualBnKwhM2,
    monthlyAggregates,
    hourlyData,
  };
}

export interface PvgisFetchOptions extends PvgisTmyOptions {
  cache?: PvgisCache;
  offlineOnly?: boolean;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  fixturesDir?: string;
}

const GOLDEN_COORDINATES = [
  { name: 'cape_town_city_bowl', lat: -33.9249, lon: 18.4241 },
  { name: 'bellville', lat: -33.8943, lon: 18.6294 },
  { name: 'somerset_west', lat: -34.0757, lon: 18.8433 },
];

const goldenFixtureCache = new Map<string, Promise<unknown>>();

/**
 * Clears the in-memory golden fixture memoization cache (useful in tests).
 */
export function clearGoldenFixtureCache(): void {
  goldenFixtureCache.clear();
}

function loadGoldenFixtureFile(filePath: string): Promise<unknown> {
  const cached = goldenFixtureCache.get(filePath);
  if (cached) {
    return cached;
  }

  const pending: Promise<unknown> = readFile(filePath, 'utf8')
    .then((raw) => JSON.parse(raw) as unknown)
    .catch(() => {
      if (goldenFixtureCache.get(filePath) === pending) {
        goldenFixtureCache.delete(filePath);
      }
      return null;
    });

  goldenFixtureCache.set(filePath, pending);
  return pending;
}

async function resolveGoldenFixture(
  lat: number,
  lon: number,
  customFixturesDir?: string
): Promise<unknown> {
  const baseDir = customFixturesDir ?? resolve(dirname(fileURLToPath(import.meta.url)), '../../../fixtures/pvgis');
  for (const item of GOLDEN_COORDINATES) {
    const latDiff = Math.abs(lat - item.lat);
    const lonDiff = Math.abs(lon - item.lon);
    if (latDiff <= 0.005 && lonDiff <= 0.005) {
      const filePath = resolve(baseDir, `${item.name}.json`);
      const parsed = await loadGoldenFixtureFile(filePath);
      if (parsed !== null) {
        return parsed;
      }
    }
  }
  return null;
}

/**
 * Fetches typical meteorological year data from PVGIS with caching and offline golden fallback.
 * Strictly adheres to Decision D-19 (GET only), D-21 (last-known-good), and D-36 (parameter-hash cache).
 *
 * FAILS CLOSED: Never invents synthetic solar irradiance or fake yield.
 */
export async function fetchPvgisTmy(options: PvgisFetchOptions): Promise<TmyDataset> {
  const {
    lat,
    lon,
    startyear = 2005,
    endyear = 2020,
    cache,
    offlineOnly = false,
    timeoutMs = 15000,
    fetchFn = globalThis.fetch,
    fixturesDir,
  } = options;

  validateCapeTownCoordinates(lat, lon);
  const parameterHash = computeParameterHash(lat, lon, startyear, endyear);

  // 1. Check parameter-hash cache
  if (cache) {
    const cachedData = await cache.get(parameterHash);
    if (cachedData) {
      return {
        ...cachedData,
        metadata: {
          ...cachedData.metadata,
          cached: true,
          source: 'cache',
        },
      };
    }
  }

  // 2. If offline-only, attempt golden fixture resolution
  if (offlineOnly) {
    const fixtureData = await resolveGoldenFixture(lat, lon, fixturesDir);
    if (fixtureData) {
      const dataset = parsePvgisTmyResponse(fixtureData, {
        lat,
        lon,
        parameterHash,
        source: 'fixture',
        cached: false,
      });
      if (cache) {
        await cache.set(parameterHash, dataset);
      }
      return dataset;
    }

    // Check last-known-good in cache before failing
    if (cache) {
      const lastKnown = await cache.getLastKnownGood(parameterHash);
      if (lastKnown) {
        return {
          ...lastKnown,
          metadata: {
            ...lastKnown.metadata,
            cached: true,
            source: 'fallback_disk',
          },
        };
      }
    }

    // Zero synthetic fallback: fail closed
    throw new Error(
      `NO_METEOROLOGICAL_DATA: No cached data or golden fixture found for coordinates (${lat}, ${lon}) in offline mode`
    );
  }

  // 3. Online fetch via HTTP GET
  const url = buildPvgisTmyUrl({ lat, lon, startyear, endyear });
  let response: Response;

  try {
    response = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      throw new Error(`PVGIS API returned HTTP ${response.status}: ${response.statusText}`);
    }

    const json = await response.json();
    const dataset = parsePvgisTmyResponse(json, {
      lat,
      lon,
      parameterHash,
      source: 'live',
      cached: false,
    });

    if (cache) {
      await cache.set(parameterHash, dataset);
    }

    return dataset;
  } catch (error: any) {
    // Upstream network or timeout failure: check last-known-good cache fallback (Decision D-21)
    if (cache) {
      const fallback = await cache.getLastKnownGood(parameterHash);
      if (fallback) {
        return {
          ...fallback,
          metadata: {
            ...fallback.metadata,
            cached: true,
            source: 'fallback_disk',
          },
        };
      }
    }

    // Also check golden fixture before failing
    const fixtureData = await resolveGoldenFixture(lat, lon, fixturesDir);
    if (fixtureData) {
      const dataset = parsePvgisTmyResponse(fixtureData, {
        lat,
        lon,
        parameterHash,
        source: 'fixture',
        cached: false,
      });
      if (cache) {
        await cache.set(parameterHash, dataset);
      }
      return dataset;
    }

    throw new Error(
      `NO_METEOROLOGICAL_DATA: PVGIS API request failed and no cached data or fallback available for (${lat}, ${lon}): ${error.message}`,
      { cause: error }
    );
  }
}
