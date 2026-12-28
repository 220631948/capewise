/**
 * ============================================================
 * FILE: src/server/routes/solarResolver.ts
 * PURPOSE:
 *   Reusable server-side Google Solar API resolver extracted from
 *   POST /api/maps/solar in server.ts. Shared by both the HTTP route
 *   and the agent-core env_solar injected resolver.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] bounds and reject Null-Island [0, 0].
 *   - Resolve Google Solar provider key via resolveSolarProviderKey(process.env).
 *   - Read/write Firestore _api_cache with 30-day TTL deletion (Google Maps Terms §20.2).
 *   - Return structured unavailable status with zero fabricated metrics on missing key or upstream error.
 *
 * ARCHITECTURE ROLE:
 *   Backend resolver consumed by POST /api/maps/solar in server.ts and
 *   src/server/agent/agentServerResolvers.ts.
 *
 * KEY ELEMENTS:
 *   - resolveSolarPotential
 *   - SolarResolverDeps, SolarResolverResult
 *
 * DEPENDENCIES:
 *   - firebase-admin/firestore (Firestore type)
 *   - ../../services/solar/solarProviderKey.ts
 *
 * DATA FLOW:
 *   Input: { center: [lng, lat], radiusMeters?: number }
 *   Output: Structured available/unavailable SolarResolverResult
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from server.ts /api/maps/solar so agent-core env_solar
 *     and HTTP route share identical validation, caching, and zero-fabrication semantics.
 *
 * AI AGENT NOTES:
 *   - Never invent solar panel counts or kWh when provider data is unavailable.
 *   - Always enforce 30-day cache expiry per Google Maps Platform Service Specific Terms §20.2.
 * ============================================================
 */

import type { Firestore } from 'firebase-admin/firestore';
import {
  resolveSolarProviderKey,
  buildSolarInsightsUrl,
  isSolarCacheFresh,
} from '../../services/solar/solarProviderKey.ts';

export interface SolarResolverDeps {
  getDb: () => Firestore | null;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export type SolarResolverResult =
  | {
      status: 'available';
      center: [number, number];
      provider: 'google-solar';
      payload: Record<string, unknown>;
      solarPotential?: Record<string, unknown>;
      cached: boolean;
      retrievedAt: string;
    }
  | {
      status: 'unavailable';
      statusCode: 400 | 503;
      reason: string;
      provider: 'google-solar';
      message: string;
      tier: 1;
      center?: [number, number];
      retrievedAt: string;
    };

export async function resolveSolarPotential(
  input: { center: [number, number]; radiusMeters?: number },
  deps: SolarResolverDeps
): Promise<SolarResolverResult> {
  const [rawLng, rawLat] = input.center;
  const numLng = Number(rawLng);
  const numLat = Number(rawLat);

  if (
    !Number.isFinite(numLat) ||
    !Number.isFinite(numLng) ||
    numLng < -180 ||
    numLng > 180 ||
    numLat < -90 ||
    numLat > 90
  ) {
    return {
      status: 'unavailable',
      statusCode: 400,
      reason: 'spatial-boundary-failure',
      provider: 'google-solar',
      message: 'SpatialBoundaryFailure: solar coordinates out of EPSG:4326 range.',
      tier: 1,
      retrievedAt: new Date().toISOString(),
    };
  }

  if (Math.abs(numLng) < 0.001 && Math.abs(numLat) < 0.001) {
    return {
      status: 'unavailable',
      statusCode: 400,
      reason: 'spatial-threshold-failure',
      provider: 'google-solar',
      message: 'Solar coordinates at [0, 0] are outside valid Cape Town bounds.',
      tier: 1,
      retrievedAt: new Date().toISOString(),
    };
  }

  const solarKeyResolution = resolveSolarProviderKey(process.env);
  const apiKey = solarKeyResolution.key;
  if (solarKeyResolution.deprecated) {
    console.warn('[solar] GOOGLE_SOLAR_API_KEY is deprecated; set GOOGLE_MAPS_PLATFORM_KEY instead.');
  }

  if (!apiKey) {
    return {
      status: 'unavailable',
      statusCode: 503,
      reason: 'missing-api-key',
      provider: 'google-solar',
      message: 'Solar provider not configured. No values are shown without provider data.',
      tier: 1,
      center: [numLng, numLat],
      retrievedAt: new Date().toISOString(),
    };
  }

  const cacheKey = `solar_${numLat.toFixed(5)}_${numLng.toFixed(5)}`;
  try {
    const db = deps.getDb();
    if (db) {
      const snap = await db.collection('_api_cache').doc(cacheKey).get();
      if (snap.exists) {
        const data = snap.data();
        if (data && isSolarCacheFresh(Number(data.timestamp), Date.now())) {
          const payload = (data.payload ?? {}) as Record<string, unknown>;
          return {
            status: 'available',
            center: [numLng, numLat],
            provider: 'google-solar',
            payload,
            solarPotential: (payload.solarPotential ?? undefined) as Record<string, unknown> | undefined,
            cached: true,
            retrievedAt: new Date().toISOString(),
          };
        }
        // Google Maps Platform Service Specific Terms §20.2 requires cached
        // Solar Data to be deleted after 30 consecutive calendar days.
        await snap.ref.delete();
      }
    }
  } catch (e) {
    console.warn('Firestore cache read skipped', e);
  }

  const fetchImpl = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const url = buildSolarInsightsUrl({ lat: numLat, lng: numLng, key: apiKey, quality: 'HIGH' });
  const response = await fetchImpl(url, { signal: deps.signal });

  if (!response.ok) {
    return {
      status: 'unavailable',
      statusCode: 503,
      reason: response.status === 404 ? 'provider-404' : 'low-quality',
      provider: 'google-solar',
      message: `Google Solar returned HTTP ${response.status}. No values are invented when provider data is unavailable.`,
      tier: 1,
      center: [numLng, numLat],
      retrievedAt: new Date().toISOString(),
    };
  }

  const payload = (await response.json()) as Record<string, unknown>;

  try {
    const db = deps.getDb();
    if (db && payload?.solarPotential) {
      await db.collection('_api_cache').doc(cacheKey).set({
        payload,
        timestamp: Date.now(),
      });
    }
  } catch (e) {
    console.warn('Firestore cache write skipped', e);
  }

  return {
    status: 'available',
    center: [numLng, numLat],
    provider: 'google-solar',
    payload,
    solarPotential: (payload.solarPotential ?? undefined) as Record<string, unknown> | undefined,
    cached: false,
    retrievedAt: new Date().toISOString(),
  };
}
