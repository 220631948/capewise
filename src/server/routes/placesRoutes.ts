/**
 * ============================================================
 * FILE: src/server/routes/placesRoutes.ts
 * PURPOSE:
 *   Express API route handlers for Google Places Platform proxies,
 *   including nearby search, place details, and fixture fallback.
 *   Provides tenant-scoped Firestore caching and EPSG:4326 validation.
 *
 * RESPONSIBILITIES:
 *   - GET /api/places/nearby: Legacy nearby search proxy with 24h caching
 *   - POST /api/places/nearbySearch: Google Places API (New) with strict radius allowlist,
 *     budget limiter, Haversine distance computation, and fixture mode
 *   - GET /api/places/details/:placeId: Place details lookup with field masking,
 *     OSM identifier support, and tenant-scoped caching
 *
 * ARCHITECTURE ROLE:
 *   Extracted modular route handler from server.ts composition root.
 *   Shields browser clients from direct Google Maps Platform credentials.
 *   Mounted via createPlacesRouter() in server.ts.
 *
 * KEY ELEMENTS:
 *   - createPlacesRouter(deps): Router factory
 *   - PlacesRouterDeps: Dependency injection interface (getDb, adminApp, mapsLimiter)
 *
 * DEPENDENCIES:
 *   - express (Router, Request, Response, RequestHandler)
 *   - firebase-admin/firestore (FieldValue)
 *   - ../../services/neighborhood/categoryMap.ts
 *   - ../../services/neighborhood/fixtures.ts
 *   - ../../types/neighborhood.ts
 *
 * DATA FLOW:
 *   Input: Express HTTP request with EPSG:4326 coords, radius, categories or placeId
 *   Output: Structured GeoJSON / JSON place records or NeighborhoodErrorResponse
 *
 * CHANGE NOTES:
 *   - Behavior-preserving extraction from server.ts (L2213-L2771).
 *   - Reuses surveyRoutes.ts router factory pattern.
 *   - Invariant: Rejects Null-Island [0,0] and out-of-bounds coordinates.
 *
 * AI AGENT NOTES:
 *   - Invariant: EPSG:4326 [longitude, latitude] coordinate ordering.
 *   - Guardrail: Never expose raw GOOGLE_MAPS_PLATFORM_KEY to the client.
 * ============================================================
 */

import {Request, RequestHandler, Response, Router} from 'express';
import {FieldValue} from 'firebase-admin/firestore';
import {
    ALLOWED_RADII,
    type AmenityCategory,
    CATEGORY_PLACE_TYPES,
    DETAILS_FIELD_MASK,
    isAllowedRadius,
    MAX_CATEGORY_REQUEST_BUDGET,
    MAX_RESULTS_PER_CATEGORY,
    NEARBY_FIELD_MASK,
} from '../../services/neighborhood/categoryMap.ts';
import {CAPE_TOWN_RECORDED_PLACES, getRecordedPlacesForCategory,} from '../../services/neighborhood/fixtures.ts';
import type {NeighborhoodErrorResponse, PlaceRecord} from '../../types/neighborhood.ts';

export interface PlacesRouterDeps {
    getDb: () => any;
    adminApp?: any;
    mapsLimiter?: RequestHandler;
}

export function createPlacesRouter(deps: PlacesRouterDeps): Router {
    const router = Router();
    const {getDb, adminApp, mapsLimiter} = deps;
    const limiterMiddleware: RequestHandler[] = mapsLimiter ? [mapsLimiter] : [];

    // ---------------------------------------------------------------------------
    // GET /api/places/nearby — Legacy Google Places nearby proxy with cache
    // ---------------------------------------------------------------------------
    router.get('/api/places/nearby', ...limiterMiddleware, async (req: Request, res: Response) => {
        const {lat, lng, radius = '1000', categories} = req.query;
        const apiKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
        if (!apiKey || apiKey.includes('YOUR_') || apiKey.trim() === '') {
            return res.json([]);
        }

        const parsedLat = parseFloat(lat as string);
        const parsedLng = parseFloat(lng as string);

        if (isNaN(parsedLat) || isNaN(parsedLng)) {
            return res.status(400).json({error: "Valid coordinate lat and lng query parameters are required"});
        }

        if ((Math.abs(parsedLat) < 0.0001 && Math.abs(parsedLng) < 0.0001) || Math.abs(parsedLat) > 90 || Math.abs(parsedLng) > 180) {
            return res.status(400).json({error: "EPSG:4326 geographic threshold failure: Null-Island [0,0] or out-of-range coordinates rejected"});
        }

        try {
            const db = getDb();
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

            // Prepare request to Search Nearby (New)
            const locationRestriction = {
                circle: {
                    center: {latitude: parseFloat(lat as string), longitude: parseFloat(lng as string)},
                    radius: parseFloat(radius as string)
                }
            };

            const body: any = {locationRestriction, maxResultCount: 20};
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
                const dbCurrent = getDb();
                if (dbCurrent) {
                    await dbCurrent.collection('placeCache').doc(cacheKey).set({
                        results,
                        expiresAt: Date.now() + 24 * 60 * 60 * 1000, // 24h
                        createdAt: FieldValue.serverTimestamp()
                    });
                }
            } catch (cacheErr) {
                console.warn("[CACHE] Firestore write failed for placeCache:", cacheErr);
            }

            res.json(results);
        } catch (err: any) {
            console.error("NEARBY_SEARCH_ERROR", err);
            res.status(500).json({error: err.message});
        }
    });

    // ---------------------------------------------------------------------------
    // NEIGHBORHOOD PROFILE & AMENITY INTELLIGENCE (Places API New Proxy)
    // ---------------------------------------------------------------------------

    // POST /api/places/nearbySearch — Google Places API (New) with strict radius allowlist, budget limiter, and fixture mode
    router.post('/api/places/nearbySearch', ...limiterMiddleware, async (req: Request, res: Response) => {
        const traceId = (req.headers['x-trace-id'] as string) || `trace_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
        try {
            const {
                center,
                parcelId,
                radiusMeters = 1500,
                categories,
                maxResultCount = 20,
            } = req.body;

            // Extract coordinates: expected center [lon, lat] in EPSG:4326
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

            // Radius allowlist validation: {800, 1500, 3000} only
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

            // Categories validation & budget check (<=9 categories per profile generation)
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

            // Resolve tenant and auth context
            let tenantId = 'default';
            const authHeader = req.headers.authorization;
            if (authHeader && authHeader.startsWith('Bearer ')) {
                const token = authHeader.split('Bearer ')[1];
                try {
                    if (adminApp) {
                        const decoded = await adminApp.auth().verifyIdToken(token);
                        tenantId = decoded.tenantId || decoded.uid || 'default';
                    }
                } catch {
                    // Token verification non-fatal for local dev
                }
            }
            if (req.headers['x-tenant-id']) {
                tenantId = String(req.headers['x-tenant-id']).trim() || tenantId;
            }

            // Fixture mode check (header or environment variable)
            const isFixtureMode =
                req.headers['x-places-fixture'] === 'true' ||
                process.env.PLACES_FIXTURE_MODE === 'true';

            const effectiveMaxResults = Math.min(MAX_RESULTS_PER_CATEGORY, Math.max(1, Number(maxResultCount) || 20));

            if (isFixtureMode) {
                // Return recorded Cape Town POI fixtures
                const fixturePlaces: PlaceRecord[] = [];
                for (const cat of requestedCategories) {
                    const recs = getRecordedPlacesForCategory(cat, [lon, lat], numRadius);
                    for (const raw of recs.slice(0, effectiveMaxResults)) {
                        // Geodesic distance (Haversine)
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

            // Tenant-scoped Firestore cache check
            const catHash = requestedCategories.slice().sort().join(',');
            const safeParcelId = parcelId ? String(parcelId).replace(/[^a-zA-Z0-9_-]/g, '_') : `${lon.toFixed(4)}_${lat.toFixed(4)}`;
            const cacheDocKey = `tenant_${tenantId}_parcel_${safeParcelId}_r${numRadius}_cat_${Buffer.from(catHash).toString('base64').substring(0, 32)}`;

            const db = getDb();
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
                // Upstream provider unconfigured -> return structured 503 per contract
                const errPayload: NeighborhoodErrorResponse = {
                    error: "Google Maps Platform key not configured on server. Provider unavailable.",
                    code: 'provider_unavailable',
                    details: 'GOOGLE_MAPS_PLATFORM_KEY environment variable is not set or placeholder.',
                    statusCode: 503,
                    traceId,
                };
                return res.status(503).json(errPayload);
            }

            // Execute Places API (New) Nearby Search per requested category
            try {
                for (const cat of requestedCategories) {
                    const tableATypes = CATEGORY_PLACE_TYPES[cat] as readonly string[];
                    const body: Record<string, unknown> = {
                        locationRestriction: {
                            circle: {
                                center: {latitude: lat, longitude: lon},
                                radius: numRadius,
                            },
                        },
                        maxResultCount: effectiveMaxResults,
                        includedTypes: tableATypes,
                    };

                    const gRes = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'X-Goog-Api-Key': apiKey,
                            'X-Goog-FieldMask': NEARBY_FIELD_MASK,
                        },
                        body: JSON.stringify(body),
                    });

                    if (gRes.status === 429) {
                        const errPayload: NeighborhoodErrorResponse = {
                            error: "Google Maps Platform quota exceeded.",
                            code: 'provider_quota_exceeded',
                            statusCode: 429,
                            traceId,
                        };
                        return res.status(429).json(errPayload);
                    }

                    if (gRes.ok) {
                        const gData = await gRes.json();
                        const rawPlaces = gData.places || [];
                        for (const p of rawPlaces) {
                            const pLat = p.location?.latitude ?? lat;
                            const pLon = p.location?.longitude ?? lon;

                            // Haversine straight-line distance
                            const dLat = (pLat - lat) * (Math.PI / 180);
                            const dLon = (pLon - lon) * (Math.PI / 180);
                            const a =
                                Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                                Math.cos(lat * (Math.PI / 180)) * Math.cos(pLat * (Math.PI / 180)) *
                                Math.sin(dLon / 2) * Math.sin(dLon / 2);
                            const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
                            const straightLineDist = Math.round(6371008.8 * c);

                            places.push({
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
                    } else {
                        console.warn(`[PLACES-NEW] Category ${cat} returned HTTP ${gRes.status}`);
                    }
                }
            } catch (upstreamErr: any) {
                console.error('[PLACES-NEW] Upstream network error:', upstreamErr);
                const errPayload: NeighborhoodErrorResponse = {
                    error: "Failed to connect to Google Places API (New).",
                    code: 'provider_error',
                    details: upstreamErr.message,
                    statusCode: 502,
                    traceId,
                };
                return res.status(502).json(errPayload);
            }

            // Persist to tenant-scoped Firestore cache (30-day TTL)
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
                        expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000, // 30 days per Google Maps Platform Terms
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
                error: err.message || "Internal server error during nearby search.",
                code: 'provider_error',
                statusCode: 500,
                traceId,
            };
            return res.status(500).json(errPayload);
        }
    });

    // ---------------------------------------------------------------------------
    // GET /api/places/details/:placeId — Google Places API (New) Place Details with single-place field mask
    // ---------------------------------------------------------------------------
    router.get('/api/places/details/:placeId', ...limiterMiddleware, async (req: Request, res: Response) => {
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

            // Check fixture mode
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

            // OSM place ID handling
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

            // Resolve tenant context
            let tenantId = 'default';
            const authHeader = req.headers.authorization;
            if (authHeader && authHeader.startsWith('Bearer ')) {
                const token = authHeader.split('Bearer ')[1];
                try {
                    if (adminApp) {
                        const decoded = await adminApp.auth().verifyIdToken(token);
                        tenantId = decoded.tenantId || decoded.uid || 'default';
                    }
                } catch { /* token verify non-fatal */
                }
            }
            if (req.headers['x-tenant-id']) {
                tenantId = String(req.headers['x-tenant-id']).trim() || tenantId;
            }

            // Tenant-scoped Place Details Cache
            const safePlaceKey = rawPlaceId.replace(/[^a-zA-Z0-9_-]/g, '_');
            const cacheKey = `tenant_${tenantId}_place_details_${safePlaceKey}`;
            const db = getDb();
            if (db) {
                try {
                    const snap = await db.collection('placeCache').doc(cacheKey).get();
                    if (snap.exists && snap.data()?.expiresAt > Date.now()) {
                        res.setHeader('content-type', 'application/json');
                        res.setHeader('x-places-cache', 'HIT');
                        return res.json(snap.data()?.payload);
                    }
                } catch { /* cache read non-blocking */
                }
            }

            // Call Google Places API (New) Place Details with single-place field mask (no 'places.' prefix)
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
                        expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000, // 30d per Google ToS
                        createdAt: FieldValue.serverTimestamp(),
                    });
                } catch { /* cache write non-blocking */
                }
            }

            res.setHeader('content-type', 'application/json');
            res.setHeader('x-trace-id', traceId);
            return res.json(gData);
        } catch (err: any) {
            console.error('[PLACES-DETAILS] Error:', err);
            const errPayload: NeighborhoodErrorResponse = {
                error: err.message || "Failed to fetch place details.",
                code: 'provider_error',
                statusCode: 500,
                traceId,
            };
            return res.status(500).json(errPayload);
        }
    });

    return router;
}
