/**
 * ============================================================
 * FILE: src/server/routes/geocodeRoutes.ts
 * PURPOSE:
 *   Server-side address <-> coordinate geocoding proxy for CapeWise.
 *   Keeps geocoder API keys off the client: forward/reverse geocoding
 *   run entirely in Express via the shared provider-agnostic geocoding
 *   adapter (OpenCage and/or configured private/commercial Nominatim).
 *   Results are cached server-side with a short TTL to reduce upstream calls.
 *
 * RESPONSIBILITIES:
 *   - Forward geocode: address text -> up to 5 [longitude, latitude] candidates (EPSG:4326).
 *   - Reverse geocode: [longitude, latitude] -> single address candidate.
 *   - Validate every request with Zod schemas; reject Null-Island [0,0] and out-of-range coords.
 *   - Server-side rate limiting (geocodeLimiter, mounted in server.ts).
 *   - Server-side TTL cache keyed by normalized query.
 *   - Never expose OPENCAGE_API_KEY to the browser; client calls /api/geocode/* only.
 *
 * ARCHITECTURE ROLE:
 *   Backend boundary replacing the client-side geocodingService.ts (which read
 *   VITE_OPENCAGE_API_KEY on the client). Mounted in server.ts behind requireAuth().
 *
 * KEY ELEMENTS:
 *   - createGeocodeRouter(deps): factory returning an express Router.
 *   - GeocodeRouteDependencies: getDb + getAdminApp injected from startServer scope.
 *   - Forward/Reverse Zod request schemas.
 *   - GeocodeResult output shape { address, lat, lng, source, confidence }.
 *
 * DEPENDENCIES:
 *   - express (Router, Request, Response)
 *   - zod (z) for request validation
 *   - native fetch with AbortController timeout for upstream providers
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated HTTP POST body { q } or { lat, lng }.
 *   Output: { results: GeocodeResult[] } or { result: GeocodeResult }; 400/401/429/502 JSON errors.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Migrated upstream provider dispatch to shared
 *     src/server/services/geocodingAdapter.ts (backed by
 *     src/services/geocoding/nominatimGateway.ts for Nominatim 1 req/s
 *     serialization, HTTP 429 Retry-After backoff, compliant headers, shared
 *     caching, and Firestore persistent cache); return HTTP 503 when
 *     geocoding providers are unconfigured or prohibited in production.
 *   - 2026-12-29: Fixed Nominatim single-object reverse normalization, unified
 *     OpenCage/Nominatim confidence to [0, 1], persisted reverse cache writes,
 *     made Nominatim User-Agent contact configurable via environment, and
 *     replaced explicit `any` annotations with `unknown` + typed response narrowing.
 *   - 2026-11-06: New file. Replaces client-side geocodingService.ts key exposure.
 *   - OpenCage skipped entirely when the server key is missing/placeholder; Nominatim fallback always available.
 *   - Nominatim requires a compliant User-Agent header per OSM usage policy.
 *   - Coordinates returned as EPSG:4326 [lng, lat]; clients must not reorder.
 *   - 2026-12-28: Added local in-flight promise deduplication, OpenCage failure
 *     cooldown failover to Nominatim, reverse lookup cacheSet writes, sanitized
 *     502 error responses, and Sentry upstream error reporting.
 *
 * AI AGENT NOTES:
 *   - Keep OPENCAGE_API_KEY reads inside this module only (server process env).
 *   - Never add requireAuth removal — geocoding is an authenticated, tenant-scoped operation.
 *   - Cache TTL is short (10 minutes); upstream results may change.
 *   - Null-Island [0,0] and lng[-180,180]/lat[-90,90] are rejected before any upstream call.
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import {
  NULL_ISLAND_EPSILON_EXACT,
  isValidLngLat as isValidLngLatGuard,
} from '../../utils/coordinateGuards';
import {
  GeocoderConfigurationError,
  forwardGeocode,
  reverseGeocode,
  type GeocodeResult,
} from '../services/geocodingAdapter';
import {
  clearNominatimGatewayCacheForTesting,
  createFirestoreNominatimCache,
  getNominatimUserAgent,
  type FirestoreLike,
} from '../../services/geocoding/nominatimGateway';
import {
  captureServerException,
  captureServerMessage,
} from '../sentry';

export { getNominatimUserAgent };
export type { GeocodeResult };

const MAX_RESULTS = 5;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const UPSTREAM_TIMEOUT_MS = 8000;
const DEFAULT_OPENCAGE_COOLDOWN_MS = 60 * 1000; // 60 seconds

interface CachedGeocode {
  results: GeocodeResult[];
  expiresAt: number;
}

interface ForwardLookupResult {
  results: GeocodeResult[];
  source: GeocodeResult['source'];
}

const cacheKey = (kind: 'forward' | 'reverse', payload: string): string => `${kind}:${payload}`;

const activeGeocodeCaches = new Set<Map<string, CachedGeocode>>();

/** Test helper: clears all active in-memory geocode TTL caches. */
export function clearGeocodeCacheForTesting(): void {
  for (const cache of activeGeocodeCaches) {
    cache.clear();
  }
  clearNominatimGatewayCacheForTesting();
}

const getErrorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

const toPublicGeocodeResult = (record: GeocodeResult): GeocodeResult => ({
  address: record.address,
  lat: record.lat,
  lng: record.lng,
  source: record.source,
  ...(record.confidence !== undefined ? { confidence: record.confidence } : {}),
});

export interface GeocodeRouteDependencies {
  getDb: () => import('firebase-admin/firestore').Firestore | null;
  getAdminApp: () => import('firebase-admin/app').App | null;
  openCageCooldownMs?: number;
  now?: () => number;
  captureException?: typeof captureServerException;
  captureMessage?: typeof captureServerMessage;
}

export function createGeocodeRouter(deps: GeocodeRouteDependencies): Router {
  const router = Router();
  const now = deps.now ?? Date.now;
  const openCageCooldownMs = deps.openCageCooldownMs ?? DEFAULT_OPENCAGE_COOLDOWN_MS;
  const captureException = deps.captureException ?? captureServerException;
  const captureMessage = deps.captureMessage ?? captureServerMessage;

  const geocodeCache = new Map<string, CachedGeocode>();
  activeGeocodeCaches.add(geocodeCache);
  const inFlightForward = new Map<string, Promise<ForwardLookupResult>>();
  const inFlightReverse = new Map<string, Promise<GeocodeResult | null>>();
  const nominatimPersistentCache = createFirestoreNominatimCache(
    () => deps.getDb() as unknown as FirestoreLike | null,
  );
  let openCageCooldownUntil = 0;

  const isOpenCageInCooldown = (): boolean => now() < openCageCooldownUntil;

  const reportException = (err: unknown, tags: Record<string, string>): void => {
    try {
      captureException(err, { tags });
    } catch {
      // Telemetry must never break the geocoding response path.
    }
  };

  const reportMessage = (message: string, tags: Record<string, string>): void => {
    try {
      captureMessage(message, { level: 'warning', tags });
    } catch {
      // Telemetry must never break the geocoding response path.
    }
  };

  const cacheGet = (key: string): GeocodeResult[] | null => {
    const entry = geocodeCache.get(key);
    if (!entry || now() >= entry.expiresAt) {
      if (entry) geocodeCache.delete(key);
      return null;
    }
    return entry.results;
  };

  const cacheSet = (key: string, results: GeocodeResult[]): void => {
    geocodeCache.set(key, { results, expiresAt: now() + CACHE_TTL_MS });
    if (geocodeCache.size > 200) {
      const first = geocodeCache.keys().next().value;
      if (first !== undefined) geocodeCache.delete(first);
    }
  };

  const forwardSchema = z.object({
    q: z.string().min(1, 'Query is required').max(200, 'Query too long'),
  });

  const reverseSchema = z.object({
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
  });

  // POST /api/geocode/forward — address text -> candidates
  router.post('/api/geocode/forward', async (req: Request, res: Response) => {
    const parse = forwardSchema.safeParse(req.body ?? {});
    if (!parse.success) {
      return res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid forward geocode request', details: parse.error.issues },
      });
    }

    const { q } = parse.data;
    const key = cacheKey('forward', q.toLowerCase().trim());
    const cached = cacheGet(key);
    if (cached) {
      return res.json({ results: cached, cached: true });
    }

    let lookupPromise = inFlightForward.get(key);
    if (!lookupPromise) {
      const executeForward = async (): Promise<ForwardLookupResult> => {
        const response = await forwardGeocode({
          query: q,
          limit: MAX_RESULTS,
          timeoutMs: UPSTREAM_TIMEOUT_MS,
          persistentCache: nominatimPersistentCache,
          isOpenCageInCooldown,
          onOpenCageFailure: (err) => {
            openCageCooldownUntil = now() + openCageCooldownMs;
            console.warn('[GEOCODE_FORWARD] OpenCage failed; cooldown activated:', getErrorMessage(err));
            reportMessage('OpenCage forward geocode failed; cooldown activated', {
              route: '/api/geocode/forward',
              provider: 'opencage',
            });
          },
          onProviderError: (provider, err) => {
            console.warn(`[GEOCODE_FORWARD] ${provider} failed:`, getErrorMessage(err));
            reportException(err, { route: '/api/geocode/forward', provider });
          },
        });

        const taggedResults = response.results.map(toPublicGeocodeResult);
        cacheSet(key, taggedResults);
        return { results: taggedResults, source: response.source };
      };

      const createdPromise = executeForward().finally(() => {
        if (inFlightForward.get(key) === createdPromise) {
          inFlightForward.delete(key);
        }
      });
      inFlightForward.set(key, createdPromise);
      lookupPromise = createdPromise;
    }

    try {
      const { results, source } = await lookupPromise;
      return res.json({ results, source, cached: false });
    } catch (err: unknown) {
      if (err instanceof GeocoderConfigurationError) {
        const safeCode = err.code.replace(/[\r\n]/g, ' ');
        const safeMessage = err.message.replace(/[\r\n]/g, ' ');
        console.error('[GEOCODE_FORWARD] Geocoder configuration error (%s): %s', safeCode, safeMessage);
        reportMessage(`Geocoder configuration error (${safeCode}): ${safeMessage}`, {
          route: '/api/geocode/forward',
          code: err.code,
        });
        return res.status(503).json({
          error: { code: err.code, message: err.message },
        });
      }
      return res.status(502).json({
        error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Geocoding providers unavailable' },
      });
    }
  });

  // POST /api/geocode/reverse — [lng, lat] -> address
  router.post('/api/geocode/reverse', async (req: Request, res: Response) => {
    const parse = reverseSchema.safeParse(req.body ?? {});
    if (!parse.success) {
      return res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid reverse geocode request', details: parse.error.issues },
      });
    }

    const { lat, lng } = parse.data;
    if (!isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
      return res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Null Island [0,0] or out-of-range coordinate rejected' },
      });
    }

    const key = cacheKey('reverse', `${lng.toFixed(6)},${lat.toFixed(6)}`);
    const cached = cacheGet(key);
    if (cached) {
      return res.json({ result: cached[0] ?? null, cached: true });
    }

    let lookupPromise = inFlightReverse.get(key);
    if (!lookupPromise) {
      const executeReverse = async (): Promise<GeocodeResult | null> => {
        const response = await reverseGeocode({
          lat,
          lng,
          timeoutMs: UPSTREAM_TIMEOUT_MS,
          persistentCache: nominatimPersistentCache,
          isOpenCageInCooldown,
          onOpenCageFailure: (err) => {
            openCageCooldownUntil = now() + openCageCooldownMs;
            console.warn('[GEOCODE_REVERSE] OpenCage failed; cooldown activated:', getErrorMessage(err));
            reportMessage('OpenCage reverse geocode failed; cooldown activated', {
              route: '/api/geocode/reverse',
              provider: 'opencage',
            });
          },
          onProviderError: (provider, err) => {
            console.warn(`[GEOCODE_REVERSE] ${provider} failed:`, getErrorMessage(err));
            reportException(err, { route: '/api/geocode/reverse', provider });
          },
        });

        const result = response.results[0] ? toPublicGeocodeResult(response.results[0]) : null;
        if (result) {
          cacheSet(key, [result]);
        }
        return result;
      };

      const createdPromise = executeReverse().finally(() => {
        if (inFlightReverse.get(key) === createdPromise) {
          inFlightReverse.delete(key);
        }
      });
      inFlightReverse.set(key, createdPromise);
      lookupPromise = createdPromise;
    }

    try {
      const result = await lookupPromise;
      return res.json({ result, cached: false });
    } catch (err: unknown) {
      if (err instanceof GeocoderConfigurationError) {
        const safeCode = err.code.replace(/[\r\n]/g, ' ');
        const safeMessage = err.message.replace(/[\r\n]/g, ' ');
        console.error('[GEOCODE_REVERSE] Geocoder configuration error (%s): %s', safeCode, safeMessage);
        reportMessage(`Geocoder configuration error (${safeCode}): ${safeMessage}`, {
          route: '/api/geocode/reverse',
          code: err.code,
        });
        return res.status(503).json({
          error: { code: err.code, message: err.message },
        });
      }
      return res.status(502).json({
        error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Geocoding providers unavailable' },
      });
    }
  });

  return router;
}
