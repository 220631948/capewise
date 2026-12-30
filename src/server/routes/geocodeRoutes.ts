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
 *   - ../http/upstreamResilience (UpstreamResilienceClient, circuit breakers, single-flight, telemetry)
 *   - native fetch with AbortController timeout for upstream providers
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated HTTP POST body { q } or { lat, lng }.
 *   Output: { results: GeocodeResult[] } or { result: GeocodeResult }; 400/401/429/502/503/504 JSON errors.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Fixed Nominatim single-object reverse normalization, unified
 *     OpenCage/Nominatim confidence to [0, 1], persisted reverse cache writes,
 *     made Nominatim User-Agent contact configurable via environment, and
 *     replaced explicit `any` annotations with `unknown` + typed response narrowing.
 *   - 2026-12-28: Added single-flight coalescing, separate OpenCage/Nominatim circuit
 *     breakers, reverse geocoding cacheSet persistence, sanitized 502/503/504 errors,
 *     and scrubbed Sentry failure/state telemetry.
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
  type CircuitBreakerOptions,
  UpstreamBadResponseError,
  UpstreamCircuitOpenError,
  UpstreamResilienceClient,
  type UpstreamTelemetrySink,
  defaultSentryTelemetrySink,
  isTimeoutError,
} from '../http/upstreamResilience.ts';
import type {
  captureServerException,
  captureServerMessage,
} from '../sentry.ts';

const MAX_RESULTS = 5;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const UPSTREAM_TIMEOUT_MS = 8000;
const MAX_CACHE_ENTRIES = 200;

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

const cacheKey = (kind: 'forward' | 'reverse', payload: string): string => `${kind}:${payload}`;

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

const normalizeNominatim = (data: unknown): GeocodeResult[] => {
  const results: GeocodeResult[] = [];
  const items: unknown[] = Array.isArray(data)
    ? data
    : isRecord(data) && Array.isArray(data.results)
      ? data.results
      : isRecord(data) && !('error' in data) && (data.lat != null || data.lon != null)
        ? [data]
        : [];
  for (const item of items.slice(0, MAX_RESULTS)) {
    const r = (isRecord(item) ? item : {}) as NominatimResultItem;
    const lat = Number(r.lat);
    const lng = Number(r.lon);
    if (!isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) continue;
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
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  circuitBreakerOptions?: CircuitBreakerOptions;
  resilience?: UpstreamResilienceClient;
  telemetry?: UpstreamTelemetrySink;
  openCageCooldownMs?: number;
  now?: () => number;
  captureException?: typeof captureServerException;
  captureMessage?: typeof captureServerMessage;
}

function resolveGeocodeErrorStatus(err: unknown): { status: 502 | 503 | 504; message: string } {
  if (err instanceof UpstreamCircuitOpenError) {
    return { status: 503, message: 'Geocoding providers temporarily unavailable' };
  }
  if (isTimeoutError(err)) {
    return { status: 504, message: 'Geocoding providers timed out' };
  }
  return { status: 502, message: 'Geocoding providers unavailable' };
}

export function createGeocodeRouter(deps: GeocodeRouteDependencies): Router {
  const router = Router();
  const now = deps.now ?? Date.now;
  const geocodeCache = new Map<string, CachedGeocode>();
  activeGeocodeCaches.add(geocodeCache);
  const timeoutMs = deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS;
  const telemetry: UpstreamTelemetrySink | undefined =
    deps.telemetry ??
    (deps.captureException || deps.captureMessage
      ? {
          captureException: (err, context) => {
            if (deps.captureException) {
              deps.captureException(err, context);
            } else {
              defaultSentryTelemetrySink.captureException(err, context);
            }
          },
          captureMessage: (message, context) => {
            if (deps.captureMessage) {
              deps.captureMessage(message, context);
            } else {
              defaultSentryTelemetrySink.captureMessage(message, context);
            }
          },
        }
      : undefined);
  const defaultCircuitBreaker: CircuitBreakerOptions | undefined = deps.circuitBreakerOptions
    ? { ...deps.circuitBreakerOptions, now: deps.circuitBreakerOptions.now ?? now }
    : deps.now
      ? { now }
      : undefined;
  const providerCircuitBreakers: Record<string, CircuitBreakerOptions> | undefined =
    deps.openCageCooldownMs !== undefined && !deps.circuitBreakerOptions
      ? {
          opencage: {
            failureThreshold: 1,
            resetTimeoutMs: deps.openCageCooldownMs,
            now,
          },
        }
      : undefined;
  const resilience =
    deps.resilience ??
    new UpstreamResilienceClient({
      defaultCircuitBreaker,
      providerCircuitBreakers,
      telemetry,
      now,
    });
  const coalescer = resilience.getSingleFlightCoalescer();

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
    if (geocodeCache.size > MAX_CACHE_ENTRIES) {
      const first = geocodeCache.keys().next().value;
      if (first !== undefined) geocodeCache.delete(first);
    }
  };
  const upstreamFetchJson = async (
    url: string,
    headers: Record<string, string>,
    signal: AbortSignal,
    provider: 'opencage' | 'nominatim',
    route: string
  ): Promise<unknown> => {
    const fetchFn = deps.fetchImpl ?? globalThis.fetch;
    const response = await fetchFn(url, { headers, signal });
    const text = await response.text();
    if (!response.ok) {
      throw new UpstreamBadResponseError({
        provider,
        route,
        clientMessage: `Upstream status ${response.status}`,
        failureKind: 'bad_status',
        upstreamStatus: response.status,
      });
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new UpstreamBadResponseError({
        provider,
        route,
        clientMessage: 'JSON parse failure',
        failureKind: 'json_parse',
      });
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

    try {
      const outcome = await coalescer.run<ForwardLookupResult>(key, async () => {
        let results: GeocodeResult[] = [];
        let source: GeocodeResult['source'] = 'nominatim';
        const route = '/api/geocode/forward';

        // Primary: OpenCage (server-side key only, dedicated circuit breaker)
        if (isOpenCageKeyValid()) {
          try {
            const apiKey = getOpenCageKey()!; // non-null: isOpenCageKeyValid() is true
            const url = new URL('https://api.opencagedata.com/geocode/v1/json');
            url.searchParams.set('q', q);
            url.searchParams.set('key', apiKey);
            url.searchParams.set('limit', String(MAX_RESULTS));
            const data = await resilience.execute(
              { provider: 'opencage', route, timeoutMs },
              (signal) =>
                upstreamFetchJson(
                  url.toString(),
                  {
                    Accept: 'application/json',
                    'User-Agent': 'CapeWise/1.0 (https://capewise-fd-dev.web.app)',
                  },
                  signal,
                  'opencage',
                  route
                )
            );
            results = normalizeOpenCage(data);
            if (results.length > 0) source = 'opencage';
          } catch (err: unknown) {
            const reason = err instanceof Error ? err.name : 'Error';
            console.warn(`[GEOCODE_FORWARD] OpenCage failed (${reason}), falling back to Nominatim`);
          }
        }

        // Fallback: OpenStreetMap Nominatim (dedicated circuit breaker)
        if (results.length === 0) {
          const url = new URL('https://nominatim.openstreetmap.org/search');
          url.searchParams.set('q', q);
          url.searchParams.set('format', 'json');
          url.searchParams.set('limit', String(MAX_RESULTS));
          url.searchParams.set('accept-language', 'en');
          const data = await resilience.execute(
            { provider: 'nominatim', route, timeoutMs },
            (signal) =>
              upstreamFetchJson(
                url.toString(),
                {
                  Accept: 'application/json',
                  'User-Agent': getNominatimUserAgent(),
                },
                signal,
                'nominatim',
                route
              )
          );
          results = normalizeNominatim(data);
          source = 'nominatim';
        }

        results = results.map((r) => ({ ...r, source }));
        cacheSet(key, results);
        return { results, source };
      });

      return res.json({ results: outcome.results, source: outcome.source, cached: false });
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.name : 'Error';
      console.warn(`[GEOCODE_FORWARD] Nominatim failed (${reason})`);
      const mapped = resolveGeocodeErrorStatus(err);
      return res.status(mapped.status).json({
        error: { code: 'UPSTREAM_UNAVAILABLE', message: mapped.message },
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

    try {
      const result = await coalescer.run<GeocodeResult | null>(key, async () => {
        let resolvedResult: GeocodeResult | null = null;
        const route = '/api/geocode/reverse';

        // Primary: OpenCage reverse (dedicated circuit breaker)
        if (isOpenCageKeyValid()) {
          try {
            const apiKey = getOpenCageKey()!;
            const url = new URL('https://api.opencagedata.com/geocode/v1/json');
            url.searchParams.set('q', `${lat},${lng}`);
            url.searchParams.set('key', apiKey);
            url.searchParams.set('limit', '1');
            const data = await resilience.execute(
              { provider: 'opencage', route, timeoutMs },
              (signal) =>
                upstreamFetchJson(
                  url.toString(),
                  {
                    Accept: 'application/json',
                    'User-Agent': 'CapeWise/1.0 (https://capewise-fd-dev.web.app)',
                  },
                  signal,
                  'opencage',
                  route
                )
            );
            const results = normalizeOpenCage(data);
            if (results.length > 0) {
              resolvedResult = { ...results[0], source: 'opencage' };
            }
          } catch (err: unknown) {
            const reason = err instanceof Error ? err.name : 'Error';
            console.warn(`[GEOCODE_REVERSE] OpenCage failed (${reason}), falling back to Nominatim`);
          }
        }

        // Fallback: Nominatim reverse (dedicated circuit breaker)
        if (!resolvedResult) {
          const url = new URL('https://nominatim.openstreetmap.org/reverse');
          url.searchParams.set('lat', String(lat));
          url.searchParams.set('lon', String(lng));
          url.searchParams.set('format', 'json');
          url.searchParams.set('accept-language', 'en');
          const data = await resilience.execute(
            { provider: 'nominatim', route, timeoutMs },
            (signal) =>
              upstreamFetchJson(
                url.toString(),
                {
                  Accept: 'application/json',
                  'User-Agent': getNominatimUserAgent(),
                },
                signal,
                'nominatim',
                route
              )
          );
          const results = normalizeNominatim(data);
          if (results.length > 0) {
            resolvedResult = { ...results[0], source: 'nominatim' };
          }
        }

        if (resolvedResult) {
          cacheSet(key, [resolvedResult]);
        }

        return resolvedResult;
      });

      return res.json({ result, cached: false });
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.name : 'Error';
      console.warn(`[GEOCODE_REVERSE] Nominatim failed (${reason})`);
      const mapped = resolveGeocodeErrorStatus(err);
      return res.status(mapped.status).json({
        error: { code: 'UPSTREAM_UNAVAILABLE', message: mapped.message },
      });
    }
  });

  return router;
}
