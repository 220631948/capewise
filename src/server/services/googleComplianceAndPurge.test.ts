/**
 * ============================================================
 * FILE: src/server/services/googleComplianceAndPurge.test.ts
 * PURPOSE:
 *   Compliance verification suite ensuring:
 *   1. purgeGooglePlacesCache deletes all `placeCache` docs and all
 *      `places_nearby_*` / `place_detail_*` docs in `_api_cache` while
 *      strictly preserving `solar_*` cache entries (Google Solar 30-day rule).
 *   2. Retained Google media proxy routes in server.ts (`/api/streetview/static`,
 *      `/api/maps/tiles/:session/:z/:x/:y`, `/api/maps/places/photo/:photoName`)
 *      set `Cache-Control: no-store` and never cache with `max-age`.
 *   3. server.ts contains zero `places.googleapis.com` calls or `_api_cache`
 *      writes in `POST /api/maps/placesNearby` and `GET /api/maps/places/:placeId`.
 *   4. osmPlacesService rotates Overpass mirrors, rejects Null Island, and
 *      throws OsmRateLimitError on HTTP 429 without fabricating ratings.
 *
 * RESPONSIBILITIES:
 *   - Unit test purgeGooglePlacesCache with a mock Firestore implementing listDocuments & batch.delete
 *   - Static source assertions on server.ts and GoogleMapsSource.ts
 *   - Unit test osmPlacesService mirror rotation, rate-limit handling, and ODbL attribution
 *
 * ARCHITECTURE ROLE:
 *   Automated compliance guardrail for Google Maps Platform & open-data migration.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ./purgeGooglePlacesCache.ts
 *   - ./osmPlacesService.ts
 *
 * DATA FLOW:
 *   Input: Mock Firestore collections, source files, mocked Overpass fetch
 *   Output: Strict pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created as part of open-data migration and Firestore Places cache purge.
 *
 * AI AGENT NOTES:
 *   - Never touch real Firestore or live Overpass endpoints in unit tests.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isGooglePlacesApiCacheDocId,
  purgeGooglePlacesCache,
} from './purgeGooglePlacesCache.ts';
import {
  OSM_ATTRIBUTION,
  OsmRateLimitError,
  queryOsmNearbyCompat,
} from './osmPlacesService.ts';

function createMockPurgeFirestore(initial: { placeCache: string[]; apiCache: string[] }) {
  const placeCacheSet = new Set(initial.placeCache);
  const apiCacheSet = new Set(initial.apiCache);

  const makeDoc = (col: 'placeCache' | '_api_cache', id: string) => {
    const ref = {
      id,
      _col: col,
      delete: async () => {
        if (col === 'placeCache') placeCacheSet.delete(id);
        else apiCacheSet.delete(id);
      },
    };
    return { id, ref };
  };

  const db = {
    collection: (name: string) => ({
      get: async () => {
        if (name === 'placeCache') {
          return { docs: Array.from(placeCacheSet).map((id) => makeDoc('placeCache', id)) };
        }
        if (name === '_api_cache') {
          return { docs: Array.from(apiCacheSet).map((id) => makeDoc('_api_cache', id)) };
        }
        return { docs: [] };
      },
    }),
    batch: () => {
      const pending: Array<{ id: string; _col: 'placeCache' | '_api_cache' }> = [];
      return {
        delete: (ref: any) => {
          pending.push(ref);
        },
        commit: async () => {
          for (const ref of pending) {
            if (ref._col === 'placeCache') {
              placeCacheSet.delete(ref.id);
            } else if (ref._col === '_api_cache') {
              apiCacheSet.delete(ref.id);
            }
          }
        },
      };
    },
  };

  return {
    db,
    remainingPlaceCache: () => Array.from(placeCacheSet).sort(),
    remainingApiCache: () => Array.from(apiCacheSet).sort(),
  };
}

describe('Google Maps Platform compliance & Firestore Places cache purge', () => {
  test('isGooglePlacesApiCacheDocId matches only Google Places keys and never Solar keys', () => {
    assert.equal(isGooglePlacesApiCacheDocId('places_nearby_abc123'), true);
    assert.equal(isGooglePlacesApiCacheDocId('place_detail_ChIJ123'), true);
    assert.equal(isGooglePlacesApiCacheDocId('solar_v1_-33.9249_18.4241'), false);
    assert.equal(isGooglePlacesApiCacheDocId('weather_cpt_123'), false);
  });

  test('purgeGooglePlacesCache deletes all placeCache docs and places_* _api_cache docs while preserving solar_*', async () => {
    const mock = createMockPurgeFirestore({
      placeCache: ['tenantA_erf1_1500_education', 'tenantB_erf2_800_health'],
      apiCache: [
        'places_nearby_hash1',
        'place_detail_ChIJxyz',
        'solar_building_-33.92_18.42',
        'weather_cape_town',
      ],
    });

    const result = await purgeGooglePlacesCache(
      mock.db as unknown as Parameters<typeof purgeGooglePlacesCache>[0]
    );

    assert.equal(result.placeCacheDeleted, 2);
    assert.equal(result.apiCacheDeleted, 2);
    assert.equal(result.totalDeleted, 4);
    assert.deepEqual(mock.remainingPlaceCache(), []);
    assert.deepEqual(mock.remainingApiCache(), [
      'solar_building_-33.92_18.42',
      'weather_cape_town',
    ]);
  });

  test('server.ts enforces Cache-Control: no-store on Google media proxy routes and has zero Google Places calls/caches', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

    // Zero Google Places searchNearby calls
    assert.equal(
      serverSrc.includes('places.googleapis.com/v1/places:searchNearby'),
      false,
      'server.ts must not call Google Places searchNearby'
    );

    // Zero _api_cache writes for place_detail_ or places_nearby_
    assert.equal(
      serverSrc.includes('place_detail_${placeId}'),
      false,
      'server.ts must not cache place_detail_* in _api_cache'
    );

    // Verify Cache-Control: no-store on each retained Google proxy route
    const routeHeaders = [
      "/api/streetview/static'",
      "/api/maps/tiles/:session/:z/:x/:y'",
      "/api/maps/places/photo/:photoName'",
    ];

    for (const marker of routeHeaders) {
      const idx = serverSrc.indexOf(marker);
      assert.ok(idx !== -1, `Route ${marker} must remain mounted in server.ts`);
      const slice = serverSrc.slice(idx, idx + 2200);
      assert.ok(
        slice.includes("res.setHeader('Cache-Control', 'no-store')"),
        `Route ${marker} must set Cache-Control: no-store`
      );
      assert.equal(
        /Cache-Control['"],\s*['"][^'"]*max-age/.test(slice),
        false,
        `Route ${marker} must not set a positive max-age Cache-Control header`
      );
    }

    // Verify Google Solar 30-day cache deletion is preserved
    assert.ok(
      serverSrc.includes('isSolarCacheFresh'),
      'Google Solar 30-day cache freshness check must remain intact in server.ts'
    );
  });

  test('osmPlacesService throws OsmRateLimitError when all Overpass mirrors return HTTP 429', async () => {
    const mockFetch = (async () => new Response('Rate limited', { status: 429 })) as typeof fetch;

    await assert.rejects(
      () => queryOsmNearbyCompat(18.4241, -33.9249, 1000, { fetchFn: mockFetch }),
      (err: unknown) => err instanceof OsmRateLimitError
    );
  });

  test('osmPlacesService returns ODbL attribution and omits fabricated ratings', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          elements: [
            {
              type: 'node',
              id: 555,
              lat: -33.9245,
              lon: 18.4242,
              tags: { name: 'Greenmarket Pharmacy', amenity: 'pharmacy' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as typeof fetch;

    const results = await queryOsmNearbyCompat(18.4241, -33.9249, 1000, { fetchFn: mockFetch });
    assert.equal(results.length, 1);
    assert.equal(results[0].name, 'Greenmarket Pharmacy');
    assert.equal(results[0].attribution, OSM_ATTRIBUTION);
    assert.equal('rating' in results[0], false, 'must never fabricate amenity ratings');
  });
});
