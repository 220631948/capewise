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
 *   - Validate Cape Town bounding box (-34.5 to -33.5 S, 18.2 to 19.2 E)
 *     and array tilt [0, 90] degrees.
 *   - Enforce query parameter precision (4-6 decimal places).
 *   - Parse PVGIS v5.3 TMY response: extract hourly and aggregated monthly
 *     G(h), D(h)/Gd(h), Bn/Gb(n), T2m, and WS10m.
 *   - Transpose horizontal irradiance onto Plane-of-Array (Hay-Davies sky
 *     model with ground albedo 0.2) and map Southern Hemisphere compass
 *     azimuth (0°=N, 90°=E, 180°=S, 270°=W) to PVGIS aspect convention.
 *   - Compute hourly PV yield with Faiman cell temperature correction using
 *     T2m and WS10m.
 *   - Return structured TmyDataset with provenance 'PVGIS_TMY_V5_3'.
 *   - Zero synthetic fallback: fail closed with NO_METEOROLOGICAL_DATA when
 *     offline and no cached data exists.
 *
 * ARCHITECTURE ROLE:
 *   Meteorological adapter layer feeding solar yield simulation in FEAT-SOL-001.
 *   Interacts with PvgisCache (src/services/solar/pvgisCache.ts).
 *
 * KEY ELEMENTS:
 *   - PVGIS_TMY_ENDPOINT, CAPE_TOWN_BOUNDS, PROVENANCE_TAG, POA_GROUND_ALBEDO
 *   - validateCapeTownCoordinates, validateTiltDegrees, mapCompassAzimuthToPvgisAspect
 *   - buildPvgisTmyUrl, parsePvgisTmyResponse, fetchPvgisTmy
 *   - transposeToPlaneOfArray, computeHourlyPvYieldKwh
 *   - HourlyRecord, MonthlyAggregate, TmyDataset, PoaIrradianceResult
 * ============================================================
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeParameterHash, type PvgisCache } from './pvgisCache.ts';

export const PVGIS_TMY_ENDPOINT = 'https://re.jrc.ec.europa.eu/api/v5_3/tmy';

export const CAPE_TOWN_BOUNDS = {
  minLat: -34.5,
  maxLat: -33.5,
  minLon: 18.2,
  maxLon: 19.2,
} as const;

export const PROVENANCE_TAG = 'PVGIS_TMY_V5_3' as const;
export const POA_GROUND_ALBEDO = 0.2;

const DEG_TO_RAD = Math.PI / 180;
const SOLAR_CONSTANT_WM2 = 1367;
const DAYS_BEFORE_MONTH = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334] as const;

// Faiman cell temperature model constants for c-Si modules (PVGIS standard)
const FAIMAN_U0 = 25.0; // W/(m^2 * C)
const FAIMAN_U1 = 6.84; // W/(m^2 * C * (m/s))
const STC_CELL_TEMP_C = 25.0;
const TEMP_COEFF_PER_C = -0.004; // -0.4% / C

export interface PvgisAdapterError extends Error {
  code: string;
  status: number;
}

function createPvgisError(
  code: string,
  message: string,
  status: number,
  cause?: unknown
): PvgisAdapterError {
  const err = (
    cause !== undefined ? new Error(`${code}: ${message}`, { cause }) : new Error(`${code}: ${message}`)
  ) as PvgisAdapterError;
  err.code = code;
  err.status = status;
  return err;
}

/**
 * Validates that coordinates fall strictly within the Cape Town metropolitan bounding box.
 * Rejects invalid, non-finite, or out-of-bounds coordinates.
 */
export function validateCapeTownCoordinates(lat: number, lon: number): void {
  if (typeof lat !== 'number' || typeof lon !== 'number' || Number.isNaN(lat) || Number.isNaN(lon)) {
    throw createPvgisError(
      'INVALID_COORDINATES',
      `Latitude and longitude must be valid numbers (received lat=${lat}, lon=${lon})`,
      400
    );
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw createPvgisError(
      'INVALID_COORDINATES',
      `Coordinates must be finite numbers (received lat=${lat}, lon=${lon})`,
      400
    );
  }
  if (
    lat < CAPE_TOWN_BOUNDS.minLat ||
    lat > CAPE_TOWN_BOUNDS.maxLat ||
    lon < CAPE_TOWN_BOUNDS.minLon ||
    lon > CAPE_TOWN_BOUNDS.maxLon
  ) {
    throw createPvgisError(
      'OUT_OF_BOUNDS',
      `Coordinates (${lat}, ${lon}) lie outside Cape Town bounding box ` +
        `[${CAPE_TOWN_BOUNDS.minLat}..${CAPE_TOWN_BOUNDS.maxLat} lat, ${CAPE_TOWN_BOUNDS.minLon}..${CAPE_TOWN_BOUNDS.maxLon} lon]`,
      400
    );
  }
}

/**
 * Validates that panel tilt angle is a finite number within [0, 90] degrees.
 */
export function validateTiltDegrees(tiltDegrees: number): void {
  if (typeof tiltDegrees !== 'number' || !Number.isFinite(tiltDegrees)) {
    throw createPvgisError(
      'INVALID_TILT',
      `Panel tiltDegrees must be a finite number (received ${tiltDegrees})`,
      400
    );
  }
  if (tiltDegrees < 0 || tiltDegrees > 90) {
    throw createPvgisError(
      'INVALID_TILT',
      `Panel tiltDegrees must be within [0, 90] degrees (received ${tiltDegrees})`,
      400
    );
  }
}

/**
 * Maps Southern Hemisphere compass azimuth (0° = North, 90° = East, 180° = South, 270° = West)
 * to PVGIS aspect convention (0° = South, -90° = East, +90° = West, -180° / +180° = North).
 */
export function mapCompassAzimuthToPvgisAspect(azimuthDegrees: number): number {
  if (typeof azimuthDegrees !== 'number' || !Number.isFinite(azimuthDegrees)) {
    throw createPvgisError(
      'INVALID_AZIMUTH',
      `Panel azimuthDegrees must be a finite number (received ${azimuthDegrees})`,
      400
    );
  }
  const normalizedCompass = ((azimuthDegrees % 360) + 360) % 360;
  const aspect = normalizedCompass - 180;
  return Object.is(aspect, -0) ? 0 : aspect;
}

export interface PoaTranspositionOptions {
  lat: number;
  lon: number;
  tiltDegrees: number;
  azimuthDegrees: number; // Compass azimuth: 0° = North, 90° = East, 180° = South, 270° = West
  albedo?: number; // Default 0.2
}

export interface PoaIrradianceResult {
  poaGlobalWm2: number;
  poaBeamWm2: number;
  poaDiffuseWm2: number;
  poaGroundWm2: number;
  cosZenith: number;
  cosIncidence: number;
  pvgisAspectDegrees: number;
}

/**
 * Transposes hourly horizontal irradiance (G(h), Gb(n), Gd(h)) onto a tilted
 * Plane-of-Array using the Hay-Davies anisotropic sky model and ground albedo 0.2.
 */
export function transposeToPlaneOfArray(
  record: Pick<HourlyRecord, 'month' | 'day' | 'hour' | 'gh' | 'bn' | 'dh'>,
  options: PoaTranspositionOptions
): PoaIrradianceResult {
  const { lat, lon, tiltDegrees, azimuthDegrees, albedo = POA_GROUND_ALBEDO } = options;
  validateTiltDegrees(tiltDegrees);
  const pvgisAspectDegrees = mapCompassAzimuthToPvgisAspect(azimuthDegrees);

  const monthIdx = Math.min(12, Math.max(1, Math.floor(record.month))) - 1;
  const dayOfYear = DAYS_BEFORE_MONTH[monthIdx] + Math.min(31, Math.max(1, Math.floor(record.day)));

  // Spencer (1971) fractional year, solar declination, and equation of time
  const b = (2 * Math.PI * (dayOfYear - 1)) / 365;
  const declination =
    0.006918 -
    0.399912 * Math.cos(b) +
    0.070257 * Math.sin(b) -
    0.006758 * Math.cos(2 * b) +
    0.000907 * Math.sin(2 * b) -
    0.002697 * Math.cos(3 * b) +
    0.00148 * Math.sin(3 * b);

  const eotMinutes =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(b) -
      0.032077 * Math.sin(b) -
      0.014615 * Math.cos(2 * b) -
      0.040849 * Math.sin(2 * b));

  // Local solar time at interval midpoint (UTC hour + 0.5)
  const solarTimeHours = record.hour + 0.5 + lon / 15 + eotMinutes / 60;
  const hourAngle = (solarTimeHours - 12) * 15 * DEG_TO_RAD;

  const latRad = lat * DEG_TO_RAD;
  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const sinDec = Math.sin(declination);
  const cosDec = Math.cos(declination);

  // Sun unit vector in local East-North-Up (ENU) frame
  const sunE = -cosDec * Math.sin(hourAngle);
  const sunN = cosLat * sinDec - sinLat * cosDec * Math.cos(hourAngle);
  const sunU = sinLat * sinDec + cosLat * cosDec * Math.cos(hourAngle); // cos(zenith)

  const gh = Math.max(0, record.gh);
  const bn = Math.max(0, record.bn);
  const dh = Math.max(0, record.dh);

  if (sunU <= 0 || gh <= 0) {
    return {
      poaGlobalWm2: 0,
      poaBeamWm2: 0,
      poaDiffuseWm2: 0,
      poaGroundWm2: 0,
      cosZenith: sunU,
      cosIncidence: 0,
      pvgisAspectDegrees,
    };
  }

  // Panel surface normal in ENU frame from tilt and PVGIS aspect (0°=South, ±180°=North)
  // Convert PVGIS aspect back to compass azimuth: compass = aspect + 180
  const tiltRad = tiltDegrees * DEG_TO_RAD;
  const compassRad = (pvgisAspectDegrees + 180) * DEG_TO_RAD;
  const sinTilt = Math.sin(tiltRad);
  const cosTilt = Math.cos(tiltRad);
  const normE = sinTilt * Math.sin(compassRad);
  const normN = sinTilt * Math.cos(compassRad);
  const normU = cosTilt;

  const cosIncidence = Math.max(0, sunE * normE + sunN * normN + sunU * normU);

  // Hay-Davies anisotropic sky transposition model
  const poaBeamWm2 = bn * cosIncidence;
  const extraterrestrialNormal =
    SOLAR_CONSTANT_WM2 * (1 + 0.033 * Math.cos((2 * Math.PI * dayOfYear) / 365));
  const anisotropyIndex = Math.min(1, Math.max(0, bn / extraterrestrialNormal));
  // Clamp cos(zenith) at cos(85 deg) ~= 0.0872 to avoid horizon singularity
  const rb = cosIncidence / Math.max(sunU, 0.0872);
  const poaDiffuseWm2 =
    dh * (anisotropyIndex * rb + (1 - anisotropyIndex) * ((1 + cosTilt) / 2));
  const poaGroundWm2 = gh * albedo * ((1 - cosTilt) / 2);
  const poaGlobalWm2 = Math.max(0, poaBeamWm2 + poaDiffuseWm2 + poaGroundWm2);

  return {
    poaGlobalWm2,
    poaBeamWm2,
    poaDiffuseWm2,
    poaGroundWm2,
    cosZenith: sunU,
    cosIncidence,
    pvgisAspectDegrees,
  };
}

export interface PvYieldOptions {
  poaIrradianceWm2: number;
  systemCapacityKwp: number;
  derateFactor?: number;
  t2m: number; // Ambient 2m temperature (°C)
  ws10m: number; // 10m wind speed (m/s)
}

/**
 * Computes hourly PV yield (kWh) from transposed POA irradiance, system capacity,
 * derate factor, and Faiman cell temperature correction using T2m and WS10m.
 */
export function computeHourlyPvYieldKwh(options: PvYieldOptions): number {
  const { poaIrradianceWm2, systemCapacityKwp, derateFactor = 1.0, t2m, ws10m } = options;
  if (
    !Number.isFinite(poaIrradianceWm2) ||
    poaIrradianceWm2 <= 0 ||
    !Number.isFinite(systemCapacityKwp) ||
    systemCapacityKwp <= 0
  ) {
    return 0;
  }

  const effectiveDerate =
    Number.isFinite(derateFactor) && derateFactor > 0 ? derateFactor : 1.0;
  const windSpeed = Number.isFinite(ws10m) && ws10m >= 0 ? ws10m : 0;
  const ambientTemp = Number.isFinite(t2m) ? t2m : STC_CELL_TEMP_C;

  const cellTempC = ambientTemp + poaIrradianceWm2 / (FAIMAN_U0 + FAIMAN_U1 * windSpeed);
  const tempFactor = Math.max(
    0.5,
    Math.min(1.15, 1 + TEMP_COEFF_PER_C * (cellTempC - STC_CELL_TEMP_C))
  );

  return Math.max(0, systemCapacityKwp * (poaIrradianceWm2 / 1000) * tempFactor * effectiveDerate);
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
  tiltDegrees?: number;
  azimuthDegrees?: number;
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

function resolveDefaultFixturesDir(): string {
  if (typeof import.meta?.url === 'string' && import.meta.url.startsWith('file:')) {
    return resolve(dirname(fileURLToPath(import.meta.url)), '../../../fixtures/pvgis');
  }
  return resolve(process.cwd(), 'fixtures/pvgis');
}

function resolveGoldenFixture(lat: number, lon: number, customFixturesDir?: string): any | null {
  const baseDir = customFixturesDir ?? resolveDefaultFixturesDir();
  for (const item of GOLDEN_COORDINATES) {
    const latDiff = Math.abs(lat - item.lat);
    const lonDiff = Math.abs(lon - item.lon);
    if (latDiff <= 0.005 && lonDiff <= 0.005) {
      const filePath = resolve(baseDir, `${item.name}.json`);
      if (existsSync(filePath)) {
        try {
          return JSON.parse(readFileSync(filePath, 'utf8'));
        } catch {
          return null;
        }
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
    tiltDegrees,
    azimuthDegrees,
    cache,
    offlineOnly = false,
    timeoutMs = 15000,
    fetchFn = globalThis.fetch,
    fixturesDir,
  } = options;

  validateCapeTownCoordinates(lat, lon);
  if (tiltDegrees !== undefined) {
    validateTiltDegrees(tiltDegrees);
  }
  if (azimuthDegrees !== undefined) {
    mapCompassAzimuthToPvgisAspect(azimuthDegrees);
  }
  const parameterHash = computeParameterHash(
    lat,
    lon,
    startyear,
    endyear,
    tiltDegrees,
    azimuthDegrees
  );

  // 1. Check parameter-hash cache
  if (cache) {
    const cachedData = cache.get(parameterHash);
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
    const fixtureData = resolveGoldenFixture(lat, lon, fixturesDir);
    if (fixtureData) {
      const dataset = parsePvgisTmyResponse(fixtureData, {
        lat,
        lon,
        parameterHash,
        source: 'fixture',
        cached: false,
      });
      if (cache) {
        cache.set(parameterHash, dataset);
      }
      return dataset;
    }

    // Check last-known-good in cache before failing
    if (cache) {
      const lastKnown = cache.getLastKnownGood(parameterHash);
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
    throw createPvgisError(
      'NO_METEOROLOGICAL_DATA',
      `No cached data or golden fixture found for coordinates (${lat}, ${lon}) in offline mode`,
      503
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
      cache.set(parameterHash, dataset);
    }

    return dataset;
  } catch (error: any) {
    // Upstream network or timeout failure: check last-known-good cache fallback (Decision D-21)
    if (cache) {
      const fallback = cache.getLastKnownGood(parameterHash);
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
    const fixtureData = resolveGoldenFixture(lat, lon, fixturesDir);
    if (fixtureData) {
      const dataset = parsePvgisTmyResponse(fixtureData, {
        lat,
        lon,
        parameterHash,
        source: 'fixture',
        cached: false,
      });
      if (cache) {
        cache.set(parameterHash, dataset);
      }
      return dataset;
    }

    throw createPvgisError(
      'NO_METEOROLOGICAL_DATA',
      `PVGIS API request failed and no cached data or fallback available for (${lat}, ${lon}): ${error.message}`,
      503,
      error
    );
  }
}
