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
 *   - Tenant-scoped Firestore placeCache with TTL (non-blocking failures)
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
 *   - 2026-11-06: Ported to a clean master branch. Mounting changed from a
 *     Router under a pathless app.use(mapsLimiter, router) to explicit
 *     per-route registration. The pathless mount ran the 100 req/min limiter
 *     on every later request, not just /api/places/*.
 *   - 2026-12-21: Removed x-tenant-id header trust; placeCache keys now bind
 *     strictly to Bearer-verified decoded.tenantId || decoded.uid (or 'default')
 *     and sanitize tenantId before Firestore document ID interpolation.
 *   - 2026-12-21: Replaced sequential category loop in POST /api/places/nearbySearch
 *     with a bounded parallel worker pool (default concurrency 3) and shared
 *     AbortController for fail-fast 429/network error cancellation.
 *
 * AI AGENT NOTES:
 *   - Invariant: Never add requireAuth to these routes — they are intentionally
 *     public (rate-limited only), matching the original inline registration.
 *   - Invariant: preserve [longitude, latitude] EPSG:4326 ordering and Null-Island guard.
 *   - Invariant: Firestore cache read/write failures are non-blocking.
 * ============================================================
 */

import { safeErrorMessage, sendSafeError } from '../http/sendSafeError.ts';
import type { Express, Request, RequestHandler, Response } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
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

export const DEFAULT_NEARBY_SEARCH_CONCURRENCY = 3;

export interface PlacesRouteDependencies {
  getDb: () => import('firebase-admin/firestore').Firestore | null;
  adminApp: {
    auth: () => {
      verifyIdToken: (token: string) => Promise<{ tenantId?: string; uid?: string }>;
    };
  };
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
  adminApp: PlacesRouteDependencies['adminApp'] | null | undefined
): Promise<string> {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split('Bearer ')[1];
    try {
      if (adminApp) {
        const decoded = await adminApp.auth().verifyIdToken(token);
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

export function registerPlacesRoutes(app: Express, deps: PlacesRouteDependencies): void {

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

    try {
      const db = deps.getDb();
      const cacheKey = `nearby_${lat}_${lng}_${radius}_${categories}`;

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

      const locationRestriction = {
        circle: {
          center: { latitude: parseFloat(lat as string), longitude: parseFloat(lng as string) },
          radius: parseFloat(radius as string),
        },
      };

      const body: any = { locationRestriction, maxResultCount: 20 };
      if (categories) {
        body.includedTypes = (categories as string).split(',');
      }

      const response = await fetch(`https://places.googleapis.com/v1/places:searchNearby`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': 'places.id,places.name,places.displayName,places.formattedAddress,places.location,places.primaryType,places.types,places.rating'
        },
        body: JSON.stringify(body)
      });

      const data = await response.json();
      const results = data.places || [];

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

      const tenantId = await resolvePlacesTenantId(req, deps.adminApp);

      const isFixtureMode =
        req.headers['x-places-fixture'] === 'true' ||
        process.env.PLACES_FIXTURE_MODE === 'true';

      const effectiveMaxResults = Math.min(MAX_RESULTS_PER_CATEGORY, Math.max(1, Number(maxResultCount) || 20));

      if (isFixtureMode) {
        const fixturePlaces: PlaceRecord[] = [];
        for (const cat of requestedCategories) {
          const recs = getRecordedPlacesForCategory(cat, [lon, lat], numRadius);
          for (const raw of recs.slice(0, effectiveMaxResults)) {
            const dLat = (raw.location.latitude - lat) * (Math.PI / 180);
            const dLon = (raw.location.longitude - lon) * (Math.PI / 180);
            const a =
              Math.sin(dLat / 2) * Math.sin(dLat / 2) +
              Math.cos(lat * (Math.PI / 180)) * Math.cos(raw.location.latitude * (Math.PI / 180)) *
              Math.sin(dLon / 2) * Math.sin(dLon / 2);
            const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
            const straightLineDist = Math.round(6371008.8 * c);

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

      const catHash = requestedCategories.slice().sort().join(',');
      const safeParcelId = parcelId ? String(parcelId).replace(/[^a-zA-Z0-9_-]/g, '_') : `${lon.toFixed(4)}_${lat.toFixed(4)}`;
      const cacheDocKey = `tenant_${tenantId}_parcel_${safeParcelId}_r${numRadius}_cat_${Buffer.from(catHash).toString('base64').substring(0, 32)}`;

      const db = deps.getDb();
      if (db) {
        try {
          const cachedSnap = await db.collection('placeCache').doc(cacheDocKey).get();
          if (cachedSnap.exists) {
            const data = cachedSnap.data();
            if (data && data.expiresAt > Date.now() && Array.isArray(data.places)) {
              res.setHeader('content-type', 'application/json');
              res.setHeader('x-places-cache', 'HIT');
              res.setHeader('x-trace-id', traceId);
              return res.json({
                places: data.places,
                totalCount: data.places.length,
                radiusMeters: numRadius,
                center: [lon, lat],
                provider: data.provider || 'google-places',
                cached: true,
                fetchedAt: data.fetchedAt,
                traceId,
              });
            }
          }
        } catch {
          // Cache read failure is non-blocking
        }
      }

      const apiKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
      const places: PlaceRecord[] = [];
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

      type CategoryBatchFatalError =
        | { kind: 'quota_exceeded' }
        | { kind: 'network_error'; error: unknown };

      const abortController = new AbortController();
      const categoryResults: PlaceRecord[][] = Array.from({ length: requestedCategories.length }, () => []);
      const batchState: { nextIndex: number; fatalError: CategoryBatchFatalError | null } = {
        nextIndex: 0,
        fatalError: null,
      };
      const concurrencyLimit = resolveNearbySearchConcurrency(deps.nearbySearchConcurrency);
      const workerCount = Math.min(concurrencyLimit, requestedCategories.length);

      const runCategoryWorker = async (): Promise<void> => {
        while (!abortController.signal.aborted && batchState.fatalError === null) {
          const idx = batchState.nextIndex++;
          if (idx >= requestedCategories.length) {
            return;
          }

          const cat = requestedCategories[idx];
          const tableATypes = CATEGORY_PLACE_TYPES[cat] as readonly string[];
          const body: Record<string, unknown> = {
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
              body: JSON.stringify(body),
              signal: abortController.signal,
            });

            if (gRes.status === 429) {
              if (batchState.fatalError === null) {
                batchState.fatalError = { kind: 'quota_exceeded' };
              }
              abortController.abort();
              return;
            }

            if (abortController.signal.aborted || batchState.fatalError !== null) {
              return;
            }

            if (gRes.ok) {
              const gData = await gRes.json();
              if (abortController.signal.aborted || batchState.fatalError !== null) {
                return;
              }
              const rawPlaces = gData.places || [];
              const catPlaces: PlaceRecord[] = [];
              for (const p of rawPlaces) {
                const pLat = p.location?.latitude ?? lat;
                const pLon = p.location?.longitude ?? lon;

                const dLat = (pLat - lat) * (Math.PI / 180);
                const dLon = (pLon - lon) * (Math.PI / 180);
                const a =
                  Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                  Math.cos(lat * (Math.PI / 180)) * Math.cos(pLat * (Math.PI / 180)) *
                  Math.sin(dLon / 2) * Math.sin(dLon / 2);
                const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
                const straightLineDist = Math.round(6371008.8 * c);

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
                  fetchedAt: new Date().toISOString(),
                });
              }
              categoryResults[idx] = catPlaces;
            } else {
              console.warn(`[PLACES-NEW] Category ${cat} returned HTTP ${gRes.status}`);
            }
          } catch (err: unknown) {
            if (batchState.fatalError !== null && abortController.signal.aborted) {
              return;
            }
            if (batchState.fatalError === null) {
              batchState.fatalError = { kind: 'network_error', error: err };
            }
            abortController.abort();
            return;
          }
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runCategoryWorker()));

      if (batchState.fatalError?.kind === 'quota_exceeded') {
        const errPayload: NeighborhoodErrorResponse = {
          error: "Google Maps Platform quota exceeded.",
          code: 'provider_quota_exceeded',
          statusCode: 429,
          traceId,
        };
        return res.status(429).json(errPayload);
      }

      if (batchState.fatalError?.kind === 'network_error') {
        const upstreamErr: any = batchState.fatalError.error;
        console.error('[PLACES-NEW] Upstream network error:', upstreamErr);
        const errPayload: NeighborhoodErrorResponse = {
          error: "Failed to connect to Google Places API (New).",
          code: 'provider_error',
          details: upstreamErr?.message,
          statusCode: 502,
          traceId,
        };
        return res.status(502).json(errPayload);
      }

      for (const catPlaces of categoryResults) {
        places.push(...catPlaces);
      }

      if (db && places.length > 0) {
        try {
          await db.collection('placeCache').doc(cacheDocKey).set({
            tenantId,
            parcelId: safeParcelId,
            radiusMeters: numRadius,
            categories: requestedCategories,
            places,
            provider,
            fetchedAt: new Date().toISOString(),
            expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
            createdAt: FieldValue.serverTimestamp(),
          });
        } catch (cacheWriteErr) {
          console.warn("[CACHE] placeCache write skipped:", cacheWriteErr);
        }
      }

      res.setHeader('content-type', 'application/json');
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

      const tenantId = await resolvePlacesTenantId(req, deps.adminApp);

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
