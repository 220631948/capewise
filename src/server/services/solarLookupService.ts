/**
 * ============================================================
 * FILE: src/server/services/solarLookupService.ts
 * PURPOSE:
 *   Reusable server-side Google Solar Building Insights lookup service
 *   shared by POST /api/maps/solar and the agent-core env_solar adapter.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 coordinates and reject Null-Island [0, 0].
 *   - Resolve provider API key via resolveSolarProviderKey(process.env).
 *   - Enforce Google Maps Platform 30-day cache expiry (isSolarCacheFresh)
 *     against Firestore _api_cache and delete stale entries.
 *   - Propagate AbortSignal cancellation into upstream Google Solar fetches.
 *   - Never fabricate kW/MWh values; return explicit unavailable verdicts
 *     when unconfigured or when Google Solar returns non-OK/404.
 * ============================================================
 */

import type { Firestore } from 'firebase-admin/firestore';
import {
  resolveSolarProviderKey,
  buildSolarInsightsUrl,
  isSolarCacheFresh,
} from '../../services/solar/solarProviderKey.ts';

const DEFAULT_SOLAR_TIMEOUT_MS = 8_000;

export interface SolarLookupServiceOptions {
  lat: number;
  lng: number;
  db?: Firestore | null;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  now?: () => number;
}

export type SolarLookupServiceResult =
  | {
      status: 'available';
      provider: 'google-solar';
      center: [number, number];
      cached: boolean;
      retrievedAt: string;
      payload: Record<string, unknown>;
      summary: {
        maxArrayPanelsCount?: number;
        maxArrayAreaMeters2?: number;
        maxSunshineHoursPerYear?: number;
        carbonOffsetFactorKgPerMwh?: number;
        wholeRoofAreaMeters2?: number;
        imageryQuality?: string;
      };
    }
  | {
      status: 'unavailable';
      httpStatus: 400 | 503;
      reason: 'invalid-coordinates' | 'null-island' | 'missing-api-key' | 'provider-404' | 'low-quality' | 'network-error';
      provider: 'google-solar';
      center: [number, number];
      message: string;
      tier: 1;
      retrievedAt: string;
    };

function extractSolarSummary(payload: Record<string, unknown>) {
  const sp = (payload?.solarPotential ?? {}) as Record<string, unknown>;
  const wholeRoof = (sp.wholeRoofStats ?? {}) as Record<string, unknown>;
  return {
    ...(typeof sp.maxArrayPanelsCount === 'number' ? { maxArrayPanelsCount: sp.maxArrayPanelsCount } : {}),
    ...(typeof sp.maxArrayAreaMeters2 === 'number' ? { maxArrayAreaMeters2: sp.maxArrayAreaMeters2 } : {}),
    ...(typeof sp.maxSunshineHoursPerYear === 'number' ? { maxSunshineHoursPerYear: sp.maxSunshineHoursPerYear } : {}),
    ...(typeof sp.carbonOffsetFactorKgPerMwh === 'number' ? { carbonOffsetFactorKgPerMwh: sp.carbonOffsetFactorKgPerMwh } : {}),
    ...(typeof wholeRoof.areaMeters2 === 'number' ? { wholeRoofAreaMeters2: wholeRoof.areaMeters2 } : {}),
    ...(typeof payload.imageryQuality === 'string' ? { imageryQuality: payload.imageryQuality } : {}),
  };
}

function buildCombinedSignal(timeoutMs: number, parentSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!parentSignal) return timeoutSignal;
  return AbortSignal.any([parentSignal, timeoutSignal]);
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  return Boolean(
    signal?.aborted ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export async function lookupSolarInsights(
  options: SolarLookupServiceOptions
): Promise<SolarLookupServiceResult> {
  const {
    lat,
    lng,
    db = null,
    env = process.env,
    fetchImpl = globalThis.fetch.bind(globalThis),
    signal,
    timeoutMs = DEFAULT_SOLAR_TIMEOUT_MS,
    now = () => Date.now(),
  } = options;

  const retrievedAt = new Date(now()).toISOString();

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lng < -180 ||
    lng > 180 ||
    lat < -90 ||
    lat > 90
  ) {
    return {
      status: 'unavailable',
      httpStatus: 400,
      reason: 'invalid-coordinates',
      provider: 'google-solar',
      center: [lng, lat],
      message: 'SpatialBoundaryFailure: solar coordinates out of EPSG:4326 range.',
      tier: 1,
      retrievedAt,
    };
  }

  if (Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001) {
    return {
      status: 'unavailable',
      httpStatus: 400,
      reason: 'null-island',
      provider: 'google-solar',
      center: [lng, lat],
      message: 'Invalid coordinates: [0,0] is not a valid Cape Town location for solar lookup.',
      tier: 1,
      retrievedAt,
    };
  }

  const solarKeyResolution = resolveSolarProviderKey(env);
  const apiKey = solarKeyResolution.key;
  if (solarKeyResolution.deprecated) {
    console.warn('[solar] GOOGLE_SOLAR_API_KEY is deprecated; set GOOGLE_MAPS_PLATFORM_KEY instead.');
  }

  if (!apiKey) {
    return {
      status: 'unavailable',
      httpStatus: 503,
      reason: 'missing-api-key',
      provider: 'google-solar',
      center: [lng, lat],
      message: 'Solar provider not configured. No values are shown without provider data.',
      tier: 1,
      retrievedAt,
    };
  }

  const cacheKey = `solar_${lat.toFixed(5)}_${lng.toFixed(5)}`;
  if (db) {
    try {
      const snap = await db.collection('_api_cache').doc(cacheKey).get();
      if (snap.exists) {
        const data = snap.data();
        if (data && isSolarCacheFresh(Number(data.timestamp), now())) {
          const payload = (data.payload ?? {}) as Record<string, unknown>;
          return {
            status: 'available',
            provider: 'google-solar',
            center: [lng, lat],
            cached: true,
            retrievedAt,
            payload,
            summary: extractSolarSummary(payload),
          };
        }
        // Google Maps Platform Service Specific Terms §20.2 requires cached
        // Solar Data to be deleted after 30 consecutive calendar days.
        await snap.ref.delete();
      }
    } catch (e) {
      console.warn('Firestore cache read skipped', e);
    }
  }

  if (signal?.aborted) {
    const abortErr = new Error('Solar lookup aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const url = buildSolarInsightsUrl({ lat, lng, key: apiKey, quality: 'HIGH' });
  let response: Response;
  try {
    response = await fetchImpl(url, {
      signal: buildCombinedSignal(timeoutMs, signal),
    });
  } catch (err: unknown) {
    if (isAbortError(err, signal)) {
      throw err;
    }
    return {
      status: 'unavailable',
      httpStatus: 503,
      reason: 'network-error',
      provider: 'google-solar',
      center: [lng, lat],
      message: err instanceof Error ? err.message : 'Google Solar network request failed.',
      tier: 1,
      retrievedAt,
    };
  }

  if (!response.ok) {
    return {
      status: 'unavailable',
      httpStatus: 503,
      reason: response.status === 404 ? 'provider-404' : 'low-quality',
      provider: 'google-solar',
      center: [lng, lat],
      message: `Google Solar returned HTTP ${response.status}. No values are invented when provider data is unavailable.`,
      tier: 1,
      retrievedAt,
    };
  }

  const payload = (await response.json()) as Record<string, unknown>;

  if (db && payload?.solarPotential) {
    try {
      await db.collection('_api_cache').doc(cacheKey).set({
        payload,
        timestamp: now(),
      });
    } catch (e) {
      console.warn('Firestore cache write skipped', e);
    }
  }

  return {
    status: 'available',
    provider: 'google-solar',
    center: [lng, lat],
    cached: false,
    retrievedAt,
    payload,
    summary: extractSolarSummary(payload),
  };
}
