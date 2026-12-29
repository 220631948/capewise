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
 *   - 2026-11-06: New file. Replaces client-side geocodingService.ts key exposure.
 *   - OpenCage skipped entirely when the server key is missing/placeholder; Nominatim fallback always available.
 *   - Nominatim requires a compliant User-Agent header per OSM usage policy.
 *   - Coordinates returned as EPSG:4326 [lng, lat]; clients must not reorder.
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
  CadastralEntityResolver,
  parseCadastralEntity,
} from '../../services/cadastralEntityResolver';
import { getSuburbList } from '../../services/suburbRegistryService';

const MAX_RESULTS = 5;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const UPSTREAM_TIMEOUT_MS = 8000;

interface CachedGeocode {
  results: GeocodeResult[];
  expiresAt: number;
}

const geocodeCache = new Map<string, CachedGeocode>();

export interface GeocodeResult {
  address: string;
  lat: number;
  lng: number;
  source: 'cct-cadastre' | 'opencage' | 'nominatim';
  confidence?: number;
  erfNo?: string;
  suburb?: string;
  sg26Code?: string;
  disambiguationRequired?: boolean;
}

const cacheKey = (kind: 'forward' | 'reverse', payload: string): string => `${kind}:${payload}`;

const cacheGet = (key: string): GeocodeResult[] | null => {
  const entry = geocodeCache.get(key);
  if (!entry || Date.now() >= entry.expiresAt) {
    if (entry) geocodeCache.delete(key);
    return null;
  }
  return entry.results;
};

const cacheSet = (key: string, results: GeocodeResult[]): void => {
  geocodeCache.set(key, { results, expiresAt: Date.now() + CACHE_TTL_MS });
  if (geocodeCache.size > 200) {
    const first = geocodeCache.keys().next().value;
    if (first !== undefined) geocodeCache.delete(first);
  }
};

const upstreamFetchJson = async (url: string, headers: Record<string, string>): Promise<any> => {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Upstream status ${response.status}`);
  }
  return JSON.parse(text);
};

const normalizeOpenCage = (data: any): GeocodeResult[] => {
  const results: GeocodeResult[] = [];
  const components = data?.results ?? [];
  for (const r of components.slice(0, MAX_RESULTS)) {
    const lat = r?.geometry?.lat;
    const lng = r?.geometry?.lng;
    if (!isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) continue;
    results.push({
      address: r.formatted || r.address || '',
      lat,
      lng,
      source: 'opencage',
      confidence: r.confidence != null ? r.confidence / 10 : undefined,
    });
  }
  return results;
};

const normalizeNominatim = (data: any): GeocodeResult[] => {
  const results: GeocodeResult[] = [];
  const items = Array.isArray(data) ? data : data?.results ?? [];
  for (const r of items.slice(0, MAX_RESULTS)) {
    const lat = Number(r?.lat);
    const lng = Number(r?.lon);
    if (!isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) continue;
    results.push({
      address: r.display_name || r.address?.formatted || '',
      lat,
      lng,
      source: 'nominatim',
      confidence: r.importance != null ? r.importance * 10 : undefined,
    });
  }
  return results;
};

export interface GeocodeRouteDependencies {
  getDb: () => import('firebase-admin/firestore').Firestore | null;
  getAdminApp: () => import('firebase-admin/app').App | null;
}

export function createGeocodeRouter(deps: GeocodeRouteDependencies): Router {
  const router = Router();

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

    let results: GeocodeResult[] = [];
    let source: GeocodeResult['source'] = 'nominatim';
    let disambiguationRequired = false;

    // Stage 0: Cape Town Cadastral Entity Resolution (Erf + Suburb, SG21/SG26,
    // Sectional Title schemes, and Cape Farm portions) ahead of street geocoders.
    const parsedCadastral = parseCadastralEntity(q);
    if (parsedCadastral) {
      try {
        const resolver = new CadastralEntityResolver({
          fetch: globalThis.fetch.bind(globalThis),
          getSuburbNames: async () => {
            try {
              const list = await getSuburbList();
              return list.map((item) => item.suburb);
            } catch {
              return [];
            }
          },
          timeoutMs: UPSTREAM_TIMEOUT_MS,
        });
        const resolved = await resolver.resolve(q);
        if (resolved.found && resolved.candidates.length > 0) {
          disambiguationRequired = resolved.disambiguationRequired;
          const mapped: GeocodeResult[] = [];
          for (const candidate of resolved.candidates.slice(0, MAX_RESULTS)) {
            const [lng, lat] = candidate.center;
            if (!isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) continue;
            const labelParts = [
              candidate.erfNo ? `Erf ${candidate.erfNo}` : null,
              candidate.address ?? candidate.suburb,
              candidate.sg26Code ? `[${candidate.sg26Code}]` : null,
            ].filter(Boolean);
            mapped.push({
              address: labelParts.join(', ') || q,
              lat,
              lng,
              source: 'cct-cadastre',
              confidence: resolved.disambiguationRequired ? 0.7 : 0.98,
              ...(candidate.erfNo ? { erfNo: candidate.erfNo } : {}),
              ...(candidate.suburb ? { suburb: candidate.suburb } : {}),
              ...(candidate.sg26Code ? { sg26Code: candidate.sg26Code } : {}),
              ...(resolved.disambiguationRequired ? { disambiguationRequired: true } : {}),
            });
          }
          if (mapped.length > 0) {
            results = mapped;
            source = 'cct-cadastre';
          }
        }
      } catch (err: any) {
        console.warn('[GEOCODE_FORWARD] CoCT cadastre lookup failed, falling back to street geocoders:', err?.message ?? err);
      }
    }

    // Primary: OpenCage (server-side key only)
    if (results.length === 0 && isOpenCageKeyValid()) {
      try {
        const key = getOpenCageKey()!; // non-null: isOpenCageKeyValid() is true
        const url = new URL('https://api.opencagedata.com/geocode/v1/json');
        url.searchParams.set('q', q);
        url.searchParams.set('key', key);
        url.searchParams.set('limit', String(MAX_RESULTS));
        const data = await upstreamFetchJson(url.toString(), {
          'Accept': 'application/json',
          'User-Agent': 'CapeWise/1.0 (https://capewise-fd-dev.web.app)',
        });
        results = normalizeOpenCage(data);
        if (results.length > 0) source = 'opencage';
      } catch (err: any) {
        console.warn('[GEOCODE_FORWARD] OpenCage failed, falling back to Nominatim:', err.message);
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
          'User-Agent': 'CapeWise/1.0 (contact: ops@capewise.example)',
        });
        results = normalizeNominatim(data);
        source = 'nominatim';
      } catch (err: any) {
        console.warn('[GEOCODE_FORWARD] Nominatim failed:', err.message);
        return res.status(502).json({
          error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Geocoding providers unavailable', details: err.message },
        });
      }
    }

    results = results.map((r) => ({ ...r, source }));
    cacheSet(key, results);
    return res.json({
      results,
      source,
      cached: false,
      ...(disambiguationRequired ? { disambiguationRequired: true } : {}),
    });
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

    let result: GeocodeResult | null = null;

    // Primary: OpenCage reverse
    if (isOpenCageKeyValid()) {
      try {
        const key = getOpenCageKey()!;
        const url = new URL('https://api.opencagedata.com/geocode/v1/json');
        url.searchParams.set('q', `${lat},${lng}`);
        url.searchParams.set('key', key);
        url.searchParams.set('limit', '1');
        const data = await upstreamFetchJson(url.toString(), {
          'Accept': 'application/json',
          'User-Agent': 'CapeWise/1.0 (https://capewise-fd-dev.web.app)',
        });
        const results = normalizeOpenCage(data);
        if (results.length > 0) {
          result = { ...results[0], source: 'opencage' };
        }
      } catch (err: any) {
        console.warn('[GEOCODE_REVERSE] OpenCage failed, falling back to Nominatim:', err.message);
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
          'User-Agent': 'CapeWise/1.0 (contact: ops@capewise.example)',
        });
        const results = normalizeNominatim(data);
        if (results.length > 0) {
          result = { ...results[0], source: 'nominatim' };
        }
      } catch (err: any) {
        console.warn('[GEOCODE_REVERSE] Nominatim failed:', err.message);
        return res.status(502).json({
          error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Geocoding providers unavailable', details: err.message },
        });
      }
    }

    return res.json({ result, cached: false });
  });

  return router;
}
