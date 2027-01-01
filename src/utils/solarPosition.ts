/**
 * ============================================================
 * FILE: src/utils/solarPosition.ts
 * PURPOSE:
 *   Pure-TypeScript astronomical solar position and lighting-window calculator
 *   for Cape Town location scouting and event planning. Computes sunrise,
 *   sunset, solar noon, golden-hour windows, blue-hour windows, solar azimuth,
 *   and solar elevation for any valid EPSG:4326 [lng, lat] coordinate and date.
 *
 * RESPONSIBILITIES:
 *   - Strictly validate EPSG:4326 [lng, lat] coordinates via coordinateGuards.ts
 *     and reject Null Island [0, 0] or non-finite values
 *   - Compute solar azimuth (0-360° clockwise from true North) and solar
 *     elevation (-90° to +90°) using NOAA / Jean Meeus solar equations
 *   - Compute morning and evening blue-hour (-6° to -4°) and golden-hour
 *     (-4° to +6°) windows plus sunrise/sunset (-0.833° atmospheric refraction)
 *   - Format local South African Standard Time (UTC+2, no DST) labels cleanly
 *   - Remain strictly isolated from rooftop PV modeling in SolarSiteService.ts
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency pure utility consumed by FilmEventsScreenerPage,
 *   filmEventsBriefPdf.ts, and unit tests.
 *
 * KEY ELEMENTS:
 *   - calculateSolarPosition(coordinates, dateUtc)
 *   - calculateDailySolarWindows(coordinates, dateIso)
 *   - SolarPositionPoint, SolarTimeWindow, DailySolarSchedule
 *
 * DEPENDENCIES:
 *   - ./coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input:  EPSG:4326 [lng, lat] tuple + YYYY-MM-DD shoot/event date
 *   Output: DailySolarSchedule with sunrise/sunset, golden/blue hours,
 *           daylight duration, solar noon, and hourly azimuth/elevation track
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created pure-TS astronomical solar lighting calculator for
 *     the public /film-events-screener tool.
 *
 * AI AGENT NOTES:
 *   - Keep strictly pure TypeScript with zero Node-only or external runtime imports.
 *   - Do not modify rooftop PV validation in src/services/solar/SolarSiteService.ts.
 * ============================================================
 */

import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from './coordinateGuards';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const MS_PER_DAY = 86_400_000;
const MS_PER_MINUTE = 60_000;
const SAST_OFFSET_MINUTES = 120; // Africa/Johannesburg UTC+2 (no DST)

const SUNRISE_SUNSET_ELEVATION_DEG = -0.833;
const GOLDEN_HOUR_UPPER_DEG = 6.0;
const GOLDEN_HOUR_LOWER_DEG = -4.0;
const BLUE_HOUR_LOWER_DEG = -6.0;

export interface SolarPositionPoint {
  timestampIso: string;
  localTimeSast: string;
  azimuthDegrees: number;
  elevationDegrees: number;
  compassDirection: string;
}

export interface SolarTimeWindow {
  startIso: string | null;
  endIso: string | null;
  startLocalSast: string | null;
  endLocalSast: string | null;
}

export interface DailySolarSchedule {
  dateIso: string;
  timezoneLabel: 'SAST (UTC+2)';
  coordinates: [number, number];
  sunriseIso: string | null;
  sunriseLocalSast: string | null;
  sunsetIso: string | null;
  sunsetLocalSast: string | null;
  solarNoonIso: string;
  solarNoonLocalSast: string;
  daylightDurationMinutes: number | null;
  morningBlueHour: SolarTimeWindow;
  morningGoldenHour: SolarTimeWindow;
  eveningGoldenHour: SolarTimeWindow;
  eveningBlueHour: SolarTimeWindow;
  solarNoonPosition: SolarPositionPoint;
  hourlyTrack: SolarPositionPoint[];
}

function validateCoordinatesOrThrow(coordinates: readonly [number, number]): [number, number] {
  if (!Array.isArray(coordinates) || coordinates.length !== 2) {
    throw new Error('Coordinates must be an EPSG:4326 [lng, lat] tuple.');
  }
  const [lng, lat] = coordinates;
  if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
    throw new Error(
      `Invalid EPSG:4326 coordinates [${String(lng)}, ${String(lat)}]: finite non-Null-Island [lng, lat] required.`,
    );
  }
  return [lng, lat];
}

function parseDateIsoParts(dateIso: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso.trim());
  if (!match) {
    throw new Error(`Invalid date "${dateIso}": expected YYYY-MM-DD format.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date "${dateIso}".`);
  }
  return { year, month, day };
}

function toJulianDay(dateUtc: Date): number {
  return dateUtc.getTime() / MS_PER_DAY + 2440587.5;
}

function formatLocalSastTime(dateUtc: Date | null): string | null {
  if (!dateUtc) return null;
  const sast = new Date(dateUtc.getTime() + SAST_OFFSET_MINUTES * MS_PER_MINUTE);
  const hh = String(sast.getUTCHours()).padStart(2, '0');
  const mm = String(sast.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function azimuthToCompassDirection(azimuthDegrees: number): string {
  const normalized = ((azimuthDegrees % 360) + 360) % 360;
  const directions = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
  const idx = Math.round(normalized / 45) % 8;
  return directions[idx];
}

interface SolarEphemeris {
  declinationRad: number;
  equationOfTimeMinutes: number;
}

/**
 * Computes solar declination (radians) and equation of time (minutes)
 * using NOAA / Jean Meeus low-precision astronomical formulas (~0.01° accuracy).
 */
function computeSolarEphemeris(julianDay: number): SolarEphemeris {
  const julianCentury = (julianDay - 2451545.0) / 36525.0;

  const geomMeanLongSunDeg =
    (280.46646 + julianCentury * (36000.76983 + julianCentury * 0.0003032)) % 360;
  const geomMeanAnomSunDeg =
    357.52911 + julianCentury * (35999.05029 - 0.0001537 * julianCentury);
  const eccentEarthOrbit =
    0.016708634 - julianCentury * (0.000042037 + 0.0000001267 * julianCentury);

  const anomRad = geomMeanAnomSunDeg * DEG_TO_RAD;
  const sunEqOfCtr =
    Math.sin(anomRad) * (1.914602 - julianCentury * (0.004817 + 0.000014 * julianCentury)) +
    Math.sin(2 * anomRad) * (0.019993 - 0.000101 * julianCentury) +
    Math.sin(3 * anomRad) * 0.000289;

  const sunTrueLongDeg = geomMeanLongSunDeg + sunEqOfCtr;
  const omegaRad = (125.04 - 1934.136 * julianCentury) * DEG_TO_RAD;
  const sunAppLongDeg = sunTrueLongDeg - 0.00569 - 0.00478 * Math.sin(omegaRad);

  const meanObliqEclipticDeg =
    23 +
    (26 +
      (21.448 - julianCentury * (46.815 + julianCentury * (0.00059 - julianCentury * 0.001813))) /
        60) /
      60;
  const obliqCorrDeg = meanObliqEclipticDeg + 0.00256 * Math.cos(omegaRad);
  const obliqCorrRad = obliqCorrDeg * DEG_TO_RAD;

  const declinationRad = Math.asin(Math.sin(obliqCorrRad) * Math.sin(sunAppLongDeg * DEG_TO_RAD));

  const varY = Math.tan(obliqCorrRad / 2) ** 2;
  const longRad = geomMeanLongSunDeg * DEG_TO_RAD;
  const eqOfTimeRad =
    varY * Math.sin(2 * longRad) -
    2 * eccentEarthOrbit * Math.sin(anomRad) +
    4 * eccentEarthOrbit * varY * Math.sin(anomRad) * Math.cos(2 * longRad) -
    0.5 * varY * varY * Math.sin(4 * longRad) -
    1.25 * eccentEarthOrbit * eccentEarthOrbit * Math.sin(2 * anomRad);

  return {
    declinationRad,
    equationOfTimeMinutes: 4 * eqOfTimeRad * RAD_TO_DEG,
  };
}

/**
 * Calculates solar azimuth (0-360° clockwise from North) and solar elevation
 * (degrees above horizon, including approximate atmospheric refraction) for a
 * validated EPSG:4326 [lng, lat] coordinate and UTC Date.
 */
export function calculateSolarPosition(
  coordinates: readonly [number, number],
  dateUtc: Date,
): SolarPositionPoint {
  const [lng, lat] = validateCoordinatesOrThrow(coordinates);
  if (!(dateUtc instanceof Date) || !Number.isFinite(dateUtc.getTime())) {
    throw new Error('A valid Date instance is required for solar position calculation.');
  }

  const jd = toJulianDay(dateUtc);
  const { declinationRad, equationOfTimeMinutes } = computeSolarEphemeris(jd);

  const utcMinutes =
    dateUtc.getUTCHours() * 60 +
    dateUtc.getUTCMinutes() +
    dateUtc.getUTCSeconds() / 60 +
    dateUtc.getUTCMilliseconds() / 60_000;

  const trueSolarTimeMinutes = (((utcMinutes + equationOfTimeMinutes + 4 * lng) % 1440) + 1440) % 1440;
  const hourAngleDeg =
    trueSolarTimeMinutes / 4 < 0
      ? trueSolarTimeMinutes / 4 + 180
      : trueSolarTimeMinutes / 4 - 180;

  const latRad = lat * DEG_TO_RAD;
  const hourAngleRad = hourAngleDeg * DEG_TO_RAD;

  const cosZenith = Math.max(
    -1,
    Math.min(
      1,
      Math.sin(latRad) * Math.sin(declinationRad) +
        Math.cos(latRad) * Math.cos(declinationRad) * Math.cos(hourAngleRad),
    ),
  );
  const zenithRad = Math.acos(cosZenith);
  const zenithDeg = zenithRad * RAD_TO_DEG;
  const rawElevationDeg = 90 - zenithDeg;

  // Approximate atmospheric refraction correction (NOAA formula)
  let refractionDeg = 0;
  if (rawElevationDeg > 85) {
    refractionDeg = 0;
  } else if (rawElevationDeg > 5) {
    const tanElev = Math.tan(rawElevationDeg * DEG_TO_RAD);
    refractionDeg =
      (58.1 / tanElev - 0.07 / tanElev ** 3 + 0.000086 / tanElev ** 5) / 3600;
  } else if (rawElevationDeg > -0.575) {
    refractionDeg =
      (1735 +
        rawElevationDeg *
          (-518.2 +
            rawElevationDeg *
              (103.4 + rawElevationDeg * (-12.79 + rawElevationDeg * 0.711)))) /
      3600;
  } else {
    refractionDeg = -20.772 / Math.tan(rawElevationDeg * DEG_TO_RAD) / 3600;
  }

  const elevationDegrees = Number((rawElevationDeg + refractionDeg).toFixed(2));

  let azimuthDegrees = 0;
  const denom = Math.cos(latRad) * Math.sin(zenithRad);
  if (Math.abs(denom) > 1e-9) {
    const cosAz = Math.max(
      -1,
      Math.min(
        1,
        (Math.sin(latRad) * Math.cos(zenithRad) - Math.sin(declinationRad)) / denom,
      ),
    );
    const azBase = Math.acos(cosAz) * RAD_TO_DEG;
    azimuthDegrees = hourAngleDeg > 0 ? (azBase + 180) % 360 : (540 - azBase) % 360;
  }

  const roundedAzimuth = Number(azimuthDegrees.toFixed(1));
  return {
    timestampIso: dateUtc.toISOString(),
    localTimeSast: formatLocalSastTime(dateUtc) ?? '00:00',
    azimuthDegrees: roundedAzimuth,
    elevationDegrees,
    compassDirection: azimuthToCompassDirection(roundedAzimuth),
  };
}

/**
 * Solves for the UTC Date when the sun crosses `targetElevationDeg` on the
 * morning (`rising = true`) or evening (`rising = false`) side of solar noon.
 */
function solveSolarElevationCrossing(
  latDeg: number,
  lngDeg: number,
  baseMidnightUtcMs: number,
  targetElevationDeg: number,
  rising: boolean,
): Date | null {
  // First estimate at local noon (12:00 SAST = 10:00 UTC)
  const noonEstimateMs = baseMidnightUtcMs + (12 * 60 - SAST_OFFSET_MINUTES) * MS_PER_MINUTE;
  const { declinationRad, equationOfTimeMinutes } = computeSolarEphemeris(
    toJulianDay(new Date(noonEstimateMs)),
  );

  const solarNoonUtcMinutes = 720 - 4 * lngDeg - equationOfTimeMinutes;
  const latRad = latDeg * DEG_TO_RAD;
  const targetZenithRad = (90 - targetElevationDeg) * DEG_TO_RAD;

  const cosHourAngle =
    (Math.cos(targetZenithRad) - Math.sin(latRad) * Math.sin(declinationRad)) /
    (Math.cos(latRad) * Math.cos(declinationRad));

  if (!Number.isFinite(cosHourAngle) || cosHourAngle < -1 || cosHourAngle > 1) {
    return null;
  }

  const hourAngleDeg = Math.acos(cosHourAngle) * RAD_TO_DEG;
  const crossingMinutesUtc = rising
    ? solarNoonUtcMinutes - hourAngleDeg * 4
    : solarNoonUtcMinutes + hourAngleDeg * 4;

  // One refinement pass using ephemeris at the estimated crossing time
  const roughDate = new Date(baseMidnightUtcMs + crossingMinutesUtc * MS_PER_MINUTE);
  const refined = computeSolarEphemeris(toJulianDay(roughDate));
  const refinedNoonUtcMinutes = 720 - 4 * lngDeg - refined.equationOfTimeMinutes;
  const refinedCosH =
    (Math.cos(targetZenithRad) - Math.sin(latRad) * Math.sin(refined.declinationRad)) /
    (Math.cos(latRad) * Math.cos(refined.declinationRad));

  if (!Number.isFinite(refinedCosH) || refinedCosH < -1 || refinedCosH > 1) {
    return roughDate;
  }

  const refinedHourAngleDeg = Math.acos(refinedCosH) * RAD_TO_DEG;
  const refinedMinutesUtc = rising
    ? refinedNoonUtcMinutes - refinedHourAngleDeg * 4
    : refinedNoonUtcMinutes + refinedHourAngleDeg * 4;

  return new Date(baseMidnightUtcMs + refinedMinutesUtc * MS_PER_MINUTE);
}

function makeWindow(start: Date | null, end: Date | null): SolarTimeWindow {
  return {
    startIso: start ? start.toISOString() : null,
    endIso: end ? end.toISOString() : null,
    startLocalSast: formatLocalSastTime(start),
    endLocalSast: formatLocalSastTime(end),
  };
}

/**
 * Computes complete daily sunrise, sunset, golden-hour, blue-hour, solar noon,
 * and hourly azimuth/elevation schedule for an EPSG:4326 [lng, lat] coordinate
 * and YYYY-MM-DD shoot/event date (in Africa/Johannesburg SAST, UTC+2).
 */
export function calculateDailySolarWindows(
  coordinates: readonly [number, number],
  dateIso: string,
): DailySolarSchedule {
  const [lng, lat] = validateCoordinatesOrThrow(coordinates);
  const { year, month, day } = parseDateIsoParts(dateIso);

  const baseMidnightUtcMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  const noonEstimateMs = baseMidnightUtcMs + (12 * 60 - SAST_OFFSET_MINUTES) * MS_PER_MINUTE;
  const { equationOfTimeMinutes } = computeSolarEphemeris(toJulianDay(new Date(noonEstimateMs)));
  const solarNoonUtcMinutes = 720 - 4 * lng - equationOfTimeMinutes;
  const solarNoonDate = new Date(baseMidnightUtcMs + solarNoonUtcMinutes * MS_PER_MINUTE);

  const sunrise = solveSolarElevationCrossing(
    lat,
    lng,
    baseMidnightUtcMs,
    SUNRISE_SUNSET_ELEVATION_DEG,
    true,
  );
  const sunset = solveSolarElevationCrossing(
    lat,
    lng,
    baseMidnightUtcMs,
    SUNRISE_SUNSET_ELEVATION_DEG,
    false,
  );

  const morningBlueStart = solveSolarElevationCrossing(
    lat,
    lng,
    baseMidnightUtcMs,
    BLUE_HOUR_LOWER_DEG,
    true,
  );
  const morningGoldenStart = solveSolarElevationCrossing(
    lat,
    lng,
    baseMidnightUtcMs,
    GOLDEN_HOUR_LOWER_DEG,
    true,
  );
  const morningGoldenEnd = solveSolarElevationCrossing(
    lat,
    lng,
    baseMidnightUtcMs,
    GOLDEN_HOUR_UPPER_DEG,
    true,
  );

  const eveningGoldenStart = solveSolarElevationCrossing(
    lat,
    lng,
    baseMidnightUtcMs,
    GOLDEN_HOUR_UPPER_DEG,
    false,
  );
  const eveningGoldenEnd = solveSolarElevationCrossing(
    lat,
    lng,
    baseMidnightUtcMs,
    GOLDEN_HOUR_LOWER_DEG,
    false,
  );
  const eveningBlueEnd = solveSolarElevationCrossing(
    lat,
    lng,
    baseMidnightUtcMs,
    BLUE_HOUR_LOWER_DEG,
    false,
  );

  const daylightDurationMinutes =
    sunrise && sunset
      ? Math.max(0, Math.round((sunset.getTime() - sunrise.getTime()) / MS_PER_MINUTE))
      : null;

  // Hourly solar track from 06:00 to 19:00 SAST (UTC+2)
  const hourlyTrack: SolarPositionPoint[] = [];
  for (let localHour = 6; localHour <= 19; localHour += 1) {
    const utcMs = baseMidnightUtcMs + (localHour * 60 - SAST_OFFSET_MINUTES) * MS_PER_MINUTE;
    hourlyTrack.push(calculateSolarPosition([lng, lat], new Date(utcMs)));
  }

  return {
    dateIso,
    timezoneLabel: 'SAST (UTC+2)',
    coordinates: [lng, lat],
    sunriseIso: sunrise ? sunrise.toISOString() : null,
    sunriseLocalSast: formatLocalSastTime(sunrise),
    sunsetIso: sunset ? sunset.toISOString() : null,
    sunsetLocalSast: formatLocalSastTime(sunset),
    solarNoonIso: solarNoonDate.toISOString(),
    solarNoonLocalSast: formatLocalSastTime(solarNoonDate) ?? '12:00',
    daylightDurationMinutes,
    morningBlueHour: makeWindow(morningBlueStart, morningGoldenStart),
    morningGoldenHour: makeWindow(morningGoldenStart, morningGoldenEnd),
    eveningGoldenHour: makeWindow(eveningGoldenStart, eveningGoldenEnd),
    eveningBlueHour: makeWindow(eveningGoldenEnd, eveningBlueEnd),
    solarNoonPosition: calculateSolarPosition([lng, lat], solarNoonDate),
    hourlyTrack,
  };
}
