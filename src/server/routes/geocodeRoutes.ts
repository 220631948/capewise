/**
 * ============================================================
 * FILE: src/server/routes/geocodeRoutes.ts
 * PURPOSE:
 *   Server-side address <-> coordinate geocoding proxy for CapeWise.
 *   Keeps geocoder API keys off the client: forward/reverse geocoding
 *   run entirely in Express, with OpenCage as primary provider and
 *   OpenStreetMap Nominatim as automatic fallback. Results are cached
 *   server-side with a short TTL to reduce upstream calls.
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
import { getOpenCageKey, isOpenCageKeyValid } from '../services/openCageConfig';
import {
  captureServerException,
  captureServerMessage,
} from '../sentry';

const MAX_RESULTS = 5;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const UPSTREAM_TIMEOUT_MS = 8000;
const DEFAULT_OPENCAGE_COOLDOWN_MS = 60 * 1000; // 60 seconds

export const WESTERN_CAPE_BOUNDS = {
  minLng: 16.0,
  maxLng: 19.5,
  minLat: -35.0,
  maxLat: -33.0,
} as const;

export function isWithinWesternCapeBounds(lng: number, lat: number): boolean {
  return (
    lng >= WESTERN_CAPE_BOUNDS.minLng &&
    lng <= WESTERN_CAPE_BOUNDS.maxLng &&
    lat >= WESTERN_CAPE_BOUNDS.minLat &&
    lat <= WESTERN_CAPE_BOUNDS.maxLat
  );
}

interface CachedGeocode {
  results: GeocodeResult[];
  expiresAt: number;
}

export interface GeocodeResult {
  address: string;
  lat: number;
  lng: number;
  source: 'opencage' | 'nominatim';
  confidence?: number;
}

interface ForwardLookupResult {
  results: GeocodeResult[];
  source: GeocodeResult['source'];
}

const cacheKey = (kind: 'forward' | 'reverse' | 'public-forward', payload: string): string => `${kind}:${payload}`;

const activeGeocodeCaches = new Set<Map<string, CachedGeocode>>();

/** Test helper: clears all active in-memory geocode TTL caches. */
export function clearGeocodeCacheForTesting(): void {
  for (const cache of activeGeocodeCaches) {
    cache.clear();
  }
}

const DEFAULT_NOMINATIM_CONTACT = 'https://capewise-fd-dev.web.app';

/**
 * Builds a compliant OSM Nominatim User-Agent header using configurable
 * server environment variables instead of a placeholder contact address.
 */
export function getNominatimUserAgent(): string {
  const customUserAgent = process.env.NOMINATIM_USER_AGENT?.trim();
  if (customUserAgent) {
    return customUserAgent;
  }
  const contact =
    process.env.NOMINATIM_CONTACT_EMAIL?.trim() ||
    process.env.NOMINATIM_CONTACT?.trim() ||
    DEFAULT_NOMINATIM_CONTACT;
  return `CapeWise/1.0 (${contact})`;
}

const clampConfidence = (value: unknown): number | undefined => {
  if (value == null || value === '') return undefined;
  const num = Number(value);
  if (!Number.isFinite(num)) return undefined;
  return Math.min(1, Math.max(0, num));
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const getErrorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

interface OpenCageResultItem {
  geometry?: { lat?: number; lng?: number };
  formatted?: string;
  address?: string;
  confidence?: unknown;
}

interface NominatimResultItem {
  lat?: unknown;
  lon?: unknown;
  display_name?: string;
  address?: { formatted?: string };
  importance?: unknown;
}

const upstreamFetchJson = async (url: string, headers: Record<string, string>): Promise<unknown> => {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Upstream status ${response.status}`);
  }
  return JSON.parse(text) as unknown;
};

const normalizeOpenCage = (data: unknown): GeocodeResult[] => {
  const results: GeocodeResult[] = [];
  const components = isRecord(data) && Array.isArray(data.results) ? data.results : [];
  for (const item of components.slice(0, MAX_RESULTS)) {
    const r = (isRecord(item) ? item : {}) as OpenCageResultItem;
    const lat = r.geometry?.lat;
    const lng = r.geometry?.lng;
    if (typeof lat !== 'number' || typeof lng !== 'number') continue;
    if (!isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) continue;
    results.push({
      address: r.formatted || r.address || '',
      lat,
      lng,
      source: 'opencage',
      confidence: r.confidence != null ? clampConfidence(Number(r.confidence) / 10) : undefined,
    });
  }
  return results;
};

const normalizeNominatim = (
  data: unknown,
  options?: { westernCapeOnly?: boolean },
): GeocodeResult[] => {
  const results: GeocodeResult[] = [];
  const items: unknown[] = Array.isArray(data)
    ? data
    : isRecord(data) && Array.isArray(data.results)
      ? data.results
      : isRecord(data) && !('error' in data) && (data.lat != null || data.lon != null)
        ? [data]
        : [];
  for (const item of items) {
    if (results.length >= MAX_RESULTS) break;
    const r = (isRecord(item) ? item : {}) as NominatimResultItem;
    const lat = Number(r.lat);
    const lng = Number(r.lon);
    if (!isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) continue;
    if (options?.westernCapeOnly && !isWithinWesternCapeBounds(lng, lat)) continue;
    results.push({
      address: r.display_name || r.address?.formatted || '',
      lat,
      lng,
      source: 'nominatim',
      confidence: clampConfidence(r.importance),
    });
  }
  return results;
};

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
        let results: GeocodeResult[] = [];
        let source: GeocodeResult['source'] = 'nominatim';

        // Primary: OpenCage (server-side key only, skipped during cooldown)
        if (isOpenCageKeyValid() && !isOpenCageInCooldown()) {
          try {
            const apiKey = getOpenCageKey()!; // non-null: isOpenCageKeyValid() is true
            const url = new URL('https://api.opencagedata.com/geocode/v1/json');
            url.searchParams.set('q', q);
            url.searchParams.set('key', apiKey);
            url.searchParams.set('limit', String(MAX_RESULTS));
            const data = await upstreamFetchJson(url.toString(), {
              'Accept': 'application/json',
              'User-Agent': 'CapeWise/1.0 (https://capewise-fd-dev.web.app)',
            });
            results = normalizeOpenCage(data);
            if (results.length > 0) source = 'opencage';
          } catch (err: unknown) {
            openCageCooldownUntil = now() + openCageCooldownMs;
            console.warn('[GEOCODE_FORWARD] OpenCage failed, falling back to Nominatim:', getErrorMessage(err));
            reportException(err, { route: '/api/geocode/forward', provider: 'opencage' });
            reportMessage('OpenCage forward geocode failed; cooldown activated', {
              route: '/api/geocode/forward',
              provider: 'opencage',
            });
          }
        }

        // Fallback: OpenStreetMap Nominatim
        if (results.length === 0) {
          try {
            const url = new URL('https://nominatim.openstreetmap.org/search');
            url.searchParams.set('q', q);
            url.searchParams.set('format', 'json');
            url.searchParams.set('limit', String(MAX_RESULTS));
            url.searchParams.set('accept-language', 'en');
            const data = await upstreamFetchJson(url.toString(), {
              'Accept': 'application/json',
              'User-Agent': getNominatimUserAgent(),
            });
            results = normalizeNominatim(data);
            source = 'nominatim';
          } catch (err: unknown) {
            console.warn('[GEOCODE_FORWARD] Nominatim failed:', getErrorMessage(err));
            reportException(err, { route: '/api/geocode/forward', provider: 'nominatim' });
            throw err;
          }
        }

        const taggedResults = results.map((r) => ({ ...r, source }));
        cacheSet(key, taggedResults);
        return { results: taggedResults, source };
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
        let result: GeocodeResult | null = null;

        // Primary: OpenCage reverse (skipped during cooldown)
        if (isOpenCageKeyValid() && !isOpenCageInCooldown()) {
          try {
            const apiKey = getOpenCageKey()!;
            const url = new URL('https://api.opencagedata.com/geocode/v1/json');
            url.searchParams.set('q', `${lat},${lng}`);
            url.searchParams.set('key', apiKey);
            url.searchParams.set('limit', '1');
            const data = await upstreamFetchJson(url.toString(), {
              'Accept': 'application/json',
              'User-Agent': 'CapeWise/1.0 (https://capewise-fd-dev.web.app)',
            });
            const results = normalizeOpenCage(data);
            if (results.length > 0) {
              result = { ...results[0], source: 'opencage' };
            }
          } catch (err: unknown) {
            openCageCooldownUntil = now() + openCageCooldownMs;
            console.warn('[GEOCODE_REVERSE] OpenCage failed, falling back to Nominatim:', getErrorMessage(err));
            reportException(err, { route: '/api/geocode/reverse', provider: 'opencage' });
            reportMessage('OpenCage reverse geocode failed; cooldown activated', {
              route: '/api/geocode/reverse',
              provider: 'opencage',
            });
          }
        }

        // Fallback: Nominatim reverse
        if (!result) {
          try {
            const url = new URL('https://nominatim.openstreetmap.org/reverse');
            url.searchParams.set('lat', String(lat));
            url.searchParams.set('lon', String(lng));
            url.searchParams.set('format', 'json');
            url.searchParams.set('accept-language', 'en');
            const data = await upstreamFetchJson(url.toString(), {
              'Accept': 'application/json',
              'User-Agent': getNominatimUserAgent(),
            });
            const results = normalizeNominatim(data);
            if (results.length > 0) {
              result = { ...results[0], source: 'nominatim' };
            }
          } catch (err: unknown) {
            console.warn('[GEOCODE_REVERSE] Nominatim failed:', getErrorMessage(err));
            reportException(err, { route: '/api/geocode/reverse', provider: 'nominatim' });
            throw err;
          }
        }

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
    } catch {
      return res.status(502).json({
        error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Geocoding providers unavailable' },
      });
    }
  });

  return router;
}

/**
 * Public guest forward-geocoding router backed strictly by OpenStreetMap
 * Nominatim (never invokes paid OpenCage), bounded to the Western Cape,
 * with server-side TTL caching. Mounted in server.ts behind publicGeocodeLimiter.
 */
export function createPublicGeocodeRouter(): Router {
  const router = Router();
  const publicGeocodeCache = new Map<string, CachedGeocode>();
  activeGeocodeCaches.add(publicGeocodeCache);
  const inFlightPublicForward = new Map<string, Promise<GeocodeResult[]>>();

  const cacheGet = (key: string): GeocodeResult[] | null => {
    const entry = publicGeocodeCache.get(key);
    if (!entry || Date.now() >= entry.expiresAt) {
      if (entry) publicGeocodeCache.delete(key);
      return null;
    }
    return entry.results;
  };

  const cacheSet = (key: string, results: GeocodeResult[]): void => {
    publicGeocodeCache.set(key, { results, expiresAt: Date.now() + CACHE_TTL_MS });
    if (publicGeocodeCache.size > 200) {
      const first = publicGeocodeCache.keys().next().value;
      if (first !== undefined) publicGeocodeCache.delete(first);
    }
  };

  const forwardSchema = z.object({
    q: z.string().trim().min(2, 'Query is required').max(200, 'Query too long'),
  });

  // POST /api/geocode/public/forward — guest address text -> Western Cape Nominatim candidates
  router.post('/api/geocode/public/forward', async (req: Request, res: Response) => {
    const parse = forwardSchema.safeParse(req.body ?? {});
    if (!parse.success) {
      return res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid forward geocode request', details: parse.error.issues },
      });
    }

    const { q } = parse.data;
    const key = cacheKey('public-forward', q.toLowerCase());
    const cached = cacheGet(key);
    if (cached) {
      return res.json({ results: cached, source: 'nominatim', cached: true });
    }

    let lookupPromise = inFlightPublicForward.get(key);
    if (!lookupPromise) {
      const executePublicForward = async (): Promise<GeocodeResult[]> => {
        const url = new URL('https://nominatim.openstreetmap.org/search');
        url.searchParams.set('q', q);
        url.searchParams.set('format', 'json');
        url.searchParams.set('limit', String(MAX_RESULTS));
        url.searchParams.set('accept-language', 'en');
        url.searchParams.set('countrycodes', 'za');
        // Nominatim viewbox order: left(minLng), top(maxLat), right(maxLng), bottom(minLat)
        url.searchParams.set(
          'viewbox',
          `${WESTERN_CAPE_BOUNDS.minLng},${WESTERN_CAPE_BOUNDS.maxLat},${WESTERN_CAPE_BOUNDS.maxLng},${WESTERN_CAPE_BOUNDS.minLat}`,
        );
        url.searchParams.set('bounded', '1');

        const data = await upstreamFetchJson(url.toString(), {
          'Accept': 'application/json',
          'User-Agent': getNominatimUserAgent(),
        });
        const results = normalizeNominatim(data, { westernCapeOnly: true });
        cacheSet(key, results);
        return results;
      };

      const createdPromise = executePublicForward().finally(() => {
        if (inFlightPublicForward.get(key) === createdPromise) {
          inFlightPublicForward.delete(key);
        }
      });
      inFlightPublicForward.set(key, createdPromise);
      lookupPromise = createdPromise;
    }

    try {
      const results = await lookupPromise;
      return res.json({ results, source: 'nominatim', cached: false });
    } catch (err: unknown) {
      console.warn('[GEOCODE_PUBLIC_FORWARD] Nominatim failed:', getErrorMessage(err));
      try {
        captureServerException(err, {
          tags: { route: '/api/geocode/public/forward', provider: 'nominatim' },
        });
      } catch {
        // Telemetry must never break the geocoding response path.
      }
      return res.status(502).json({
        error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Public geocoding provider unavailable' },
      });
    }
  });

  return router;
}
