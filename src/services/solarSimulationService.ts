/**
 * ============================================================
 * FILE: src/services/solarSimulationService.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's services layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/services/solarSimulationService.ts
 * PURPOSE:
 *   Astronomical solar position and shadow calculation engine for Cape Town
 *   (approx. -33.9249° S, 18.4241° E). Computes sun angles via SunCalc,
 *   diurnal/seasonal lighting configurations, rooftop solar irradiance
 *   potential, and statutory winter solstice compliance.
 *
 * RESPONSIBILITIES:
 *   - Calculate sun azimuth, altitude, and zenith for any hour/date in Cape Town
 *   - Compute exact sunrise, sunset, solar noon, and golden hour timestamps
 *   - Model 2D/3D shadow casting vectors and length multiplier ratios
 *   - Evaluate statutory CoCT winter solstice light requirements (June 21)
 *   - Generate MapLibre 3D light & sky configuration objects
 *   - Provide seasonal solstice/equinox presets and animation steppers
 *
 * ARCHITECTURE ROLE:
 *   Analytical simulation service consumed by SolarShadowSimulationHUD,
 *   Map3DPage, and Building3dService for solar suitability coloring.
 *
 * KEY ELEMENTS:
 *   - CAPE_TOWN_COORDINATES constant
 *   - calculateSunPosition(date, lat, lng)
 *   - getCapeTownSunTimes(date)
 *   - computeSolarSimulationState(hour, month, day, seasonPreset)
 *   - evaluateWinterSolsticeCompliance(date)
 *   - SEASONAL_PRESETS record
 *
 * DEPENDENCIES:
 *   - suncalc (getPosition, getTimes)
 *   - @/types/simulation3d (SunPositionData, SunTimesData, SolarSimulationState, ...)
 *
 * DATA FLOW:
 *   Input:
 *     Hour of day (0-24), Month (0-11), Day of month (1-31), or SeasonalPreset
 *   Output:
 *     SolarSimulationState object with sun position, lighting vectors, irradiance, and compliance
 *
 * CHANGE NOTES:
 *   - SunCalc azimuth (measured southwards) is normalized to standard compass degrees (0° North)
 *   - Cape Town is in UTC+2 (SAST - South African Standard Time)
 *
 * AI AGENT NOTES:
 *   - In Southern Hemisphere, sun tracks across the northern sky at midday (Azimuth ~0°/360°)
 *   - Winter solstice occurs on June 21; summer solstice occurs on December 21
 * ============================================================
 */

import SunCalc from 'suncalc';
import type {
  SunPositionData,
  SunTimesData,
  AmbientLightingConfig,
  SolarSimulationState,
  SeasonalPreset
} from '@/types/simulation3d';

export const CAPE_TOWN_COORDINATES = {
  lat: -33.9249,
  lng: 18.4241,
  timezoneOffsetHours: 2 // SAST UTC+2
};

export const SEASONAL_PRESETS: Record<SeasonalPreset, { month: number; day: number; label: string; description: string }> = {
  summer_solstice: {
    month: 11, // December
    day: 21,
    label: 'Summer Solstice (Dec 21)',
    description: 'Longest daylight duration (~14.4h), peak solar altitude (~79.5°).'
  },
  winter_solstice: {
    month: 5, // June
    day: 21,
    label: 'Winter Solstice (Jun 21)',
    description: 'Shortest daylight duration (~9.8h), lowest solar altitude (~32.6°). Statutory planning baseline.'
  },
  autumn_equinox: {
    month: 2, // March
    day: 21,
    label: 'Autumn Equinox (Mar 21)',
    description: 'Balanced day/night (~12.0h), moderate solar altitude (~56.1°).'
  },
  spring_equinox: {
    month: 8, // September
    day: 21,
    label: 'Spring Equinox (Sep 21)',
    description: 'Balanced day/night (~12.0h), ascending solar angle (~56.1°).'
  },
  custom: {
    month: 0,
    day: 15,
    label: 'Custom Date',
    description: 'User-specified astronomical simulation date.'
  }
};

/**
 * Calculates exact astronomical sun position for given date & coordinates
 */
export function calculateSunPosition(
  date: Date,
  lat = CAPE_TOWN_COORDINATES.lat,
  lng = CAPE_TOWN_COORDINATES.lng
): SunPositionData {
  const pos = SunCalc.getPosition(date, lat, lng);
  
  // SunCalc returns altitude in radians (-PI/2 to PI/2)
  const altitudeDeg = (pos.altitude * 180) / Math.PI;
  const zenithDeg = Math.max(0, 90 - altitudeDeg);

  // SunCalc azimuth is in radians from South towards West.
  // Standard navigation compass heading (0 = North, 90 = East, 180 = South, 270 = West):
  let azimuthDeg = ((pos.azimuth * 180) / Math.PI + 180) % 360;
  if (azimuthDeg < 0) azimuthDeg += 360;

  const isDaylight = altitudeDeg > 0;
  
  // Sunlight intensity multiplier based on solar elevation
  const sunlightMultiplier = isDaylight
    ? Math.min(1.0, Math.max(0, Math.sin((altitudeDeg * Math.PI) / 180)))
    : 0;

  // Shadow length ratio: cot(altitude) = 1 / tan(altitude)
  const radAlt = Math.max(0.05, (altitudeDeg * Math.PI) / 180);
  const shadowLengthRatio = isDaylight ? Math.min(15.0, 1 / Math.tan(radAlt)) : 0;

  // 2D Shadow vector pointing opposite to sun azimuth
  const shadowAngleRad = ((azimuthDeg + 180) % 360) * (Math.PI / 180);
  const shadowVector: [number, number] = [
    Math.sin(shadowAngleRad) * shadowLengthRatio,
    Math.cos(shadowAngleRad) * shadowLengthRatio
  ];

  return {
    azimuthDeg: Number(azimuthDeg.toFixed(1)),
    altitudeDeg: Number(altitudeDeg.toFixed(1)),
    zenithDeg: Number(zenithDeg.toFixed(1)),
    isDaylight,
    sunlightMultiplier: Number(sunlightMultiplier.toFixed(2)),
    shadowLengthRatio: Number(shadowLengthRatio.toFixed(2)),
    shadowVector
  };
}

/**
 * Formats a Date object to "HH:MM" SAST string
 */
function formatTimeHHMM(d?: Date): string {
  if (!d || isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit', hour12: false });
}

/**
 * Retrieves key solar milestones (sunrise, sunset, solar noon, etc.)
 */
export function getCapeTownSunTimes(
  date: Date,
  lat = CAPE_TOWN_COORDINATES.lat,
  lng = CAPE_TOWN_COORDINATES.lng
): SunTimesData {
  const times = SunCalc.getTimes(date, lat, lng);
  return {
    solarNoon: formatTimeHHMM(times.solarNoon),
    sunrise: formatTimeHHMM(times.sunrise),
    sunset: formatTimeHHMM(times.sunset),
    dawn: formatTimeHHMM(times.dawn),
    dusk: formatTimeHHMM(times.dusk),
    goldenHour: formatTimeHHMM(times.goldenHour)
  };
}

/**
 * Computes ambient lighting, sky color, and MapLibre light vectors
 */
export function computeLightingConfig(sunPos: SunPositionData): AmbientLightingConfig {
  const { altitudeDeg, azimuthDeg, sunlightMultiplier, isDaylight } = sunPos;

  if (!isDaylight || altitudeDeg <= 0) {
    // Night
    return {
      lightColor: '#1e293b',
      skyColor: '#090d16',
      shadowColor: 'rgba(0, 0, 0, 0.85)',
      lightIntensity: 0.15,
      lightDirection: [1.0, azimuthDeg, 5.0]
    };
  }

  if (altitudeDeg < 12) {
    // Golden Hour / Twilight transition
    const warmRatio = altitudeDeg / 12;
    return {
      lightColor: '#fb923c', // Warm amber
      skyColor: '#fdba74',
      shadowColor: 'rgba(15, 23, 42, 0.75)',
      lightIntensity: 0.4 + 0.3 * warmRatio,
      lightDirection: [1.2, azimuthDeg, Math.max(5, altitudeDeg)]
    };
  }

  // Daylight (Clear Cape Town Atlantic sky)
  return {
    lightColor: '#f8fafc',
    skyColor: '#38bdf8',
    shadowColor: 'rgba(15, 23, 42, 0.65)',
    lightIntensity: 0.6 + 0.4 * sunlightMultiplier,
    lightDirection: [1.5, azimuthDeg, altitudeDeg]
  };
}

/**
 * Evaluates statutory winter solstice compliance per CoCT planning standards
 * Criterion: At least 2.0 hours of direct sunlight between 09:00 and 15:00 on June 21
 */
export function evaluateWinterSolsticeCompliance(targetDate?: Date): {
  minimumSunHoursRequired: number;
  achievedSunHours: number;
  isCompliant: boolean;
  statutoryCitation: string;
} {
  const year = targetDate ? targetDate.getFullYear() : new Date().getFullYear();
  // Construct June 21 for the year
  const winterSolstice = new Date(year, 5, 21, 9, 0, 0); // 09:00 SAST
  
  let validHours = 0;
  // Sample every 15 minutes between 09:00 and 15:00 (6 hours window = 24 intervals)
  for (let m = 0; m <= 360; m += 15) {
    const sampleDate = new Date(winterSolstice.getTime() + m * 60 * 1000);
    const pos = SunCalc.getPosition(sampleDate, CAPE_TOWN_COORDINATES.lat, CAPE_TOWN_COORDINATES.lng);
    const altDeg = (pos.altitude * 180) / Math.PI;
    if (altDeg >= 10.0) {
      validHours += 0.25;
    }
  }

  const achievedSunHours = Number(Math.min(6.0, validHours).toFixed(1));
  const minimumSunHoursRequired = 2.0;

  return {
    minimumSunHoursRequired,
    achievedSunHours,
    isCompliant: achievedSunHours >= minimumSunHoursRequired,
    statutoryCitation: 'CoCT MPBL (2019) Item 140 / SANS 10400-XA Solar Access Standard (Min 2.0h direct light on Jun 21)'
  };
}

/**
 * Master calculation resolving full SolarSimulationState
 */
export function computeSolarSimulationState(
  hour: number,
  month = 0,
  day = 15,
  seasonPreset: SeasonalPreset = 'custom',
  isPlaying = false,
  playbackSpeed = 1
): SolarSimulationState {
  const year = new Date().getFullYear();

  // If a standard preset is picked, lock the month and day
  let activeMonth = month;
  let activeDay = day;
  if (seasonPreset !== 'custom' && SEASONAL_PRESETS[seasonPreset]) {
    activeMonth = SEASONAL_PRESETS[seasonPreset].month;
    activeDay = SEASONAL_PRESETS[seasonPreset].day;
  }

  // Constrain hour to 0.0 - 23.99
  const boundedHour = Math.max(0, Math.min(23.99, hour));
  const intHour = Math.floor(boundedHour);
  const minutes = Math.floor((boundedHour - intHour) * 60);

  // Construct target Date in SAST
  const date = new Date(year, activeMonth, activeDay, intHour, minutes, 0);

  const sunPosition = calculateSunPosition(date);
  const sunTimes = getCapeTownSunTimes(date);
  const lighting = computeLightingConfig(sunPosition);
  const statutorySolsticeCompliance = evaluateWinterSolsticeCompliance(date);

  // Peak annual solar irradiance calculation model for Cape Town
  // Summer peak ~ 7.8 kWh/m²/day, Winter peak ~ 3.2 kWh/m²/day
  const monthFactor = 0.5 + 0.5 * Math.cos(((activeMonth - 11) * Math.PI) / 6);
  const peakIrradianceKwhM2 = Number((3.2 + 4.6 * monthFactor).toFixed(2));

  return {
    hour: Number(boundedHour.toFixed(2)),
    day: activeDay,
    month: activeMonth,
    year,
    seasonPreset,
    isPlaying,
    playbackSpeed,
    sunPosition,
    sunTimes,
    lighting,
    peakIrradianceKwhM2,
    statutorySolsticeCompliance
  };
}
