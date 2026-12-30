/**
 * ============================================================
 * FILE: src/server/routes/placesRoutes.ts
 * PURPOSE:
 *   Express API routes for open-data nearby amenity and place detail lookups:
 *   GET /api/places/nearby, POST /api/places/nearbySearch and
 *   GET /api/places/details/:placeId. Powered by OpenStreetMap Overpass
 *   (multi-mirror rotation, bounded timeouts, rate-limit guards) with zero
 *   Firestore placeCache persistence.
 *
 * RESPONSIBILITIES:
 *   - Serve open-data POI nearby search and place details via OpenStreetMap Overpass
 *   - Enforce EPSG:4326 [longitude, latitude] ordering and Null-Island rejection
 *   - Apply radius allowlist ({800, 1500, 3000}) and category request budget
 *   - Bounded in-flight request coalescing to avoid duplicate upstream Overpass load
 *   - Fixture mode (x-places-fixture / PLACES_FIXTURE_MODE) for recorded Cape Town POIs
 *   - Emit OpenStreetMap ODbL attribution and coverage caveats
 *   - Structured NeighborhoodErrorResponse contracts with traceId
 *
 * ARCHITECTURE ROLE:
 *   Backend boundary for place/amenity intelligence. Registered by
 *   registerPlacesRoutes() at the original server.ts position with the rate
 *   limiter applied per route. Authentication is optional/non-fatal (matching
 *   original public contract) and zero Google Places payloads are cached in Firestore.
 *
 * KEY ELEMENTS:
 *   - registerPlacesRoutes(app, deps): registers the three routes in place
 *   - PlacesRouteDependencies: getDb + adminAuth + mapsLimiter injected from startServer scope
 *   - Shared constants imported from src/services/neighborhood/{categoryMap,fixtures}
 *
 * DEPENDENCIES:
 *   - express (Express, Request, RequestHandler, Response)
 *   - ../services/osmPlacesService.ts (OpenStreetMap Overpass multi-mirror client)
 *   - ../../services/neighborhood/categoryMap.ts (categories, radii, budgets, caveats)
 *   - ../../services/neighborhood/fixtures.ts (CAPE_TOWN_RECORDED_PLACES, getRecordedPlacesForCategory)
 *   - ../../types/neighborhood.ts (PlaceRecord, NeighborhoodErrorResponse)
 *
 * DATA FLOW:
 *   Input: HTTP query/body with EPSG:4326 coords
 *   Output: PlaceRecord[] or structured NeighborhoodErrorResponse JSON with ODbL attribution
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Migrated searchNearbyPlacesForEnrichment (used by
 *     propertyEnrichmentRoutes.ts) to OpenStreetMap Overpass open-data lookups
 *     with zero Google Places API calls and zero Firestore placeCache persistence.
 *   - 2026-12-28: Replaced all Google Places API calls with OpenStreetMap Overpass
 *     open-data lookups and removed all Firestore `placeCache` read/write logic for
 *     Google Maps Platform Terms of Service compliance.
 *   - 2026-11-06: Mounted per-route with mapsLimiter so rate limiting stays scoped.
 *
 * AI AGENT NOTES:
 *   - Invariant: Never add requireAuth to these routes — they are intentionally
 *     public (rate-limited only), matching the original inline registration.
 *   - Invariant: Preserve [longitude, latitude] EPSG:4326 ordering and Null-Island guard.
 *   - Invariant: Never read from or write to Firestore `placeCache` or call Google Places.
 * ============================================================
 */

import { safeErrorMessage, sendSafeError } from '../http/sendSafeError.ts';
import type { Express, Request, RequestHandler, Response } from 'express';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import {
  CATEGORY_PLACE_TYPES,
  CATEGORY_COVERAGE_CAVEATS,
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
import {
  OSM_ATTRIBUTION,
  OsmRateLimitError,
  OsmUpstreamError,
  fetchOsmPlaceDetails,
  queryOsmNearbyCompat,
  queryOsmNearbyPlaces,
} from '../services/osmPlacesService.ts';

export const DEFAULT_NEARBY_SEARCH_CONCURRENCY = 3;
const MAX_IN_FLIGHT_SEARCHES = 1000;

export interface PlacesRouteDependencies {
  getDb: () => Firestore | null;
  getAdminAuth?: () => Auth | null;
  adminAuth?: Auth | null;
  /** Applied per route to preserve the original one-route middleware scope. */
  mapsLimiter: RequestHandler;
  /** Optional concurrency cap retained for backwards signature compatibility. */
  nearbySearchConcurrency?: number;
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

function buildInFlightKey(
  lon: number,
  lat: number,
  radiusMeters: number,
  categories: readonly AmenityCategory[],
  maxResults: number
): string {
  const sortedCats = [...categories].sort().join(',');
  return `${lon.toFixed(4)}_${lat.toFixed(4)}_r${radiusMeters}_m${maxResults}_${sortedCats}`;
}

function mapCategoryQueryParam(rawCategories: unknown): AmenityCategory[] | undefined {
  if (typeof rawCategories !== 'string' || !rawCategories.trim()) return undefined;
  const parts = rawCategories
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is AmenityCategory => s in CATEGORY_PLACE_TYPES);
  return parts.length > 0 ? parts : undefined;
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
 * Reusable server-side nearby POI lookup backed by CapeWise's OpenStreetMap
 * Overpass open-data client and optional fixture mode (zero Google Places API
 * calls and zero Firestore placeCache persistence).
 * Returns an explicit unavailable verdict (never fabricated counts) when the
 * upstream open-data provider fails or times out.
 */
export async function searchNearbyPlacesForEnrichment(
  options: NearbyPlacesEnrichmentOptions
): Promise<NearbyPlacesEnrichmentResult> {
  const {
    lat,
    lng,
    radiusMeters = 1500,
    categories,
    maxResultCount = 20,
    timeoutMs = DEFAULT_ENRICHMENT_PLACES_TIMEOUT_MS,
  } = options;

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    return {
      status: 'unavailable',
      places: [],
      nearbyPoiCount: null,
      provider: 'none',
      cached: false,
      reason: 'EPSG:4326 geographic threshold failure: Null-Island [0,0] or out-of-range coordinates rejected.',
    };
  }

  const numRadius = isAllowedRadius(radiusMeters) ? radiusMeters : 1500;
  const requestedCategories: AmenityCategory[] =
    Array.isArray(categories) && categories.length > 0
      ? categories.filter((c): c is AmenityCategory => c in CATEGORY_PLACE_TYPES)
      : (Object.keys(CATEGORY_PLACE_TYPES) as AmenityCategory[]);
  const uniqueCategories = Array.from(new Set(requestedCategories)).slice(0, MAX_CATEGORY_REQUEST_BUDGET);
  const effectiveMaxResults = Math.min(MAX_RESULTS_PER_CATEGORY, Math.max(1, maxResultCount));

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

  try {
    const places = await queryOsmNearbyPlaces(lng, lat, numRadius, {
      categories: uniqueCategories,
      maxResultsPerCategory: effectiveMaxResults,
      timeoutMs,
    });
    const uniqueIds = new Set(places.map((p) => p.id));
    const latestFetchedAt = places.reduce<string | undefined>(
      (latest, p) => (!latest || (p.fetchedAt && p.fetchedAt > latest) ? p.fetchedAt : latest),
      undefined
    );

    return {
      status: 'available',
      places,
      nearbyPoiCount: uniqueIds.size,
      provider: 'osm',
      cached: false,
      fetchedAt: latestFetchedAt ?? new Date().toISOString(),
    };
  } catch (err: unknown) {
    if (err instanceof OsmRateLimitError) {
      return {
        status: 'unavailable',
        places: [],
        nearbyPoiCount: null,
        provider: 'none',
        cached: false,
        reason: 'OpenStreetMap Overpass rate limit exceeded.',
      };
    }
    if (err instanceof OsmUpstreamError) {
      return {
        status: 'unavailable',
        places: [],
        nearbyPoiCount: null,
        provider: 'none',
        cached: false,
        reason: err.message || 'OpenStreetMap Overpass upstream error.',
      };
    }
    return {
      status: 'unavailable',
      places: [],
      nearbyPoiCount: null,
      provider: 'none',
      cached: false,
      reason: err instanceof Error ? err.message : 'Failed to connect to OpenStreetMap Overpass.',
    };
  }
}

export function registerPlacesRoutes(app: Express, deps: PlacesRouteDependencies): void {
  const inFlightSearches = new Map<string, Promise<PlaceRecord[]>>();

  // ---------------------------------------------------------------------------
  // GET /api/places/nearby — OpenStreetMap Overpass nearby POI lookup
  // ---------------------------------------------------------------------------
  app.get('/api/places/nearby', deps.mapsLimiter, async (req: Request, res: Response) => {
    const { lat, lng, radius = '1000', categories } = req.query;

    const parsedLat = parseFloat(lat as string);
    const parsedLng = parseFloat(lng as string);

    if (isNaN(parsedLat) || isNaN(parsedLng)) {
      return res.status(400).json({ error: 'Valid coordinate lat and lng query parameters are required' });
    }

    if (
      (Math.abs(parsedLat) < 0.0001 && Math.abs(parsedLng) < 0.0001) ||
      Math.abs(parsedLat) > 90 ||
      Math.abs(parsedLng) > 180
    ) {
      return res.status(400).json({
        error: 'EPSG:4326 geographic threshold failure: Null-Island [0,0] or out-of-range coordinates rejected',
      });
    }

    const parsedRadius = Math.min(Math.max(parseFloat(radius as string) || 1000, 100), 5000);
    const isFixtureMode =
      req.headers['x-places-fixture'] === 'true' ||
      process.env.PLACES_FIXTURE_MODE === 'true';

    if (isFixtureMode) {
      res.setHeader('x-places-provider', 'fixture');
      return res.json(
        CAPE_TOWN_RECORDED_PLACES.slice(0, 10).map((p) => ({
          id: p.id,
          name: p.displayName.text,
          displayName: p.displayName,
          formattedAddress: p.formattedAddress,
          primaryType: p.primaryType,
          types: p.types,
          location: p.location,
          distanceMeters: Math.round(
            haversineMeters(parsedLat, parsedLng, p.location.latitude, p.location.longitude)
          ),
          source: 'fixture',
          attribution: OSM_ATTRIBUTION,
        }))
      );
    }

    try {
      const requestedCategories = mapCategoryQueryParam(categories);
      const results = await queryOsmNearbyCompat(parsedLng, parsedLat, parsedRadius, {
        categories: requestedCategories,
      });

      res.setHeader('x-places-provider', 'osm');
      res.setHeader('x-data-attribution', OSM_ATTRIBUTION);
      return res.json(results);
    } catch (err: unknown) {
      if (err instanceof OsmRateLimitError) {
        return res.status(429).json({
          error: 'OpenStreetMap Overpass rate limit exceeded. Please retry shortly.',
          code: 'provider_quota_exceeded',
        });
      }
      console.error('NEARBY_SEARCH_ERROR', err);
      sendSafeError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // NEIGHBORHOOD PROFILE & AMENITY INTELLIGENCE (OpenStreetMap Overpass)
  // ---------------------------------------------------------------------------

  // POST /api/places/nearbySearch — Open-data Overpass POI search with radius allowlist, budget limiter, and fixture mode
  app.post('/api/places/nearbySearch', deps.mapsLimiter, async (req: Request, res: Response) => {
    const traceId =
      (req.headers['x-trace-id'] as string) ||
      `trace_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    try {
      const {
        center,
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
          error: 'Missing or invalid center coordinates. Expected EPSG:4326 center [longitude, latitude].',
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
          error: 'SpatialThresholdFailure: Null-Island [0,0] coordinates strictly rejected.',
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

      const requestedCategories: AmenityCategory[] =
        Array.isArray(categories) && categories.length > 0
          ? categories.filter(
              (c: unknown): c is AmenityCategory => typeof c === 'string' && c in CATEGORY_PLACE_TYPES
            )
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

      const isFixtureMode =
        req.headers['x-places-fixture'] === 'true' ||
        process.env.PLACES_FIXTURE_MODE === 'true';

      const effectiveMaxResults = Math.min(
        MAX_RESULTS_PER_CATEGORY,
        Math.max(1, Number(maxResultCount) || 20)
      );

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
          attribution: OSM_ATTRIBUTION,
          coverageNotes: CATEGORY_COVERAGE_CAVEATS,
          traceId,
        });
      }

      const uniqueCategories = Array.from(new Set(requestedCategories));
      const inFlightKey = buildInFlightKey(lon, lat, numRadius, uniqueCategories, effectiveMaxResults);

      let searchPromise = inFlightSearches.get(inFlightKey);
      if (!searchPromise) {
        const created = queryOsmNearbyPlaces(lon, lat, numRadius, {
          categories: uniqueCategories,
          maxResultsPerCategory: effectiveMaxResults,
        }).finally(() => {
          if (inFlightSearches.get(inFlightKey) === created) {
            inFlightSearches.delete(inFlightKey);
          }
        });
        if (inFlightSearches.size < MAX_IN_FLIGHT_SEARCHES) {
          inFlightSearches.set(inFlightKey, created);
        }
        searchPromise = created;
      }

      const places = await searchPromise;

      res.setHeader('content-type', 'application/json');
      res.setHeader('x-places-provider', 'osm');
      res.setHeader('x-data-attribution', OSM_ATTRIBUTION);
      res.setHeader('x-trace-id', traceId);
      return res.json({
        places,
        totalCount: places.length,
        radiusMeters: numRadius,
        center: [lon, lat],
        provider: 'osm',
        attribution: OSM_ATTRIBUTION,
        coverageNotes: CATEGORY_COVERAGE_CAVEATS,
        traceId,
      });
    } catch (err: unknown) {
      if (err instanceof OsmRateLimitError) {
        const errPayload: NeighborhoodErrorResponse = {
          error: 'OpenStreetMap Overpass rate limit exceeded.',
          code: 'provider_quota_exceeded',
          statusCode: 429,
          traceId,
        };
        return res.status(429).json(errPayload);
      }

      if (err instanceof OsmUpstreamError || err instanceof Error) {
        console.error('[PLACES-OSM] Upstream error:', err);
        const errPayload: NeighborhoodErrorResponse = {
          error: 'Failed to retrieve open-data places from OpenStreetMap Overpass.',
          code: 'provider_error',
          details: err.message,
          statusCode: 502,
          traceId,
        };
        return res.status(502).json(errPayload);
      }

      console.error('[PLACES-OSM] Unhandled error:', err);
      const errPayload: NeighborhoodErrorResponse = {
        error: safeErrorMessage(err, { status: 500, message: 'Internal server error during nearby search.' }),
        code: 'provider_error',
        statusCode: 500,
        traceId,
      };
      return res.status(500).json(errPayload);
    }
  });

  // GET /api/places/details/:placeId — OpenStreetMap Overpass place details
  app.get('/api/places/details/:placeId', deps.mapsLimiter, async (req: Request, res: Response) => {
    const traceId =
      (req.headers['x-trace-id'] as string) ||
      `trace_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    try {
      const rawPlaceId = String(req.params.placeId || '').trim();
      if (!rawPlaceId) {
        const errPayload: NeighborhoodErrorResponse = {
          error: 'placeId parameter is required.',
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
        const matched = CAPE_TOWN_RECORDED_PLACES.find(
          (p) => p.id === rawPlaceId || p.id === `places/${rawPlaceId}`
        );
        if (matched) {
          return res.json({
            id: matched.id,
            displayName: matched.displayName,
            formattedAddress: matched.formattedAddress,
            location: matched.location,
            primaryType: matched.primaryType,
            types: matched.types,
            websiteUri: matched.websiteUri,
            source: 'fixture',
            tier: 'provider',
            attribution: OSM_ATTRIBUTION,
          });
        }
      }

      const details = await fetchOsmPlaceDetails(rawPlaceId);
      if (!details) {
        const errPayload: NeighborhoodErrorResponse = {
          error: 'Place details not found in OpenStreetMap open-data registry.',
          code: 'empty_result',
          statusCode: 404,
          traceId,
        };
        return res.status(404).json(errPayload);
      }

      res.setHeader('content-type', 'application/json');
      res.setHeader('x-places-provider', 'osm');
      res.setHeader('x-data-attribution', OSM_ATTRIBUTION);
      res.setHeader('x-trace-id', traceId);
      return res.json(details);
    } catch (err: unknown) {
      if (err instanceof OsmRateLimitError) {
        const errPayload: NeighborhoodErrorResponse = {
          error: 'OpenStreetMap Overpass rate limit exceeded.',
          code: 'provider_quota_exceeded',
          statusCode: 429,
          traceId,
        };
        return res.status(429).json(errPayload);
      }
      console.error('[PLACES-DETAILS] Error:', err);
      const errPayload: NeighborhoodErrorResponse = {
        error: safeErrorMessage(err, { status: 500, message: 'Failed to fetch place details.' }),
        code: 'provider_error',
        statusCode: 502,
        traceId,
      };
      return res.status(502).json(errPayload);
    }
  });
}
