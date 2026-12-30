/**
 * ============================================================
 * FILE: src/server/routes/placesRoutes.ts
 * PURPOSE:
 *   Express API routes for the Google Places API (New) proxy surface:
 *   GET /api/places/nearby, POST /api/places/nearbySearch and
 *   GET /api/places/details/:placeId. Extracted from server.ts without
 *   changing URLs, methods, middleware scope, request/response semantics
 *   or error contracts.
 *
 * RESPONSIBILITIES:
 *   - Proxy Google Places nearby search, text search and place details
 *   - Enforce EPSG:4326 [longitude, latitude] ordering and Null-Island rejection
 *   - Apply radius allowlist ({800, 1500, 3000}) and category request budget
 *   - Per-category tenant-scoped Firestore placeCache with batched db.getAll /
 *     write batches, legacy combined-key read fallback, and 30-day TTL (non-blocking)
 *   - Bounded in-flight category fetch coalescing and bounded parallel worker pool
 *     with AbortController cancellation on HTTP 429 or network errors
 *   - Fixture mode (x-places-fixture / PLACES_FIXTURE_MODE) for recorded Cape Town POIs
 *   - Structured NeighborhoodErrorResponse contracts with traceId
 *
 * ARCHITECTURE ROLE:
 *   Backend boundary for place/amenity intelligence. Registered by
 *   registerPlacesRoutes() at the original server.ts position with the rate
 *   limiter applied per route, so the Google proxy budget stays scoped to these
 *   three paths. Authentication is optional/non-fatal (token verification does
 *   not gate the route) and tenant defaults to 'default'.
 *
 * KEY ELEMENTS:
 *   - registerPlacesRoutes(app, deps): registers the three routes in place
 *   - PlacesRouteDependencies: getDb + adminApp + mapsLimiter injected from startServer scope
 *   - Shared constants imported from src/services/neighborhood/{categoryMap,fixtures}
 *
 * DEPENDENCIES:
 *   - express (Router, Request, Response)
 *   - firebase-admin/firestore (FieldValue)
 *   - ../services/neighborhood/categoryMap.ts (place-type masks, radii, budgets)
 *   - ../services/neighborhood/fixtures.ts (CAPE_TOWN_RECORDED_PLACES, getRecordedPlacesForCategory)
 *   - ../../types/neighborhood.ts (PlaceRecord, NeighborhoodErrorResponse)
 *
 * DATA FLOW:
 *   Input: HTTP query/body with EPSG:4326 coords, optional Bearer token
 *   Output: PlaceRecord[] or structured NeighborhoodErrorResponse JSON
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Exported searchNearbyPlacesForEnrichment helper so
 *     propertyEnrichmentRoutes.ts can reuse live Google Places / placeCache
 *     lookups without duplicating provider integration.
 *   - 2026-12-28: Hardened GET /api/places/nearby with strict radius (1-50000m)
 *     and categories (/^[a-z0-9_]+$/, max 20) validation, SHA-256 cache keys via
 *     buildPlacesNearbyCacheKey, 10s AbortSignal.timeout, and response.ok guard
 *     so upstream errors are never cached.
 *   - 2026-11-06: Ported to a clean master branch. Mounting changed from a
 *     Router under a pathless app.use(mapsLimiter, router) to explicit
 *     per-route registration. The pathless mount ran the 100 req/min limiter
 *     on every later request, not just /api/places/*.
 *   - 2026-12-21: Removed x-tenant-id header trust; placeCache keys now bind
 *     strictly to Bearer-verified decoded.tenantId || decoded.uid (or 'default')
 *     and sanitize tenantId before Firestore document ID interpolation.
 *   - 2026-12-21: Replaced 9-request serial nearbySearch waterfall and combined
 *     cache key with per-category placeCache documents (batched db.getAll with
 *     legacy combined-key read fallback, batched 30-day TTL writes), bounded
 *     in-flight coalescing map, and bounded parallel worker pool (default
 *     concurrency 3, configurable via PLACES_NEARBY_CONCURRENCY or deps) with
 *     AbortController cancellation and partial-success persistence.
 *
 * AI AGENT NOTES:
 *   - Invariant: Never add requireAuth to these routes — they are intentionally
 *     public (rate-limited only), matching the original inline registration.
 *   - Invariant: preserve [longitude, latitude] EPSG:4326 ordering and Null-Island guard.
 *   - Invariant: Firestore cache read/write failures are non-blocking.
 * ============================================================
 */

import { safeErrorMessage, sendSafeError } from '../http/sendSafeError.ts';
import { buildPlacesNearbyCacheKey } from '../googleApiUrl.ts';
import type { Express, Request, RequestHandler, Response } from 'express';
import type { Auth } from 'firebase-admin/auth';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  CATEGORY_PLACE_TYPES,
  NEARBY_FIELD_MASK,
  DETAILS_FIELD_MASK,
  ALLOWED_RADII,
  MAX_RESULTS_PER_CATEGORY,
  MAX_CATEGORY_REQUEST_BUDGET,
  isAllowedRadius,
  type AmenityCategory,
} from '../../services/neighborhood/categoryMap.ts';
import {
  getRecordedPlacesForCategory,
  CAPE_TOWN_RECORDED_PLACES,
} from '../../services/neighborhood/fixtures.ts';
import type { PlaceRecord, NeighborhoodErrorResponse } from '../../types/neighborhood.ts';
import { haversineMeters } from '../../utils/haversine.ts';

export const DEFAULT_NEARBY_SEARCH_CONCURRENCY = 3;
const PLACE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_IN_FLIGHT_CATEGORY_FETCHES = 1000;
const NEARBY_FETCH_TIMEOUT_MS = 10_000;
const MAX_NEARBY_CATEGORY_TOKENS = 20;
const NEARBY_PLACE_TYPE_PATTERN = /^[a-z0-9_]+$/;

type CategoryFetchOutcome =
  | { status: 'ok'; category: AmenityCategory; places: PlaceRecord[]; fetchedAt: string }
  | { status: 'non_ok'; category: AmenityCategory; httpStatus: number; places: PlaceRecord[] }
  | { status: 'quota_exceeded'; category: AmenityCategory }
  | { status: 'network_error'; category: AmenityCategory; error: Error };

interface CachedCategoryLookupResult {
  hits: Map<AmenityCategory, PlaceRecord[]>;
  provider: 'google-places' | 'osm';
  fetchedAt?: string;
}

interface PendingCategoryTask {
  category: AmenityCategory;
  cacheKey: string;
  promise: Promise<CategoryFetchOutcome>;
  resolve: (outcome: CategoryFetchOutcome) => void;
  settled: boolean;
}

export function buildCategoryCacheKey(
  tenantId: string,
  safeParcelId: string,
  radiusMeters: number,
  category: AmenityCategory
): string {
  const safeTenantId = tenantId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `tenant_${safeTenantId}_parcel_${safeParcelId}_r${radiusMeters}_category_${category}`;
}

async function readCachedCategories(
  db: Firestore,
  tenantId: string,
  safeParcelId: string,
  numRadius: number,
  uniqueCategories: AmenityCategory[],
  legacyCombinedKey: string
): Promise<CachedCategoryLookupResult> {
  const hits = new Map<AmenityCategory, PlaceRecord[]>();
  let provider: 'google-places' | 'osm' = 'google-places';
  let fetchedAt: string | undefined;

  if (uniqueCategories.length === 0) {
    return { hits, provider, fetchedAt };
  }

  try {
    const collection = db.collection('placeCache');
    const legacyRef = collection.doc(legacyCombinedKey);
    const categoryRefs = uniqueCategories.map((cat) =>
      collection.doc(buildCategoryCacheKey(tenantId, safeParcelId, numRadius, cat))
    );
    const allRefs = [legacyRef, ...categoryRefs];

    const snaps = typeof db.getAll === 'function'
      ? await db.getAll(...allRefs)
      : await Promise.all(allRefs.map((ref) => ref.get()));

    const now = Date.now();
    for (let i = 0; i < uniqueCategories.length; i++) {
      const cat = uniqueCategories[i];
      const snap = snaps[i + 1];
      if (snap?.exists) {
        const data = snap.data();
        if (data && data.expiresAt > now && Array.isArray(data.places)) {
          hits.set(cat, data.places as PlaceRecord[]);
          if (data.provider === 'google-places' || data.provider === 'osm') {
            provider = data.provider;
          }
          if (typeof data.fetchedAt === 'string' && (!fetchedAt || data.fetchedAt > fetchedAt)) {
            fetchedAt = data.fetchedAt;
          }
        }
      }
    }

    if (hits.size < uniqueCategories.length) {
      const legacySnap = snaps[0];
      if (legacySnap?.exists) {
        const legacyData = legacySnap.data();
        if (legacyData && legacyData.expiresAt > now && Array.isArray(legacyData.places)) {
          const legacyPlaces = legacyData.places as PlaceRecord[];
          const legacyByCategory = new Map<AmenityCategory, PlaceRecord[]>();
          for (const place of legacyPlaces) {
            const targetCategory = place.category ?? (uniqueCategories.length === 1 ? uniqueCategories[0] : undefined);
            if (!targetCategory) {
              continue;
            }
            const list = legacyByCategory.get(targetCategory);
            if (list) {
              list.push(place);
            } else {
              legacyByCategory.set(targetCategory, [place]);
            }
          }
          for (const cat of uniqueCategories) {
            if (!hits.has(cat)) {
              hits.set(cat, legacyByCategory.get(cat) ?? []);
            }
          }
          if (legacyData.provider === 'google-places' || legacyData.provider === 'osm') {
            provider = legacyData.provider;
          }
          if (typeof legacyData.fetchedAt === 'string' && (!fetchedAt || legacyData.fetchedAt > fetchedAt)) {
            fetchedAt = legacyData.fetchedAt;
          }
        }
      }
    }
  } catch {
    // Cache read failure is non-blocking
  }

  return { hits, provider, fetchedAt };
}

async function persistSucceededCategories(
  db: Firestore | null,
  tenantId: string,
  safeParcelId: string,
  numRadius: number,
  provider: 'google-places' | 'osm',
  entries: Array<{ cacheKey: string; category: AmenityCategory; places: PlaceRecord[]; fetchedAt: string }>
): Promise<void> {
  if (!db || entries.length === 0) {
    return;
  }
  try {
    const expiresAt = Date.now() + PLACE_CACHE_TTL_MS;
    const collection = db.collection('placeCache');
    if (typeof db.batch === 'function') {
      const batch = db.batch();
      for (const entry of entries) {
        batch.set(collection.doc(entry.cacheKey), {
          tenantId,
          parcelId: safeParcelId,
          radiusMeters: numRadius,
          category: entry.category,
          places: entry.places,
          provider,
          fetchedAt: entry.fetchedAt,
          expiresAt,
          createdAt: FieldValue.serverTimestamp(),
        });
      }
      await batch.commit();
    } else {
      await Promise.all(
        entries.map((entry) =>
          collection.doc(entry.cacheKey).set({
            tenantId,
            parcelId: safeParcelId,
            radiusMeters: numRadius,
            category: entry.category,
            places: entry.places,
            provider,
            fetchedAt: entry.fetchedAt,
            expiresAt,
            createdAt: FieldValue.serverTimestamp(),
          })
        )
      );
    }
  } catch (cacheWriteErr) {
    console.warn("[CACHE] placeCache write skipped:", cacheWriteErr);
  }
}

export interface PlacesRouteDependencies {
  getDb: () => Firestore | null;
  getAdminAuth?: () => Auth | null;
  adminAuth?: Auth | null;
  /** Applied per route to preserve the original one-route middleware scope. */
  mapsLimiter: RequestHandler;
  /** Optional concurrency cap for category lookups in POST /api/places/nearbySearch (defaults to 3). */
  nearbySearchConcurrency?: number;
}

function resolveNearbySearchConcurrency(configured?: number): number {
  const envVal = process.env.PLACES_NEARBY_CONCURRENCY;
  const raw = configured ?? (envVal !== undefined && envVal.trim() !== '' ? Number(envVal) : DEFAULT_NEARBY_SEARCH_CONCURRENCY);
  if (!Number.isFinite(raw) || raw < 1) {
    return DEFAULT_NEARBY_SEARCH_CONCURRENCY;
  }
  return Math.floor(raw);
}

function sanitizePlacesTenantId(raw: unknown): string {
  if (typeof raw !== 'string') return 'default';
  const sanitized = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return sanitized || 'default';
}

async function resolvePlacesTenantId(
  req: Request,
  adminAuth: Auth | null | undefined
): Promise<string> {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split('Bearer ')[1];
    try {
      if (adminAuth) {
        const decoded = await adminAuth.verifyIdToken(token);
        const claimTenant =
          typeof decoded.tenantId === 'string' && decoded.tenantId.trim()
            ? decoded.tenantId
            : decoded.uid;
        return sanitizePlacesTenantId(claimTenant);
      }
    } catch {
      // Token verification is non-fatal for intentionally public places routes
    }
  }
  return 'default';
}

export interface NearbyPlacesEnrichmentOptions {
  lat: number;
  lng: number;
  tenantId: string;
  parcelId?: string;
  radiusMeters?: number;
  categories?: AmenityCategory[];
  maxResultCount?: number;
  db?: Firestore | null;
  concurrency?: number;
  timeoutMs?: number;
}

export interface NearbyPlacesEnrichmentResult {
  status: 'available' | 'unavailable';
  places: PlaceRecord[];
  nearbyPoiCount: number | null;
  provider: 'google-places' | 'fixture' | 'osm' | 'none';
  cached: boolean;
  fetchedAt?: string;
  reason?: string;
}

const DEFAULT_ENRICHMENT_PLACES_TIMEOUT_MS = 8000;

/**
 * Reusable server-side nearby POI lookup backed by CapeWise's Places API (New)
 * proxy logic, per-category Firestore placeCache, and optional fixture mode.
 * Returns an explicit unavailable verdict (never fabricated counts) when the
 * upstream provider is unconfigured or fails.
 */
export async function searchNearbyPlacesForEnrichment(
  options: NearbyPlacesEnrichmentOptions
): Promise<NearbyPlacesEnrichmentResult> {
  const {
    lat,
    lng,
    tenantId,
    parcelId,
    radiusMeters = 1500,
    categories,
    maxResultCount = 20,
    db = null,
    concurrency,
    timeoutMs = DEFAULT_ENRICHMENT_PLACES_TIMEOUT_MS,
  } = options;

  const numRadius = isAllowedRadius(radiusMeters) ? radiusMeters : 1500;
  const requestedCategories: AmenityCategory[] =
    Array.isArray(categories) && categories.length > 0
      ? categories.filter((c): c is AmenityCategory => c in CATEGORY_PLACE_TYPES)
      : (Object.keys(CATEGORY_PLACE_TYPES) as AmenityCategory[]);
  const uniqueCategories = Array.from(new Set(requestedCategories)).slice(0, MAX_CATEGORY_REQUEST_BUDGET);
  const effectiveMaxResults = Math.min(MAX_RESULTS_PER_CATEGORY, Math.max(1, maxResultCount));
  const safeTenantId = sanitizePlacesTenantId(tenantId);

  if (process.env.PLACES_FIXTURE_MODE === 'true') {
    const fixturePlaces: PlaceRecord[] = [];
    const fetchedAt = new Date().toISOString();
    for (const cat of uniqueCategories) {
      const recs = getRecordedPlacesForCategory(cat, [lng, lat], numRadius);
      for (const raw of recs.slice(0, effectiveMaxResults)) {
        fixturePlaces.push({
          id: raw.id,
          name: raw.displayName.text,
          category: cat,
          primaryType: raw.primaryType,
          types: raw.types,
          formattedAddress: raw.formattedAddress,
          location: [raw.location.longitude, raw.location.latitude],
          straightLineDistanceMeters: Math.round(
            haversineMeters(lat, lng, raw.location.latitude, raw.location.longitude)
          ),
          routeDistanceMeters: null,
          routeDurationMinutes: null,
          routeUnavailableReason: 'routes_api_unconfigured',
          rating: raw.rating,
          userRatingCount: raw.userRatingCount,
          websiteUri: raw.websiteUri,
          source: 'fixture',
          tier: 'provider',
          fetchedAt,
        });
      }
    }
    const uniqueIds = new Set(fixturePlaces.map((p) => p.id));
    return {
      status: 'available',
      places: fixturePlaces,
      nearbyPoiCount: uniqueIds.size,
      provider: 'fixture',
      cached: false,
      fetchedAt,
    };
  }

  const catHash = uniqueCategories.slice().sort().join(',');
  const safeParcelId = parcelId
    ? String(parcelId).replace(/[^a-zA-Z0-9_-]/g, '_')
    : `${lng.toFixed(4)}_${lat.toFixed(4)}`;
  const legacyCombinedKey = `tenant_${safeTenantId}_parcel_${safeParcelId}_r${numRadius}_cat_${Buffer.from(catHash).toString('base64').substring(0, 32)}`;

  const cacheLookup: CachedCategoryLookupResult = db
    ? await readCachedCategories(db, safeTenantId, safeParcelId, numRadius, uniqueCategories, legacyCombinedKey)
    : { hits: new Map<AmenityCategory, PlaceRecord[]>(), provider: 'google-places' };

  const cachedByCategory = cacheLookup.hits;
  const missedCategories = uniqueCategories.filter((cat) => !cachedByCategory.has(cat));

  if (uniqueCategories.length > 0 && missedCategories.length === 0) {
    const cachedPlaces: PlaceRecord[] = [];
    for (const cat of uniqueCategories) {
      cachedPlaces.push(...(cachedByCategory.get(cat) ?? []).slice(0, effectiveMaxResults));
    }
    const uniqueIds = new Set(cachedPlaces.map((p) => p.id));
    return {
      status: 'available',
      places: cachedPlaces,
      nearbyPoiCount: uniqueIds.size,
      provider: cacheLookup.provider,
      cached: true,
      fetchedAt: cacheLookup.fetchedAt,
    };
  }

  const apiKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
  if (!apiKey || apiKey.includes('YOUR_') || apiKey.trim() === '') {
    return {
      status: 'unavailable',
      places: [],
      nearbyPoiCount: null,
      provider: 'none',
      cached: false,
      reason: 'Google Maps Platform key not configured on server.',
    };
  }

  const abortController = new AbortController();
  const timeoutHandle = setTimeout(() => abortController.abort(), timeoutMs);
  let nextIndex = 0;
  let fatalReason: string | null = null;
  const outcomes: CategoryFetchOutcome[] = new Array(missedCategories.length);

  const runWorker = async (): Promise<void> => {
    while (nextIndex < missedCategories.length) {
      const idx = nextIndex++;
      const cat = missedCategories[idx];
      if (abortController.signal.aborted) {
        outcomes[idx] = {
          status: 'network_error',
          category: cat,
          error: new Error(fatalReason || 'Upstream places lookup aborted'),
        };
        continue;
      }

      const requestBody: Record<string, unknown> = {
        locationRestriction: {
          circle: {
            center: { latitude: lat, longitude: lng },
            radius: numRadius,
          },
        },
        maxResultCount: effectiveMaxResults,
        includedTypes: CATEGORY_PLACE_TYPES[cat] as readonly string[],
      };

      try {
        const gRes = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': NEARBY_FIELD_MASK,
          },
          body: JSON.stringify(requestBody),
          signal: abortController.signal,
        });

        if (gRes.status === 429) {
          fatalReason = 'Google Maps Platform quota exceeded.';
          abortController.abort();
          outcomes[idx] = { status: 'quota_exceeded', category: cat };
          continue;
        }

        if (gRes.ok) {
          const gData = await gRes.json();
          const rawPlaces = Array.isArray(gData?.places) ? gData.places : [];
          const fetchedAt = new Date().toISOString();
          const catPlaces: PlaceRecord[] = rawPlaces.map((p: any) => {
            const pLat = p.location?.latitude ?? lat;
            const pLon = p.location?.longitude ?? lng;
            return {
              id: p.id,
              name: p.displayName?.text || 'Nearby Place',
              category: cat,
              primaryType: p.primaryType,
              types: p.types || [],
              formattedAddress: p.formattedAddress,
              location: [pLon, pLat],
              straightLineDistanceMeters: Math.round(haversineMeters(lat, lng, pLat, pLon)),
              routeDistanceMeters: null,
              routeDurationMinutes: null,
              routeUnavailableReason: 'routes_api_unconfigured',
              source: 'google-places',
              tier: 'provider',
              fetchedAt,
            };
          });
          outcomes[idx] = { status: 'ok', category: cat, places: catPlaces, fetchedAt };
        } else {
          outcomes[idx] = { status: 'non_ok', category: cat, httpStatus: gRes.status, places: [] };
        }
      } catch (err: unknown) {
        const errObj = err instanceof Error ? err : new Error(String(err));
        if (!fatalReason) {
          fatalReason = errObj.message;
        }
        abortController.abort();
        outcomes[idx] = { status: 'network_error', category: cat, error: errObj };
      }
    }
  };

  try {
    const workerCount = Math.min(resolveNearbySearchConcurrency(concurrency), missedCategories.length);
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  } finally {
    clearTimeout(timeoutHandle);
  }

  const succeededToPersist: Array<{ cacheKey: string; category: AmenityCategory; places: PlaceRecord[]; fetchedAt: string }> = [];
  let latestFetchedAt = cacheLookup.fetchedAt;
  for (const outcome of outcomes) {
    if (outcome?.status === 'ok') {
      succeededToPersist.push({
        cacheKey: buildCategoryCacheKey(safeTenantId, safeParcelId, numRadius, outcome.category),
        category: outcome.category,
        places: outcome.places,
        fetchedAt: outcome.fetchedAt,
      });
      if (!latestFetchedAt || outcome.fetchedAt > latestFetchedAt) {
        latestFetchedAt = outcome.fetchedAt;
      }
    }
  }
  await persistSucceededCategories(db, safeTenantId, safeParcelId, numRadius, 'google-places', succeededToPersist);

  if (outcomes.some((o) => o?.status === 'quota_exceeded')) {
    return {
      status: 'unavailable',
      places: [],
      nearbyPoiCount: null,
      provider: 'none',
      cached: false,
      reason: 'Google Maps Platform quota exceeded.',
    };
  }

  const networkErr = outcomes.find(
    (o): o is Extract<CategoryFetchOutcome, { status: 'network_error' }> => o?.status === 'network_error'
  );
  if (networkErr) {
    return {
      status: 'unavailable',
      places: [],
      nearbyPoiCount: null,
      provider: 'none',
      cached: false,
      reason: networkErr.error.message || 'Failed to connect to Google Places API (New).',
    };
  }

  const okCount = outcomes.filter((o) => o?.status === 'ok').length;
  if (okCount === 0 && cachedByCategory.size === 0) {
    const nonOk = outcomes.find((o) => o?.status === 'non_ok');
    return {
      status: 'unavailable',
      places: [],
      nearbyPoiCount: null,
      provider: 'none',
      cached: false,
      reason:
        nonOk && nonOk.status === 'non_ok'
          ? `Google Places API returned HTTP ${nonOk.httpStatus}`
          : 'Nearby places lookup failed.',
    };
  }

  const fetchedByCategory = new Map<AmenityCategory, PlaceRecord[]>();
  for (const outcome of outcomes) {
    if (outcome?.status === 'ok') {
      fetchedByCategory.set(outcome.category, outcome.places);
    }
  }

  const places: PlaceRecord[] = [];
  for (const cat of uniqueCategories) {
    const catPlaces = cachedByCategory.get(cat) ?? fetchedByCategory.get(cat) ?? [];
    places.push(...catPlaces.slice(0, effectiveMaxResults));
  }
  const uniqueIds = new Set(places.map((p) => p.id));

  return {
    status: 'available',
    places,
    nearbyPoiCount: uniqueIds.size,
    provider: 'google-places',
    cached: false,
    fetchedAt: latestFetchedAt ?? new Date().toISOString(),
  };
}

export function registerPlacesRoutes(app: Express, deps: PlacesRouteDependencies): void {
  const resolveAdminAuth = () => (deps.getAdminAuth ? deps.getAdminAuth() : (deps.adminAuth ?? null));
  const inFlightCategoryFetches = new Map<string, Promise<CategoryFetchOutcome>>();

  // ---------------------------------------------------------------------------
  // GET /api/places/nearby — Google Places API (New) Search Nearby proxy
  // ---------------------------------------------------------------------------
  app.get('/api/places/nearby', deps.mapsLimiter, async (req: Request, res: Response) => {
    const { lat, lng, radius = '1000', categories } = req.query;
    const apiKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    if (!apiKey || apiKey.includes('YOUR_') || apiKey.trim() === '') {
      return res.json([]);
    }

    const parsedLat = parseFloat(lat as string);
    const parsedLng = parseFloat(lng as string);

    if (isNaN(parsedLat) || isNaN(parsedLng)) {
      return res.status(400).json({ error: "Valid coordinate lat and lng query parameters are required" });
    }

    if ((Math.abs(parsedLat) < 0.0001 && Math.abs(parsedLng) < 0.0001) || Math.abs(parsedLat) > 90 || Math.abs(parsedLng) > 180) {
      return res.status(400).json({ error: "EPSG:4326 geographic threshold failure: Null-Island [0,0] or out-of-range coordinates rejected" });
    }

    const parsedRadius =
      typeof radius === 'string' && radius.trim() !== '' ? Number(radius) : NaN;
    if (!Number.isFinite(parsedRadius) || parsedRadius < 1 || parsedRadius > 50000) {
      return res.status(400).json({ error: 'Valid radius query parameter between 1 and 50000 meters is required' });
    }

    let includedTypes: string[] = [];
    if (categories !== undefined) {
      if (typeof categories !== 'string') {
        return res.status(400).json({ error: 'Valid comma-separated categories query parameter is required' });
      }
      if (categories.trim() !== '') {
        const rawTokens = categories.split(',').map((token) => token.trim().toLowerCase());
        if (rawTokens.length > MAX_NEARBY_CATEGORY_TOKENS) {
          return res.status(400).json({
            error: `Too many categories requested; maximum is ${MAX_NEARBY_CATEGORY_TOKENS}`,
          });
        }
        if (rawTokens.some((token) => !NEARBY_PLACE_TYPE_PATTERN.test(token))) {
          return res.status(400).json({
            error: 'Invalid categories query parameter; each place type must contain only lowercase letters, numbers, and underscores',
          });
        }
        includedTypes = Array.from(new Set(rawTokens)).sort();
      }
    }

    try {
      const db = deps.getDb();
      const locationRestriction = {
        circle: {
          center: { latitude: parsedLat, longitude: parsedLng },
          radius: parsedRadius,
        },
      };
      const cacheKey = buildPlacesNearbyCacheKey(locationRestriction, includedTypes);

      if (db) {
        try {
          const cachedSnap = await db.collection('placeCache').doc(cacheKey).get();
          if (cachedSnap.exists) {
            const cachedData = cachedSnap.data();
            if (cachedData && cachedData.expiresAt > Date.now()) {
              return res.json(cachedData.results);
            }
          }
        } catch (cacheErr) {
          console.warn("[CACHE] Firestore read failed for placeCache:", cacheErr);
        }
      }

      const body: {
        locationRestriction: typeof locationRestriction;
        maxResultCount: number;
        includedTypes?: string[];
      } = { locationRestriction, maxResultCount: 20 };
      if (includedTypes.length > 0) {
        body.includedTypes = includedTypes;
      }

      const response = await fetch(`https://places.googleapis.com/v1/places:searchNearby`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': 'places.id,places.name,places.displayName,places.formattedAddress,places.location,places.primaryType,places.types,places.rating'
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(NEARBY_FETCH_TIMEOUT_MS),
      });

      if (!response.ok) {
        if (response.status === 429) {
          return res.status(429).json({
            error: 'Places API rate limit exceeded. Please try again later.',
          });
        }
        return res.status(502).json({
          error: 'Upstream places lookup failed.',
        });
      }

      const data = await response.json();
      const results = Array.isArray(data?.places) ? data.places : [];

      try {
        const db = deps.getDb();
        if (db) {
          await db.collection('placeCache').doc(cacheKey).set({
            results,
            expiresAt: Date.now() + 24 * 60 * 60 * 1000,
            createdAt: FieldValue.serverTimestamp()
          });
        }
      } catch (cacheErr) {
        console.warn("[CACHE] Firestore write failed for placeCache:", cacheErr);
      }

      res.json(results);
    } catch (err: any) {
      console.error("NEARBY_SEARCH_ERROR", err);
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        return res.status(504).json({ error: 'Upstream places request timed out.' });
      }
      sendSafeError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // NEIGHBORHOOD PROFILE & AMENITY INTELLIGENCE (Places API New Proxy)
  // ---------------------------------------------------------------------------

  // POST /api/places/nearbySearch — Google Places API (New) with strict radius allowlist, budget limiter, and fixture mode
  app.post('/api/places/nearbySearch', deps.mapsLimiter, async (req: Request, res: Response) => {
    const traceId = (req.headers['x-trace-id'] as string) || `trace_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    try {
      const {
        center,
        parcelId,
        radiusMeters = 1500,
        categories,
        maxResultCount = 20,
      } = req.body;

      let lon: number | null = null;
      let lat: number | null = null;
      if (Array.isArray(center) && center.length === 2) {
        [lon, lat] = center;
      } else if (req.body.lat !== undefined && req.body.lng !== undefined) {
        lat = parseFloat(req.body.lat);
        lon = parseFloat(req.body.lng);
      }

      if (lon === null || lat === null || !Number.isFinite(lon) || !Number.isFinite(lat)) {
        const errPayload: NeighborhoodErrorResponse = {
          error: "Missing or invalid center coordinates. Expected EPSG:4326 center [longitude, latitude].",
          code: 'spatial_boundary_failure',
          statusCode: 400,
          traceId,
        };
        return res.status(400).json(errPayload);
      }

      if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
        const errPayload: NeighborhoodErrorResponse = {
          error: `SpatialBoundaryFailure: coordinate [${lon}, ${lat}] out of EPSG:4326 bounds.`,
          code: 'spatial_boundary_failure',
          statusCode: 400,
          traceId,
        };
        return res.status(400).json(errPayload);
      }

      if (Math.abs(lon) < 0.0001 && Math.abs(lat) < 0.0001) {
        const errPayload: NeighborhoodErrorResponse = {
          error: "SpatialThresholdFailure: Null-Island [0,0] coordinates strictly rejected.",
          code: 'spatial_threshold_failure',
          statusCode: 400,
          traceId,
        };
        return res.status(400).json(errPayload);
      }

      const numRadius = Number(radiusMeters);
      if (!isAllowedRadius(numRadius)) {
        const errPayload: NeighborhoodErrorResponse = {
          error: `Invalid radius ${radiusMeters}m. Allowed search radii: ${ALLOWED_RADII.join(', ')} meters.`,
          code: 'invalid_radius',
          details: `Permitted values are: ${ALLOWED_RADII.join(', ')}`,
          statusCode: 400,
          traceId,
        };
        return res.status(400).json(errPayload);
      }

      const requestedCategories: AmenityCategory[] = Array.isArray(categories) && categories.length > 0
        ? (categories.filter((c: unknown): c is AmenityCategory => typeof c === 'string' && c in CATEGORY_PLACE_TYPES))
        : (Object.keys(CATEGORY_PLACE_TYPES) as AmenityCategory[]);

      if (requestedCategories.length > MAX_CATEGORY_REQUEST_BUDGET) {
        const errPayload: NeighborhoodErrorResponse = {
          error: `Category request budget exceeded. Maximum allowed categories is ${MAX_CATEGORY_REQUEST_BUDGET}, received ${requestedCategories.length}.`,
          code: 'budget_exceeded',
          statusCode: 400,
          traceId,
        };
        return res.status(400).json(errPayload);
      }

      const tenantId = await resolvePlacesTenantId(req, resolveAdminAuth());

      const isFixtureMode =
        req.headers['x-places-fixture'] === 'true' ||
        process.env.PLACES_FIXTURE_MODE === 'true';

      const effectiveMaxResults = Math.min(MAX_RESULTS_PER_CATEGORY, Math.max(1, Number(maxResultCount) || 20));

      if (isFixtureMode) {
        const fixturePlaces: PlaceRecord[] = [];
        for (const cat of requestedCategories) {
          const recs = getRecordedPlacesForCategory(cat, [lon, lat], numRadius);
          for (const raw of recs.slice(0, effectiveMaxResults)) {
            const straightLineDist = Math.round(
              haversineMeters(lat, lon, raw.location.latitude, raw.location.longitude)
            );

            fixturePlaces.push({
              id: raw.id,
              name: raw.displayName.text,
              category: cat,
              primaryType: raw.primaryType,
              types: raw.types,
              formattedAddress: raw.formattedAddress,
              location: [raw.location.longitude, raw.location.latitude],
              straightLineDistanceMeters: straightLineDist,
              routeDistanceMeters: null,
              routeDurationMinutes: null,
              routeUnavailableReason: 'routes_api_unconfigured',
              rating: raw.rating,
              userRatingCount: raw.userRatingCount,
              websiteUri: raw.websiteUri,
              source: 'fixture',
              tier: 'provider',
              fetchedAt: new Date().toISOString(),
            });
          }
        }

        res.setHeader('content-type', 'application/json');
        res.setHeader('x-places-provider', 'fixture');
        res.setHeader('x-trace-id', traceId);
        return res.json({
          places: fixturePlaces,
          totalCount: fixturePlaces.length,
          radiusMeters: numRadius,
          center: [lon, lat],
          provider: 'fixture',
          traceId,
        });
      }

      const uniqueCategories = Array.from(new Set(requestedCategories));
      const catHash = requestedCategories.slice().sort().join(',');
      const safeParcelId = parcelId ? String(parcelId).replace(/[^a-zA-Z0-9_-]/g, '_') : `${lon.toFixed(4)}_${lat.toFixed(4)}`;
      const legacyCombinedKey = `tenant_${tenantId}_parcel_${safeParcelId}_r${numRadius}_cat_${Buffer.from(catHash).toString('base64').substring(0, 32)}`;

      const db = deps.getDb();
      const cacheLookup: CachedCategoryLookupResult = db
        ? await readCachedCategories(db, tenantId, safeParcelId, numRadius, uniqueCategories, legacyCombinedKey)
        : { hits: new Map<AmenityCategory, PlaceRecord[]>(), provider: 'google-places' };

      const cachedByCategory = cacheLookup.hits;
      const missedCategories = uniqueCategories.filter((cat) => !cachedByCategory.has(cat));

      if (uniqueCategories.length > 0 && missedCategories.length === 0) {
        const cachedPlaces: PlaceRecord[] = [];
        for (const cat of requestedCategories) {
          const catPlaces = cachedByCategory.get(cat) ?? [];
          cachedPlaces.push(...catPlaces.slice(0, effectiveMaxResults));
        }
        res.setHeader('content-type', 'application/json');
        res.setHeader('x-places-cache', 'HIT');
        res.setHeader('x-places-provider', cacheLookup.provider);
        res.setHeader('x-trace-id', traceId);
        return res.json({
          places: cachedPlaces,
          totalCount: cachedPlaces.length,
          radiusMeters: numRadius,
          center: [lon, lat],
          provider: cacheLookup.provider,
          cached: true,
          fetchedAt: cacheLookup.fetchedAt,
          traceId,
        });
      }

      const apiKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
      const provider: 'google-places' | 'osm' = 'google-places';

      if (!apiKey || apiKey.includes('YOUR_') || apiKey.trim() === '') {
        const errPayload: NeighborhoodErrorResponse = {
          error: "Google Maps Platform key not configured on server. Provider unavailable.",
          code: 'provider_unavailable',
          details: 'GOOGLE_MAPS_PLATFORM_KEY environment variable is not set or placeholder.',
          statusCode: 503,
          traceId,
        };
        return res.status(503).json(errPayload);
      }

      const categoryPromises = new Map<AmenityCategory, Promise<CategoryFetchOutcome>>();
      const ownedTasks: PendingCategoryTask[] = [];

      // Synchronously partition missed categories into coalesced vs owned fetches
      // so concurrent requests coalesce onto all queued categories immediately.
      for (const cat of missedCategories) {
        const cacheKey = buildCategoryCacheKey(tenantId, safeParcelId, numRadius, cat);
        const existing = inFlightCategoryFetches.get(cacheKey);
        if (existing) {
          categoryPromises.set(cat, existing);
          continue;
        }

        let resolveOutcome!: (outcome: CategoryFetchOutcome) => void;
        const rawPromise = new Promise<CategoryFetchOutcome>((resolve) => {
          resolveOutcome = resolve;
        });
        const trackedPromise = rawPromise.finally(() => {
          if (inFlightCategoryFetches.get(cacheKey) === trackedPromise) {
            inFlightCategoryFetches.delete(cacheKey);
          }
        });

        if (inFlightCategoryFetches.size < MAX_IN_FLIGHT_CATEGORY_FETCHES) {
          inFlightCategoryFetches.set(cacheKey, trackedPromise);
        }

        const task: PendingCategoryTask = {
          category: cat,
          cacheKey,
          promise: trackedPromise,
          resolve: (outcome) => {
            if (!task.settled) {
              task.settled = true;
              resolveOutcome(outcome);
            }
          },
          settled: false,
        };

        ownedTasks.push(task);
        categoryPromises.set(cat, trackedPromise);
      }

      if (ownedTasks.length > 0) {
        const abortController = new AbortController();
        let nextIndex = 0;
        let fatalFailure: { kind: 'quota_exceeded' } | { kind: 'network_error'; error: Error } | null = null;

        const makeAbortedOutcome = (cat: AmenityCategory): CategoryFetchOutcome => {
          if (fatalFailure?.kind === 'quota_exceeded') {
            return { status: 'quota_exceeded', category: cat };
          }
          return {
            status: 'network_error',
            category: cat,
            error: fatalFailure?.kind === 'network_error' ? fatalFailure.error : new Error('Upstream request aborted'),
          };
        };

        const runWorker = async (): Promise<void> => {
          while (nextIndex < ownedTasks.length) {
            const task = ownedTasks[nextIndex++];
            if (abortController.signal.aborted) {
              task.resolve(makeAbortedOutcome(task.category));
              continue;
            }

            const cat = task.category;
            const tableATypes = CATEGORY_PLACE_TYPES[cat] as readonly string[];
            const requestBody: Record<string, unknown> = {
              locationRestriction: {
                circle: {
                  center: { latitude: lat, longitude: lon },
                  radius: numRadius,
                },
              },
              maxResultCount: effectiveMaxResults,
              includedTypes: tableATypes,
            };

            try {
              const gRes = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Goog-Api-Key': apiKey,
                  'X-Goog-FieldMask': NEARBY_FIELD_MASK,
                },
                body: JSON.stringify(requestBody),
                signal: abortController.signal,
              });

              if (gRes.status === 429) {
                if (!fatalFailure) {
                  fatalFailure = { kind: 'quota_exceeded' };
                }
                abortController.abort();
                task.resolve({ status: 'quota_exceeded', category: cat });
                continue;
              }

              if (gRes.ok) {
                const gData = await gRes.json();
                const rawPlaces = Array.isArray(gData?.places) ? gData.places : [];
                const fetchedAt = new Date().toISOString();
                const catPlaces: PlaceRecord[] = [];
                for (const p of rawPlaces) {
                  const pLat = p.location?.latitude ?? lat;
                  const pLon = p.location?.longitude ?? lon;
                  const straightLineDist = Math.round(haversineMeters(lat, lon, pLat, pLon));

                  catPlaces.push({
                    id: p.id,
                    name: p.displayName?.text || 'Nearby Place',
                    category: cat,
                    primaryType: p.primaryType,
                    types: p.types || [],
                    formattedAddress: p.formattedAddress,
                    location: [pLon, pLat],
                    straightLineDistanceMeters: straightLineDist,
                    routeDistanceMeters: null,
                    routeDurationMinutes: null,
                    routeUnavailableReason: 'routes_api_unconfigured',
                    source: 'google-places',
                    tier: 'provider',
                    fetchedAt,
                  });
                }
                task.resolve({ status: 'ok', category: cat, places: catPlaces, fetchedAt });
              } else {
                console.warn(`[PLACES-NEW] Category ${cat} returned HTTP ${gRes.status}`);
                task.resolve({ status: 'non_ok', category: cat, httpStatus: gRes.status, places: [] });
              }
            } catch (upstreamErr: unknown) {
              if (abortController.signal.aborted && fatalFailure) {
                task.resolve(makeAbortedOutcome(cat));
              } else {
                const errObj = upstreamErr instanceof Error ? upstreamErr : new Error(String(upstreamErr));
                if (!fatalFailure) {
                  fatalFailure = { kind: 'network_error', error: errObj };
                }
                abortController.abort();
                task.resolve({ status: 'network_error', category: cat, error: errObj });
              }
            }
          }
        };

        const concurrencyLimit = resolveNearbySearchConcurrency(deps.nearbySearchConcurrency);
        const workerCount = Math.min(concurrencyLimit, ownedTasks.length);
        await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

        // Safety net: ensure every owned task is settled so no in-flight entry can leak.
        for (const task of ownedTasks) {
          if (!task.settled) {
            task.resolve(makeAbortedOutcome(task.category));
          }
        }
      }

      const [ownedOutcomes, allMissedOutcomes] = await Promise.all([
        Promise.all(ownedTasks.map((t) => t.promise)),
        Promise.all(missedCategories.map((cat) => categoryPromises.get(cat)!)),
      ]);

      // Persist all owned categories that succeeded (even if another category failed with 429/network error).
      // Never cache non-OK HTTP statuses or failed categories.
      const succeededToPersist: Array<{ cacheKey: string; category: AmenityCategory; places: PlaceRecord[]; fetchedAt: string }> = [];
      for (let i = 0; i < ownedTasks.length; i++) {
        const outcome = ownedOutcomes[i];
        if (outcome.status === 'ok') {
          succeededToPersist.push({
            cacheKey: ownedTasks[i].cacheKey,
            category: outcome.category,
            places: outcome.places,
            fetchedAt: outcome.fetchedAt,
          });
        }
      }
      await persistSucceededCategories(db, tenantId, safeParcelId, numRadius, provider, succeededToPersist);

      // Check for fatal upstream errors across both owned and coalesced outcomes.
      const quotaOutcome = allMissedOutcomes.find((o) => o.status === 'quota_exceeded');
      if (quotaOutcome) {
        const errPayload: NeighborhoodErrorResponse = {
          error: "Google Maps Platform quota exceeded.",
          code: 'provider_quota_exceeded',
          statusCode: 429,
          traceId,
        };
        return res.status(429).json(errPayload);
      }

      const networkOutcome = allMissedOutcomes.find(
        (o): o is Extract<CategoryFetchOutcome, { status: 'network_error' }> => o.status === 'network_error'
      );
      if (networkOutcome) {
        console.error('[PLACES-NEW] Upstream network error:', networkOutcome.error);
        const errPayload: NeighborhoodErrorResponse = {
          error: "Failed to connect to Google Places API (New).",
          code: 'provider_error',
          details: networkOutcome.error.message,
          statusCode: 502,
          traceId,
        };
        return res.status(502).json(errPayload);
      }

      const fetchedByCategory = new Map<AmenityCategory, PlaceRecord[]>();
      for (const outcome of allMissedOutcomes) {
        if (outcome.status === 'ok' || outcome.status === 'non_ok') {
          fetchedByCategory.set(outcome.category, outcome.places);
        }
      }

      const places: PlaceRecord[] = [];
      for (const cat of requestedCategories) {
        const catPlaces = cachedByCategory.get(cat) ?? fetchedByCategory.get(cat) ?? [];
        places.push(...catPlaces.slice(0, effectiveMaxResults));
      }

      res.setHeader('content-type', 'application/json');
      res.setHeader('x-places-cache', cachedByCategory.size > 0 ? 'PARTIAL' : 'MISS');
      res.setHeader('x-places-provider', provider);
      res.setHeader('x-trace-id', traceId);
      return res.json({
        places,
        totalCount: places.length,
        radiusMeters: numRadius,
        center: [lon, lat],
        provider,
        traceId,
      });
    } catch (err: any) {
      console.error('[PLACES-NEW] Unhandled error:', err);
      const errPayload: NeighborhoodErrorResponse = {
        error: safeErrorMessage(err, { status: 500, message: "Internal server error during nearby search." }),
        code: 'provider_error',
        statusCode: 500,
        traceId,
      };
      return res.status(500).json(errPayload);
    }
  });

  // GET /api/places/details/:placeId — Google Places API (New) Place Details with single-place field mask
  app.get('/api/places/details/:placeId', deps.mapsLimiter, async (req: Request, res: Response) => {
    const traceId = (req.headers['x-trace-id'] as string) || `trace_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    try {
      const rawPlaceId = String(req.params.placeId || '').trim();
      if (!rawPlaceId) {
        const errPayload: NeighborhoodErrorResponse = {
          error: "placeId parameter is required.",
          code: 'malformed_response',
          statusCode: 400,
          traceId,
        };
        return res.status(400).json(errPayload);
      }

      const isFixtureMode =
        req.headers['x-places-fixture'] === 'true' ||
        process.env.PLACES_FIXTURE_MODE === 'true';

      if (isFixtureMode) {
        const matched = CAPE_TOWN_RECORDED_PLACES.find(p => p.id === rawPlaceId || p.id === `places/${rawPlaceId}`);
        if (matched) {
          return res.json({
            id: matched.id,
            displayName: matched.displayName,
            formattedAddress: matched.formattedAddress,
            location: matched.location,
            primaryType: matched.primaryType,
            types: matched.types,
            websiteUri: matched.websiteUri,
            rating: matched.rating,
            userRatingCount: matched.userRatingCount,
            source: 'fixture',
            tier: 'provider',
          });
        }
      }

      if (rawPlaceId.startsWith('osm-')) {
        return res.json({
          id: rawPlaceId,
          source: 'osm',
          attribution: 'OpenStreetMap contributors (ODbL)',
          tier: 1,
          note: 'Place details retrieved from OSM Overpass registry.',
        });
      }

      const apiKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
      if (!apiKey || apiKey.includes('YOUR_') || apiKey.trim() === '') {
        const errPayload: NeighborhoodErrorResponse = {
          error: "Google Maps Platform key not configured on server.",
          code: 'provider_unavailable',
          details: 'GOOGLE_MAPS_PLATFORM_KEY environment variable is not set.',
          statusCode: 503,
          traceId,
        };
        return res.status(503).json(errPayload);
      }

      const tenantId = await resolvePlacesTenantId(req, resolveAdminAuth());

      const safePlaceKey = rawPlaceId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const cacheKey = `tenant_${tenantId}_place_details_${safePlaceKey}`;
      const db = deps.getDb();
      if (db) {
        try {
          const snap = await db.collection('placeCache').doc(cacheKey).get();
          if (snap.exists && snap.data()?.expiresAt > Date.now()) {
            res.setHeader('content-type', 'application/json');
            res.setHeader('x-places-cache', 'HIT');
            return res.json(snap.data()?.payload);
          }
        } catch { /* cache read non-blocking */ }
      }

      const encodedId = rawPlaceId.startsWith('places/') ? rawPlaceId.substring(7) : rawPlaceId;
      const gRes = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(encodedId)}`, {
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': DETAILS_FIELD_MASK,
        },
      });

      if (!gRes.ok) {
        const status = gRes.status;
        const errPayload: NeighborhoodErrorResponse = {
          error: `Google Places API returned HTTP ${status}`,
          code: status === 404 ? 'empty_result' : (status === 429 ? 'provider_quota_exceeded' : 'provider_error'),
          statusCode: status,
          traceId,
        };
        return res.status(status).json(errPayload);
      }

      const gData = await gRes.json();
      if (db) {
        try {
          await db.collection('placeCache').doc(cacheKey).set({
            tenantId,
            placeId: rawPlaceId,
            payload: gData,
            expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
            createdAt: FieldValue.serverTimestamp(),
          });
        } catch { /* cache write non-blocking */ }
      }

      res.setHeader('content-type', 'application/json');
      res.setHeader('x-trace-id', traceId);
      return res.json(gData);
    } catch (err: any) {
      console.error('[PLACES-DETAILS] Error:', err);
      const errPayload: NeighborhoodErrorResponse = {
        error: safeErrorMessage(err, { status: 500, message: "Failed to fetch place details." }),
        code: 'provider_error',
        statusCode: 500,
        traceId,
      };
      return res.status(500).json(errPayload);
    }
  });
}
