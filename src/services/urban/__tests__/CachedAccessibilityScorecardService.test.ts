/**
 * ============================================================
 * FILE: src/services/urban/__tests__/CachedAccessibilityScorecardService.test.ts
 * PURPOSE:
 *   Unit and integration tests for CachedAccessibilityScorecardService verifying
 *   cache key isolation, bounded LRU eviction, TTL expiry, in-flight request
 *   deduplication, non-caching of unavailable/timeout responses, and single
 *   upstream Valhalla execution across scorecard, parcel potential, and
 *   property enrichment consumers.
 *
 * RESPONSIBILITIES:
 *   - Verify cache key normalization (parcelSg26, rounded [lng, lat], networkVersion)
 *   - Verify bounded LRU capacity and TTL expiration with deterministic clock
 *   - Verify unavailable and timeout responses are never cached
 *   - Verify simultaneous scorecard + potential + enrichment calls trigger
 *     exactly one upstream contour query while preserving enrichment mappedAmenities
 *     and verified 7-day Firestore cache persistence
 *
 * ARCHITECTURE ROLE:
 *   Server domain & integration test suite auto-discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - CachedAccessibilityScorecardService tests
 *   - Cross-consumer coalescing integration test
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, express, node:http
 *   - ../CachedAccessibilityScorecardService
 *   - ../AccessibilityScorecardService
 *   - ../../planning/ParcelPotentialService
 *   - ../../../server/routes/accessibilityRoutes
 *   - ../../../server/routes/propertyEnrichmentRoutes
 *
 * DATA FLOW:
 *   Input: deterministic mock AccessibilityNetworkProvider with call counters.
 *   Output: assertions over upstream call counts, scorecards, and Firestore writes.
 *
 * CHANGE NOTES:
 *   - Created 2026-12-30 for shared cached accessibility facade verification.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { AccessibilityScorecardService } from '../AccessibilityScorecardService.ts';
import {
  CachedAccessibilityScorecardService,
  buildAccessibilityScorecardCacheKey
} from '../CachedAccessibilityScorecardService.ts';
import { ParcelPotentialService } from '../../planning/ParcelPotentialService.ts';
import { createAccessibilityRouter } from '../../../server/routes/accessibilityRoutes.ts';
import {
  createEnrichPropertyContextHandler,
  hasVerifiedEnrichmentProvenance
} from '../../../server/routes/propertyEnrichmentRoutes.ts';
import type {
  AccessibilityNetworkProvider,
  NetworkContourResult,
  NetworkContourSet
} from '../../../types/accessibilityScorecard.ts';

const ORIGIN_A: [number, number] = [18.4241, -33.9249];
const ORIGIN_B: [number, number] = [18.4735, -34.0583];

function makePolygon(center: [number, number], delta: number, minutes: number): GeoJSON.Feature<GeoJSON.Polygon> {
  return {
    type: 'Feature',
    properties: { minutes, geometryKind: 'routed-network' },
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [center[0] - delta, center[1] - delta],
        [center[0] + delta, center[1] - delta],
        [center[0] + delta, center[1] + delta],
        [center[0] - delta, center[1] + delta],
        [center[0] - delta, center[1] - delta]
      ]]
    }
  };
}

function makeContourSet(center: [number, number], networkVersion = 'OSM_WESTERN_CAPE_2026_Q4'): NetworkContourSet {
  return {
    minutes5: makePolygon(center, 0.004, 5),
    minutes10: makePolygon(center, 0.008, 10),
    minutes15: makePolygon(center, 0.012, 15),
    networkVersion
  };
}

describe('CachedAccessibilityScorecardService', () => {
  test('isolates cache keys by normalized parcelSg26, rounded [lng, lat], and networkVersion', async () => {
    let calls = 0;
    const provider: AccessibilityNetworkProvider = {
      async getContours(req) {
        calls += 1;
        return {
          status: 'available',
          contours: makeContourSet(req.origin, 'OSM_V1')
        };
      }
    };

    const rawV1 = new AccessibilityScorecardService({
      networkProvider: provider,
      networkVersion: 'OSM_V1'
    });
    const cachedV1 = new CachedAccessibilityScorecardService(rawV1, { networkVersion: 'OSM_V1' });

    const first = await cachedV1.computeScorecard('  sg26-001 ', [18.424101, -33.924901]);
    const second = await cachedV1.computeScorecard('SG26-001', [18.424104, -33.924904]);

    assert.equal(first.status, 'available');
    assert.equal(second.status, 'available');
    assert.equal(calls, 1, 'Normalized parcelSg26 and 5-decimal rounded coords should hit cache');

    // Different coordinate triggers a new upstream contour query
    await cachedV1.computeScorecard('SG26-001', ORIGIN_B);
    assert.equal(calls, 2, 'Different coordinates must miss contour & scorecard caches');

    // Key helper confirms networkVersion isolation
    const keyV1 = buildAccessibilityScorecardCacheKey('SG26-001', ORIGIN_A, 'OSM_V1');
    const keyV2 = buildAccessibilityScorecardCacheKey('SG26-001', ORIGIN_A, 'OSM_V2');
    assert.notEqual(keyV1, keyV2);
  });

  test('enforces bounded LRU eviction and TTL expiry', async () => {
    let nowMs = 1_000_000;
    let calls = 0;
    const provider: AccessibilityNetworkProvider = {
      async getContours(req) {
        calls += 1;
        return {
          status: 'available',
          contours: makeContourSet(req.origin, 'OSM_V1')
        };
      }
    };

    const raw = new AccessibilityScorecardService({
      networkProvider: provider,
      networkVersion: 'OSM_V1'
    });
    const cached = new CachedAccessibilityScorecardService(raw, {
      maxEntries: 2,
      ttlMs: 10_000,
      now: () => nowMs
    });

    const c1: [number, number] = [18.41, -33.91];
    const c2: [number, number] = [18.42, -33.92];
    const c3: [number, number] = [18.43, -33.93];

    await cached.computeScorecard('P1', c1);
    await cached.computeScorecard('P2', c2);
    assert.equal(calls, 2);

    // Promote P1 to MRU, then insert P3 -> P2 should be evicted
    await cached.computeScorecard('P1', c1);
    assert.equal(calls, 2);
    await cached.computeScorecard('P3', c3);
    assert.equal(calls, 3);
    assert.equal(cached.getCacheStats().scorecardEntries, 2);

    // P1 is still cached; P2 was evicted
    await cached.computeScorecard('P1', c1);
    assert.equal(calls, 3);
    await cached.computeScorecard('P2', c2);
    assert.equal(calls, 4);

    // Advance clock past TTL -> P2 expires and recomputes
    nowMs += 10_001;
    await cached.computeScorecard('P2', c2);
    assert.equal(calls, 5, 'Expired cache entry must recompute after TTL');
  });

  test('never caches unavailable or timeout responses and recovers immediately on retry', async () => {
    let attempt = 0;
    const provider: AccessibilityNetworkProvider = {
      async getContours(req): Promise<NetworkContourResult> {
        attempt += 1;
        if (attempt === 1) {
          return { status: 'timeout', reason: 'Valhalla exceeded 250ms bound.' };
        }
        if (attempt === 2) {
          return { status: 'unavailable', reason: 'Valhalla container restarting.' };
        }
        return { status: 'available', contours: makeContourSet(req.origin) };
      }
    };

    const raw = new AccessibilityScorecardService({ networkProvider: provider });
    const cached = new CachedAccessibilityScorecardService(raw);

    const r1 = await cached.computeScorecard('SG26-RETRY', ORIGIN_A);
    assert.equal(r1.status, 'timeout');
    assert.equal(cached.getCacheStats().scorecardEntries, 0);
    assert.equal(cached.getCacheStats().contourEntries, 0);

    const r2 = await cached.computeScorecard('SG26-RETRY', ORIGIN_A);
    assert.equal(r2.status, 'unavailable');
    assert.equal(cached.getCacheStats().scorecardEntries, 0);

    const r3 = await cached.computeScorecard('SG26-RETRY', ORIGIN_A);
    assert.equal(r3.status, 'available');
    assert.equal(attempt, 3);
    assert.equal(cached.getCacheStats().scorecardEntries, 1);

    // Subsequent call now hits cache
    const r4 = await cached.computeScorecard('SG26-RETRY', ORIGIN_A);
    assert.equal(r4.status, 'available');
    assert.equal(attempt, 3);
  });

  test('simultaneous scorecard, parcel potential, and property enrichment calls execute one upstream Valhalla query and preserve custom enrichment amenities + 7-day Firestore cache', async () => {
    let valhallaCalls = 0;
    const provider: AccessibilityNetworkProvider = {
      async getContours(req) {
        valhallaCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 25));
        return {
          status: 'available',
          contours: makeContourSet(req.origin, 'OSM_WESTERN_CAPE_2026_Q4')
        };
      }
    };

    const raw = new AccessibilityScorecardService({
      networkProvider: provider,
      networkVersion: 'OSM_WESTERN_CAPE_2026_Q4'
    });
    const facade = new CachedAccessibilityScorecardService(raw);

    // Fake Firestore for property enrichment
    const persistedDocs = new Map<string, Record<string, unknown>>();
    const fakeDb = {
      collection() {
        return {
          doc(id: string) {
            return {
              async get() {
                const found = persistedDocs.get(id);
                return { exists: Boolean(found), data: () => found };
              },
              async set(data: Record<string, unknown>) {
                persistedDocs.set(id, { ...data });
              }
            };
          }
        };
      }
    };

    const app = express();
    app.use(express.json());
    app.use(createAccessibilityRouter(facade));

    const enrichHandler = createEnrichPropertyContextHandler({
      getDb: () => fakeDb,
      accessibilityService: facade,
      lookupNearbyPlaces: async () => ({
        status: 'available',
        provider: 'google-places',
        cached: false,
        nearbyPoiCount: 3,
        places: [
          {
            id: 'place-school-1',
            name: 'Sea Point Primary',
            category: 'education',
            location: [ORIGIN_A[0] + 0.001, ORIGIN_A[1] + 0.001],
            straightLineDistanceMeters: 150,
            routeDistanceMeters: null,
            routeDurationMinutes: null,
            source: 'google-places',
            tier: 'provider',
            fetchedAt: '2026-12-30T00:00:00.000Z'
          },
          {
            id: 'place-bus-1',
            name: 'Main Road MyCiTi',
            category: 'public_transport',
            primaryType: 'bus_station',
            location: [ORIGIN_A[0] + 0.002, ORIGIN_A[1] - 0.001],
            straightLineDistanceMeters: 220,
            routeDistanceMeters: null,
            routeDurationMinutes: null,
            source: 'google-places',
            tier: 'provider',
            fetchedAt: '2026-12-30T00:00:00.000Z'
          },
          {
            id: 'place-shop-1',
            name: 'Corner Grocer',
            category: 'shopping',
            location: [ORIGIN_A[0] - 0.001, ORIGIN_A[1] + 0.001],
            straightLineDistanceMeters: 140,
            routeDistanceMeters: null,
            routeDurationMinutes: null,
            source: 'google-places',
            tier: 'provider',
            fetchedAt: '2026-12-30T00:00:00.000Z'
          }
        ]
      })
    });

    app.post('/api/property/context/enrich', (req, res, next) => {
      (req as unknown as Record<string, unknown>).auth = {
        identity: { uid: 'u1', tenantId: 'tenant-1', role: 'standard_user', isSuperAdmin: false }
      };
      return enrichHandler(req, res, next);
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const [scorecardRes, potentialProfile, enrichRes] = await Promise.all([
        fetch(`${baseUrl}/api/accessibility/scorecard`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ parcelSg26: 'SG26-COALESCE-1', origin: ORIGIN_A })
        }),
        ParcelPotentialService.evaluateParcelPotential(
          {
            id: 'SG26-COALESCE-1',
            erfNumber: '100',
            suburb: 'Cape Town',
            zoning: 'GB1',
            areaSqm: 600,
            center: { lng: ORIGIN_A[0], lat: ORIGIN_A[1] }
          } as Parameters<typeof ParcelPotentialService.evaluateParcelPotential>[0],
          'tenant-1',
          { scorecardService: facade, disableLiveClimateQueries: true }
        ),
        fetch(`${baseUrl}/api/property/context/enrich`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            propertyId: 'prop-coalesce-1',
            lng: ORIGIN_A[0],
            lat: ORIGIN_A[1]
          })
        })
      ]);

      assert.equal(scorecardRes.status, 200);
      assert.equal(enrichRes.status, 200);
      assert.equal(
        valhallaCalls,
        1,
        'All three simultaneous consumers must share exactly one upstream Valhalla contour query'
      );

      const scorecardJson = await scorecardRes.json();
      const enrichJson = await enrichRes.json();

      assert.equal(scorecardJson.status, 'available');
      assert.equal(potentialProfile.scoreBreakdown.accessibilityScore >= 0, true);
      assert.equal(enrichJson.provenance.source, 'live');
      assert.equal(enrichJson.provenance.accessibility.status, 'available');
      // Custom mappedAmenities (1 school, 1 bus stop, 1 grocery -> walkScore 30, transitScore 20)
      assert.equal(enrichJson.walkScore15Min, 30);
      assert.equal(enrichJson.transitScore15Min, 20);

      // Verified 7-day Firestore cache write persisted
      const savedDoc = persistedDocs.get('prop-coalesce-1');
      assert.ok(savedDoc, 'Verified enrichment doc must be written to Firestore');
      assert.equal(hasVerifiedEnrichmentProvenance(savedDoc), true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
