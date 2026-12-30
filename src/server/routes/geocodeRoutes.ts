/**
 * ============================================================
 * FILE: src/server/routes/geocodeRoutes.ts
 * PURPOSE:
 *   Server-side address <-> coordinate geocoding proxy for CapeWise.
 *   Routes forward and reverse geocoding exclusively to CapeWise's
 *   self-hosted South African geocoder (Nominatim or Pelias) so zero
 *   user-supplied addresses leave CapeWise infrastructure. Results are
 *   cached server-side with a short TTL.
 *
 * RESPONSIBILITIES:
 *   - Forward geocode: address text -> up to 5 [longitude, latitude] candidates (EPSG:4326).
 *   - Reverse geocode: [longitude, latitude] -> single address candidate.
 *   - Validate every request with Zod schemas; reject Null-Island [0,0] and out-of-range coords.
 *   - Server-side rate limiting (geocodeLimiter, mounted in server.ts).
 *   - Server-side TTL cache keyed by normalized query.
 *   - Route exclusively through selfHostedGeocoder.ts (zero public OSM Nominatim or third-party calls).
 *
 * ARCHITECTURE ROLE:
 *   Backend geocoding boundary mounted in server.ts behind requireAuth().
 *
 * KEY ELEMENTS:
 *   - createGeocodeRouter(deps): factory returning an express Router.
 *   - GeocodeRouteDependencies: getDb + getAdminApp + optional selfHostedGeocoderConfig.
 *   - Forward/Reverse Zod request schemas.
 *   - GeocodeResult output shape { address, lat, lng, source, confidence }.
 *
 * DEPENDENCIES:
 *   - express (Router, Request, Response)
 *   - zod (z) for request validation
 *   - ../services/selfHostedGeocoder.ts (internal South Africa geocoder client)
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated HTTP POST body { q } or { lat, lng }.
 *   Output: { results: GeocodeResult[] } or { result: GeocodeResult }; 400/401/429/502 JSON errors.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Merged in-flight promise deduplication, per-router cache
 *     clearing, sanitized 502 responses, and Sentry upstream error reporting
 *     with the self-hosted South African geocoder routing.
 *   - 2026-12-28: Removed all public nominatim.openstreetmap.org and OpenCage
 *     external calls; routed exclusively to self-hosted South African geocoder.
 *   - 2026-11-06: New file. Replaces client-side geocodingService.ts key exposure.
 *
 * AI AGENT NOTES:
 *   - Never reintroduce nominatim.openstreetmap.org or third-party geocoding fallbacks.
 *   - Never remove requireAuth — geocoding is an authenticated, tenant-scoped operation.
 *   - Null-Island [0,0] and lng[-180,180]/lat[-90,90] are rejected before any upstream call.
 * ============================================================
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import {
  NULL_ISLAND_EPSILON_EXACT,
  isValidLngLat as isValidLngLatGuard,
} from '../../utils/coordinateGuards.ts';
import {
  forwardGeocodeSelfHosted,
  reverseGeocodeSelfHosted,
  type SelfHostedGeocoderConfig,
} from '../services/selfHostedGeocoder.ts';
import {
  captureServerException,
} from '../sentry.ts';

const MAX_RESULTS = 5;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

interface CachedGeocode {
  results: GeocodeResult[];
  expiresAt: number;
}

export interface GeocodeResult {
  address: string;
  lat: number;
  lng: number;
  source: 'self-hosted-geocoder';
  confidence?: number;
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
}

const getErrorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

export interface GeocodeRouteDependencies {
  getDb: () => import('firebase-admin/firestore').Firestore | null;
  getAdminApp: () => import('firebase-admin/app').App | null;
  geocoderConfig?: Partial<SelfHostedGeocoderConfig>;
  now?: () => number;
  captureException?: typeof captureServerException;
}

export function createGeocodeRouter(deps: GeocodeRouteDependencies): Router {
  const router = Router();
  const now = deps.now ?? Date.now;
  const captureException = deps.captureException ?? captureServerException;

  const geocodeCache = new Map<string, CachedGeocode>();
  activeGeocodeCaches.add(geocodeCache);
  const inFlightForward = new Map<string, Promise<ForwardLookupResult>>();
  const inFlightReverse = new Map<string, Promise<GeocodeResult | null>>();

  const reportException = (err: unknown, tags: Record<string, string>): void => {
    try {
      captureException(err, { tags });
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

  // POST /api/geocode/forward — address text -> candidates (self-hosted SA geocoder only)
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
      return res.json({ results: cached, source: 'self-hosted-geocoder', cached: true });
    }

    let lookupPromise = inFlightForward.get(key);
    if (!lookupPromise) {
      const executeForward = async (): Promise<ForwardLookupResult> => {
        try {
          const results = await forwardGeocodeSelfHosted(q, {
            limit: MAX_RESULTS,
            config: deps.geocoderConfig,
          });
          cacheSet(key, results);
          return { results, source: 'self-hosted-geocoder' };
        } catch (err: unknown) {
          console.warn('[GEOCODE_FORWARD] Self-hosted geocoder failed:', getErrorMessage(err));
          reportException(err, { route: '/api/geocode/forward', provider: 'self-hosted-geocoder' });
          throw err;
        }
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
    } catch {
      return res.status(502).json({
        error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Self-hosted geocoding service unavailable' },
      });
    }
  });

  // POST /api/geocode/reverse — [lng, lat] -> address (self-hosted SA geocoder only)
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
        error: { code: 'VALIDATION_ERROR', message: 'Coordinate out of valid range' },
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
        try {
          const result = await reverseGeocodeSelfHosted(lat, lng, {
            config: deps.geocoderConfig,
          });
          if (result) {
            cacheSet(key, [result]);
          }
          return result;
        } catch (err: unknown) {
          console.warn('[GEOCODE_REVERSE] Self-hosted geocoder failed:', getErrorMessage(err));
          reportException(err, { route: '/api/geocode/reverse', provider: 'self-hosted-geocoder' });
          throw err;
        }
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
    } catch {
      return res.status(502).json({
        error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Self-hosted geocoding service unavailable' },
      });
    }
  });

  return router;
}
