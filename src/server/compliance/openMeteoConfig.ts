/**
 * ============================================================
 * FILE: src/server/compliance/openMeteoConfig.ts
 * PURPOSE:
 *   Central commercial routing resolver for Open-Meteo Weather (DATA-031)
 *   and Open-Meteo Air Quality (DATA-032). Routes commercial requests
 *   exclusively to customer-api.open-meteo.com and
 *   customer-air-quality-api.open-meteo.com with OPEN_METEO_API_KEY, and
 *   fails closed in commercial mode when no API key is configured.
 *
 * RESPONSIBILITIES:
 *   - Read OPEN_METEO_API_KEY and OPEN_METEO_ALLOW_NONCOMMERCIAL (default false)
 *   - Build authenticated commercial forecast and air-quality URLs
 *   - Provide registry-accurate attribution and licence labels (no false CC BY 4.0)
 *   - Provide allowed Open-Meteo proxy host list for /api/proxy
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript compliance helper (zero Node-only built-in imports) so it
 *   can be consumed safely by server routes and shared provider modules.
 *
 * DEPENDENCIES: none (pure TypeScript + standard URL/URLSearchParams)
 * ============================================================
 */

export const OPEN_METEO_COMMERCIAL_WEATHER_HOST = 'customer-api.open-meteo.com';
export const OPEN_METEO_COMMERCIAL_AIR_QUALITY_HOST = 'customer-air-quality-api.open-meteo.com';
export const OPEN_METEO_NONCOMMERCIAL_WEATHER_HOST = 'api.open-meteo.com';
export const OPEN_METEO_NONCOMMERCIAL_AIR_QUALITY_HOST = 'air-quality-api.open-meteo.com';

export const OPEN_METEO_COMMERCIAL_WEATHER_ATTRIBUTION =
  'Weather data by Open-Meteo.com (Commercial API)';
export const OPEN_METEO_COMMERCIAL_AIR_QUALITY_ATTRIBUTION =
  'Open-Meteo Commercial API air-quality (modelled, CAMS). Not a CoCT station reading.';
export const OPEN_METEO_COMMERCIAL_LICENCE_LABEL =
  'Open-Meteo Commercial License (customer API key required)';

export type OpenMeteoResolution =
  | {
      allowed: true;
      mode: 'commercial';
      apiKey: string;
      weatherHost: typeof OPEN_METEO_COMMERCIAL_WEATHER_HOST;
      airQualityHost: typeof OPEN_METEO_COMMERCIAL_AIR_QUALITY_HOST;
      weatherAttribution: string;
      airQualityAttribution: string;
      licenceLabel: string;
    }
  | {
      allowed: true;
      mode: 'non-commercial';
      apiKey: null;
      weatherHost: typeof OPEN_METEO_NONCOMMERCIAL_WEATHER_HOST;
      airQualityHost: typeof OPEN_METEO_NONCOMMERCIAL_AIR_QUALITY_HOST;
      weatherAttribution: string;
      airQualityAttribution: string;
      licenceLabel: string;
    }
  | {
      allowed: false;
      mode: 'blocked';
      apiKey: null;
      reason: 'missing-open-meteo-api-key';
      code: 'OPEN_METEO_COMMERCIAL_KEY_REQUIRED';
      message: string;
    };

export type OpenMeteoEnv = Record<string, string | undefined>;

function readDefaultEnv(): OpenMeteoEnv {
  if (typeof process !== 'undefined' && process && process.env) {
    return process.env;
  }
  return {};
}

/**
 * Resolves the active Open-Meteo routing policy from environment variables.
 * - If OPEN_METEO_API_KEY is non-empty, routes to commercial customer-* hosts.
 * - Otherwise, only allows keyless non-commercial hosts if
 *   OPEN_METEO_ALLOW_NONCOMMERCIAL is explicitly set to "true".
 * - In all other cases (default), fails closed so zero keyless requests reach
 *   non-commercial Open-Meteo endpoints in commercial/production mode.
 */
export function resolveOpenMeteoConfig(env: OpenMeteoEnv = readDefaultEnv()): OpenMeteoResolution {
  const rawKey = typeof env.OPEN_METEO_API_KEY === 'string' ? env.OPEN_METEO_API_KEY.trim() : '';
  if (rawKey.length > 0) {
    return {
      allowed: true,
      mode: 'commercial',
      apiKey: rawKey,
      weatherHost: OPEN_METEO_COMMERCIAL_WEATHER_HOST,
      airQualityHost: OPEN_METEO_COMMERCIAL_AIR_QUALITY_HOST,
      weatherAttribution: OPEN_METEO_COMMERCIAL_WEATHER_ATTRIBUTION,
      airQualityAttribution: OPEN_METEO_COMMERCIAL_AIR_QUALITY_ATTRIBUTION,
      licenceLabel: OPEN_METEO_COMMERCIAL_LICENCE_LABEL,
    };
  }

  const allowNonCommercial =
    typeof env.OPEN_METEO_ALLOW_NONCOMMERCIAL === 'string' &&
    env.OPEN_METEO_ALLOW_NONCOMMERCIAL.trim().toLowerCase() === 'true';

  if (allowNonCommercial) {
    return {
      allowed: true,
      mode: 'non-commercial',
      apiKey: null,
      weatherHost: OPEN_METEO_NONCOMMERCIAL_WEATHER_HOST,
      airQualityHost: OPEN_METEO_NONCOMMERCIAL_AIR_QUALITY_HOST,
      weatherAttribution: 'Weather data by Open-Meteo.com (non-commercial evaluation only)',
      airQualityAttribution:
        'Open-Meteo air-quality (modelled, CAMS, non-commercial evaluation only). Not a CoCT station reading.',
      licenceLabel: 'Open-Meteo Non-Commercial Terms (evaluation only)',
    };
  }

  return {
    allowed: false,
    mode: 'blocked',
    apiKey: null,
    reason: 'missing-open-meteo-api-key',
    code: 'OPEN_METEO_COMMERCIAL_KEY_REQUIRED',
    message:
      'Open-Meteo commercial API key (OPEN_METEO_API_KEY) is not configured. Keyless non-commercial Open-Meteo hosts are disabled in commercial mode.',
  };
}

export interface OpenMeteoUrlResult {
  ok: true;
  url: string;
  mode: 'commercial' | 'non-commercial';
  attribution: string;
  licenceLabel: string;
}

export interface OpenMeteoUrlBlockedResult {
  ok: false;
  reason: 'missing-open-meteo-api-key';
  code: 'OPEN_METEO_COMMERCIAL_KEY_REQUIRED';
  message: string;
}

/**
 * Builds an Open-Meteo weather forecast URL using commercial customer hosts
 * and apikey when configured, or returns a blocked result in commercial mode.
 */
export function buildOpenMeteoWeatherUrl(
  params: {
    lat: number;
    lon: number;
    current: string;
    timezone?: string;
  },
  env: OpenMeteoEnv = readDefaultEnv(),
): OpenMeteoUrlResult | OpenMeteoUrlBlockedResult {
  const config = resolveOpenMeteoConfig(env);
  if ('reason' in config) {
    return {
      ok: false,
      reason: config.reason,
      code: config.code,
      message: config.message,
    };
  }

  const search = new URLSearchParams({
    latitude: params.lat.toFixed(4),
    longitude: params.lon.toFixed(4),
    current: params.current,
  });
  if (params.timezone) {
    search.set('timezone', params.timezone);
  }
  if (config.apiKey) {
    search.set('apikey', config.apiKey);
  }

  return {
    ok: true,
    url: `https://${config.weatherHost}/v1/forecast?${search.toString()}`,
    mode: config.mode,
    attribution: config.weatherAttribution,
    licenceLabel: config.licenceLabel,
  };
}

/**
 * Builds an Open-Meteo air-quality URL using commercial customer hosts
 * and apikey when configured, or returns a blocked result in commercial mode.
 */
export function buildOpenMeteoAirQualityUrl(
  params: {
    lat: number;
    lon: number;
    current: string;
    timezone?: string;
  },
  env: OpenMeteoEnv = readDefaultEnv(),
): OpenMeteoUrlResult | OpenMeteoUrlBlockedResult {
  const config = resolveOpenMeteoConfig(env);
  if ('reason' in config) {
    return {
      ok: false,
      reason: config.reason,
      code: config.code,
      message: config.message,
    };
  }

  const search = new URLSearchParams({
    latitude: params.lat.toFixed(4),
    longitude: params.lon.toFixed(4),
    current: params.current,
  });
  if (params.timezone) {
    search.set('timezone', params.timezone);
  }
  if (config.apiKey) {
    search.set('apikey', config.apiKey);
  }

  return {
    ok: true,
    url: `https://${config.airQualityHost}/v1/air-quality?${search.toString()}`,
    mode: config.mode,
    attribution: config.airQualityAttribution,
    licenceLabel: config.licenceLabel,
  };
}

/**
 * Returns the Open-Meteo hosts permitted on /api/proxy for the active mode.
 * Returns an empty array when unconfigured in commercial mode so keyless
 * non-commercial hosts are never allowlisted.
 */
export function getAllowedOpenMeteoProxyHosts(env: OpenMeteoEnv = readDefaultEnv()): string[] {
  const config = resolveOpenMeteoConfig(env);
  if (!config.allowed) {
    return [];
  }
  return [config.weatherHost, config.airQualityHost];
}
