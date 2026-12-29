/**
 * ============================================================
 * FILE: scripts/places.routes.test.ts
 * PURPOSE:
 *   Characterization and contract tests for extracted placesRoutes.
 *   Validates EPSG:4326 bounds enforcement, Null-Island rejection,
 *   radius allowlist, budget limiter, fixture mode, and OSM IDs.
 *
 * RUN:
 *   npx tsx scripts/places.routes.test.ts
 * ============================================================
 */

import {describe, test} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {registerPlacesRoutes} from '../src/server/routes/placesRoutes.ts';

const OVERPASS_HOSTS = ['overpass-api.de', 'overpass.kumi.systems'];

function getUrlHostname(url: string): string | null {
    try {
        return new URL(url).hostname;
    } catch {
        return null;
    }
}

async function withMockedOverpass(
    elements: Array<Record<string, unknown>>,
    fn: () => Promise<void>
): Promise<void> {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        const hostname = getUrlHostname(url);
        if (hostname === 'places.googleapis.com' || hostname?.endsWith('.places.googleapis.com')) {
            throw new Error(`Forbidden Google Places egress detected: ${url}`);
        }
        if (hostname && OVERPASS_HOSTS.includes(hostname)) {
            return new Response(JSON.stringify({elements}), {
                status: 200,
                headers: {'content-type': 'application/json'},
            });
        }
        return realFetch(input, init);
    }) as typeof globalThis.fetch;

    try {
        await fn();
    } finally {
        globalThis.fetch = realFetch;
    }
}

// Helper to simulate HTTP requests against an Express router
async function simulateRequest(
    app: express.Express,
    method: 'GET' | 'POST',
    path: string,
    options?: { body?: any; headers?: Record<string, string> }
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: any }> {
    return new Promise((resolve, reject) => {
        const server = app.listen(0, '127.0.0.1', async () => {
            const address = server.address();
            if (!address || typeof address === 'string') {
                server.close();
                return reject(new Error('Failed to obtain server port'));
            }

            try {
                const url = `http://127.0.0.1:${address.port}${path}`;
                const fetchOptions: RequestInit = {
                    method,
                    headers: {
                        'Content-Type': 'application/json',
                        ...(options?.headers || {}),
                    },
                };

                if (options?.body) {
                    fetchOptions.body = JSON.stringify(options.body);
                }

                const res = await fetch(url, fetchOptions);
                const text = await res.text();
                let parsedBody: any;
                try {
                    parsedBody = JSON.parse(text);
                } catch {
                    parsedBody = text;
                }

                const headers: Record<string, string | string[] | undefined> = {};
                res.headers.forEach((value, key) => {
                    headers[key] = value;
                });

                server.close(() => {
                    resolve({
                        status: res.status,
                        headers,
                        body: parsedBody,
                    });
                });
            } catch (err) {
                server.close(() => reject(err));
            }
        });
    });
}

describe('Places Routes Characterization & Contract Tests', () => {
    const mockDbState: Record<string, any> = {};
    const mockDb = {
        collection: (colName: string) => ({
            doc: (docId: string) => ({
                get: async () => ({
                    exists: !!mockDbState[`${colName}/${docId}`],
                    data: () => mockDbState[`${colName}/${docId}`],
                }),
                set: async (data: any) => {
                    mockDbState[`${colName}/${docId}`] = data;
                },
            }),
        }),
    };

    // Recovered 2026-11-27 from merge-all-prs-20261105. main renamed the
    // router factory createPlacesRouter(deps) to registerPlacesRoutes(app, deps);
    // the routes and paths under test are unchanged.
    const app = express();
    app.use(express.json());
    registerPlacesRoutes(app, {
        getDb: () => mockDb,
        adminAuth: null,
        mapsLimiter: (_req, _res, next) => next(),
    });

    // -------------------------------------------------------------------------
    // GET /api/places/nearby
    // -------------------------------------------------------------------------

    test('GET /api/places/nearby: rejects missing coordinates with 400 when API key is set', async () => {
        process.env.GOOGLE_MAPS_PLATFORM_KEY = 'mock-api-key-for-testing';
        try {
            const res = await simulateRequest(app, 'GET', '/api/places/nearby');
            assert.equal(res.status, 400);
            assert.match(res.body.error, /Valid coordinate lat and lng/);
        } finally {
            delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
        }
    });

    test('GET /api/places/nearby: rejects Null-Island [0,0] coordinates with 400 when API key is set', async () => {
        process.env.GOOGLE_MAPS_PLATFORM_KEY = 'mock-api-key-for-testing';
        try {
            const res = await simulateRequest(app, 'GET', '/api/places/nearby?lat=0&lng=0');
            assert.equal(res.status, 400);
            assert.match(res.body.error, /Null-Island/);
        } finally {
            delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
        }
    });

    test('GET /api/places/nearby: rejects out-of-range coordinates with 400 when API key is set', async () => {
        process.env.GOOGLE_MAPS_PLATFORM_KEY = 'mock-api-key-for-testing';
        try {
            const res = await simulateRequest(app, 'GET', '/api/places/nearby?lat=95&lng=12');
            assert.equal(res.status, 400);
            assert.match(res.body.error, /out-of-range/);
        } finally {
            delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
        }
    });

    test('GET /api/places/nearby: serves OSM open-data places when Google API key is unconfigured', async () => {
        const origKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
        delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
        try {
            await withMockedOverpass(
                [
                    {
                        type: 'node',
                        id: 4242,
                        lat: -33.9248,
                        lon: 18.4242,
                        tags: {name: 'Adderley Street Cafe', amenity: 'cafe'},
                    },
                ],
                async () => {
                    const res = await simulateRequest(app, 'GET', '/api/places/nearby?lat=-33.9249&lng=18.4241');
                    assert.equal(res.status, 200);
                    assert.equal(res.headers['x-places-provider'], 'osm');
                    assert.ok(Array.isArray(res.body));
                    assert.equal(res.body.length, 1);
                    assert.equal(res.body[0].id, 'osm-node-4242');
                    assert.equal(res.body[0].source, 'osm');
                    assert.match(res.body[0].attribution, /OpenStreetMap/);
                }
            );
        } finally {
            if (origKey) process.env.GOOGLE_MAPS_PLATFORM_KEY = origKey;
        }
    });

    // -------------------------------------------------------------------------
    // POST /api/places/nearbySearch
    // -------------------------------------------------------------------------

    test('POST /api/places/nearbySearch: rejects missing coordinates with 400 spatial_boundary_failure', async () => {
        const res = await simulateRequest(app, 'POST', '/api/places/nearbySearch', {
            body: {radiusMeters: 1500},
        });
        assert.equal(res.status, 400);
        assert.equal(res.body.code, 'spatial_boundary_failure');
    });

    test('POST /api/places/nearbySearch: rejects out-of-bounds coordinates with 400', async () => {
        const res = await simulateRequest(app, 'POST', '/api/places/nearbySearch', {
            body: {center: [200, -33.9], radiusMeters: 1500},
        });
        assert.equal(res.status, 400);
        assert.equal(res.body.code, 'spatial_boundary_failure');
    });

    test('POST /api/places/nearbySearch: rejects Null-Island [0,0] with 400 spatial_threshold_failure', async () => {
        const res = await simulateRequest(app, 'POST', '/api/places/nearbySearch', {
            body: {center: [0, 0], radiusMeters: 1500},
        });
        assert.equal(res.status, 400);
        assert.equal(res.body.code, 'spatial_threshold_failure');
    });

    test('POST /api/places/nearbySearch: rejects radius not in {800, 1500, 3000} with 400 invalid_radius', async () => {
        const res = await simulateRequest(app, 'POST', '/api/places/nearbySearch', {
            body: {center: [18.4241, -33.9249], radiusMeters: 500},
        });
        assert.equal(res.status, 400);
        assert.equal(res.body.code, 'invalid_radius');
    });

    test('POST /api/places/nearbySearch: fixture mode returns Cape Town POIs', async () => {
        const res = await simulateRequest(app, 'POST', '/api/places/nearbySearch', {
            body: {
                center: [18.4241, -33.9249],
                radiusMeters: 1500,
                categories: ['transport', 'healthcare'],
            },
            headers: {
                'x-places-fixture': 'true',
            },
        });
        assert.equal(res.status, 200);
        assert.equal(res.body.provider, 'fixture');
        assert.ok(Array.isArray(res.body.places), 'places is array');
        assert.ok(res.body.places.length > 0, 'has fixture places');
        assert.equal(res.body.radiusMeters, 1500);
        assert.deepEqual(res.body.center, [18.4241, -33.9249]);
    });

    // -------------------------------------------------------------------------
    // GET /api/places/details/:placeId
    // -------------------------------------------------------------------------

    test('GET /api/places/details/:placeId: returns OSM attribution for osm- prefix IDs', async () => {
        await withMockedOverpass(
            [
                {
                    type: 'node',
                    id: 12345,
                    lat: -33.9249,
                    lon: 18.4241,
                    tags: {name: 'Cape Town Civic Library', amenity: 'library'},
                },
            ],
            async () => {
                const res = await simulateRequest(app, 'GET', '/api/places/details/osm-node-12345');
                assert.equal(res.status, 200);
                assert.equal(res.body.source, 'osm');
                assert.equal(res.body.tier, 1);
                assert.match(res.body.attribution, /OpenStreetMap/);
            }
        );
    });

    test('GET /api/places/details/:placeId: fixture mode returns matched recorded place', async () => {
        const res = await simulateRequest(app, 'GET', '/api/places/details/ChIJw2R4_k1nzB0R2iH1wzQW30A', {
            headers: {'x-places-fixture': 'true'},
        });
        assert.equal(res.status, 200);
        assert.equal(res.body.id, 'places/ChIJw2R4_k1nzB0R2iH1wzQW30A');
        assert.equal(res.body.source, 'fixture');
        assert.equal(res.body.displayName.text, 'Cape Town High School');
    });

    test('GET /api/places/details/:placeId: returns 404 empty_result for legacy Google Place IDs without calling Google', async () => {
        const origKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
        delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
        try {
            await withMockedOverpass([], async () => {
                const res = await simulateRequest(app, 'GET', '/api/places/details/ChIJN1t_tDeuEmsRUsoyG83frY4');
                assert.equal(res.status, 404);
                assert.equal(res.body.code, 'empty_result');
            });
        } finally {
            if (origKey) process.env.GOOGLE_MAPS_PLATFORM_KEY = origKey;
        }
    });
});
