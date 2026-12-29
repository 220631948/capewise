/**
 * ============================================================
 * FILE: src/server/compliance/googleMapsTosCompliance.test.ts
 * PURPOSE:
 *   End-to-end regression test suite verifying Google Maps Platform compliance
 *   across backend routes, cache purge tooling, quota/billing guards, PDF
 *   dossier generation, agent neighborhood profiling, and map UI components.
 *
 * RESPONSIBILITIES:
 *   - Verify purgeGooglePlacesCaches removes placeCache and Places docs from
 *     _api_cache while preserving solar_* documents
 *   - Verify compliant coordinate cache rejects prohibited Places metadata
 *     fields and deletes expired 30-day records explicitly
 *   - Verify googlePlacesQuotaGuard enforces per-tenant daily limits, global
 *     daily budgets, and emits structured billing alerts at threshold
 *   - Verify server.ts and placesRoutes.ts never write Places payloads to
 *     Firestore and emit Cache-Control: no-store on all Google media/tile routes
 *   - Verify pdfGenerator.ts never fetches /api/streetview/static and uses
 *     /api/map/static-thumbnail instead
 *   - Verify neighborhoodProfile.ts restricts Google Places to google-map mode
 *     and uses open-data summaries in text-only mode
 *   - Verify MapPage, FeaturePopup, GoogleNearbyPlaces, ParcelDetailPage, and
 *     GoogleMapsSource isolate Google Maps Content onto Google basemaps
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI regression suite guarding against re-introduction of
 *   prohibited Places caching or non-Google basemap pairing.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ./googlePlacesCachePurge.ts
 *   - ../quota/googlePlacesQuotaGuard.ts
 *   - ../../agent-core/tools/neighborhoodProfile.ts
 *
 * DATA FLOW:
 *   Input: synthetic Firestore stubs, quota env overrides, and source inspection
 *   Output: Assertions verifying zero regressions across all compliance surfaces
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created comprehensive Google Maps Platform compliance suite.
 *
 * AI AGENT NOTES:
 *   - Keep all tests deterministic and network-free.
 * ============================================================
 */

import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Firestore } from 'firebase-admin/firestore';
import {
  purgeGooglePlacesCaches,
  assertCompliantPlacesCoordinateRecord,
  readOrDeletePlacesCoordinateCache,
  PROHIBITED_PLACES_CACHE_FIELDS,
  PLACES_COORDINATE_CACHE_TTL_MS,
} from './googlePlacesCachePurge.ts';
import {
  checkAndConsumePlacesQuota,
  resetPlacesQuotaCountersForTesting,
} from '../quota/googlePlacesQuotaGuard.ts';
import { createNeighborhoodProfileTool } from '../../agent-core/tools/neighborhoodProfile.ts';

const REPO_ROOT = process.cwd();

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(REPO_ROOT, relPath), 'utf8');
}

describe('Google Places cache purge & 30-day coordinate-only enforcement', () => {
  test('purgeGooglePlacesCaches deletes all placeCache docs and Places _api_cache docs while preserving solar_*', async () => {
    const placeCacheDocs = new Map<string, Record<string, unknown>>([
      ['tenant_a_parcel_1', { places: [{ id: 'p1', name: 'Cafe' }] }],
      ['tenant_b_parcel_2', { places: [{ id: 'p2', name: 'Park' }] }],
    ]);
    const apiCacheDocs = new Map<string, Record<string, unknown>>([
      ['places_nearby_-33.92_18.42_1500_all', { places: [] }],
      ['place_detail_ChIJ1234', { id: 'ChIJ1234', rating: 4.5 }],
      ['solar_-33.9249_18.4241', { solarPotential: { maxArrayPanelsCount: 24 }, cachedAt: Date.now() }],
      ['unrelated_record', { ok: true }],
    ]);

    const makeCollection = (map: Map<string, Record<string, unknown>>) => ({
      limit: (n: number) => ({
        get: async () => {
          const entries = Array.from(map.entries()).slice(0, n);
          return {
            empty: entries.length === 0,
            docs: entries.map(([id, data]) => ({
              id,
              data: () => data,
              ref: {
                delete: async () => {
                  map.delete(id);
                },
              },
            })),
          };
        },
      }),
      get: async () => {
        const entries = Array.from(map.entries());
        return {
          empty: entries.length === 0,
          docs: entries.map(([id, data]) => ({
            id,
            data: () => data,
            ref: {
              delete: async () => {
                map.delete(id);
              },
            },
          })),
        };
      },
    });

    const stubDb = {
      collection: (name: string) => {
        if (name === 'placeCache') return makeCollection(placeCacheDocs);
        if (name === '_api_cache') return makeCollection(apiCacheDocs);
        throw new Error(`Unexpected collection ${name}`);
      },
      batch: () => {
        const ops: Array<() => Promise<void>> = [];
        return {
          delete: (ref: { delete: () => Promise<void> }) => {
            ops.push(() => ref.delete());
          },
          commit: async () => {
            for (const op of ops) await op();
          },
        };
      },
    } as unknown as Firestore;

    const result = await purgeGooglePlacesCaches(stubDb);

    assert.equal(result.placeCacheDeleted, 2);
    assert.equal(result.apiCacheDeleted, 2);
    assert.equal(result.apiCachePreserved, 2);
    assert.equal(placeCacheDocs.size, 0, 'all placeCache documents must be deleted');
    assert.ok(!apiCacheDocs.has('places_nearby_-33.92_18.42_1500_all'));
    assert.ok(!apiCacheDocs.has('place_detail_ChIJ1234'));
    assert.ok(apiCacheDocs.has('solar_-33.9249_18.4241'), 'solar_* cache doc must be preserved');
    assert.ok(apiCacheDocs.has('unrelated_record'), 'unrelated _api_cache doc must be preserved');
  });

  test('assertCompliantPlacesCoordinateRecord rejects prohibited Places metadata fields and accepts placeId + latitude/longitude', () => {
    assert.doesNotThrow(() =>
      assertCompliantPlacesCoordinateRecord({
        placeId: 'ChIJ_valid_1',
        latitude: -33.9249,
        longitude: 18.4241,
        timestamp: Date.now(),
      })
    );

    for (const field of ['rating', 'displayName', 'formattedAddress', 'reviews', 'photos']) {
      assert.ok(PROHIBITED_PLACES_CACHE_FIELDS.has(field));
      assert.throws(
        () =>
          assertCompliantPlacesCoordinateRecord({
            placeId: 'ChIJ_bad',
            latitude: -33.9249,
            longitude: 18.4241,
            timestamp: Date.now(),
            [field]: 'forbidden',
          }),
        /prohibited/i
      );
    }
  });

  test('readOrDeletePlacesCoordinateCache explicitly deletes records older than 30 days', async () => {
    let deleted = false;
    const stubDb = {
      collection: (_col: string) => ({
        doc: (_id: string) => ({
          get: async () => ({
            exists: true,
            data: () => ({
              placeId: 'ChIJ_old',
              latitude: -33.9249,
              longitude: 18.4241,
              timestamp: Date.now() - PLACES_COORDINATE_CACHE_TTL_MS - 1000,
            }),
            ref: {
              delete: async () => {
                deleted = true;
              },
            },
          }),
        }),
      }),
    } as unknown as Firestore;

    const result = await readOrDeletePlacesCoordinateCache(stubDb, 'coord_ChIJ_old');
    assert.equal(result, null);
    assert.equal(deleted, true, 'expired 30-day coordinate record must be explicitly deleted');
  });
});

describe('Google Places quota & billing alert guard', () => {
  beforeEach(() => {
    resetPlacesQuotaCountersForTesting();
  });

  test('enforces per-tenant daily limit, global daily budget, and emits billing alert at threshold', () => {
    const prevTenant = process.env.GOOGLE_PLACES_TENANT_DAILY_LIMIT;
    const prevGlobal = process.env.GOOGLE_PLACES_GLOBAL_DAILY_BUDGET;
    const prevThreshold = process.env.GOOGLE_PLACES_BILLING_ALERT_THRESHOLD_PCT;
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };

    process.env.GOOGLE_PLACES_TENANT_DAILY_LIMIT = '3';
    process.env.GOOGLE_PLACES_GLOBAL_DAILY_BUDGET = '5';
    process.env.GOOGLE_PLACES_BILLING_ALERT_THRESHOLD_PCT = '60';

    try {
      const r1 = checkAndConsumePlacesQuota({ tenantId: 'tenant-1', route: '/api/places/nearby' });
      assert.equal(r1.allowed, true);
      const r2 = checkAndConsumePlacesQuota({ tenantId: 'tenant-1', route: '/api/places/nearby' });
      assert.equal(r2.allowed, true);
      const r3 = checkAndConsumePlacesQuota({ tenantId: 'tenant-1', route: '/api/places/nearby' });
      assert.equal(r3.allowed, true);
      assert.ok(
        warnings.some((w) => w.includes('[BILLING_ALERT]') && w.includes('tenant-1')),
        'must emit structured billing alert once threshold is crossed'
      );

      // 4th request for tenant-1 must be blocked by per-tenant daily limit
      const r4 = checkAndConsumePlacesQuota({ tenantId: 'tenant-1', route: '/api/places/nearby' });
      assert.equal(r4.allowed, false);
      assert.equal(r4.scope, 'tenant');
      assert.equal(r4.code, 'provider_quota_exceeded');

      // tenant-2 can still consume remaining global budget (2 left: 4 and 5)
      assert.equal(checkAndConsumePlacesQuota({ tenantId: 'tenant-2', route: '/api/places/nearby' }).allowed, true);
      assert.equal(checkAndConsumePlacesQuota({ tenantId: 'tenant-2', route: '/api/places/nearby' }).allowed, true);

      // 6th global request must be blocked by global daily budget
      const rGlobal = checkAndConsumePlacesQuota({ tenantId: 'tenant-2', route: '/api/places/nearby' });
      assert.equal(rGlobal.allowed, false);
      assert.equal(rGlobal.scope, 'global');
      assert.equal(rGlobal.code, 'provider_quota_exceeded');
    } finally {
      console.warn = origWarn;
      if (prevTenant === undefined) delete process.env.GOOGLE_PLACES_TENANT_DAILY_LIMIT;
      else process.env.GOOGLE_PLACES_TENANT_DAILY_LIMIT = prevTenant;
      if (prevGlobal === undefined) delete process.env.GOOGLE_PLACES_GLOBAL_DAILY_BUDGET;
      else process.env.GOOGLE_PLACES_GLOBAL_DAILY_BUDGET = prevGlobal;
      if (prevThreshold === undefined) delete process.env.GOOGLE_PLACES_BILLING_ALERT_THRESHOLD_PCT;
      else process.env.GOOGLE_PLACES_BILLING_ALERT_THRESHOLD_PCT = prevThreshold;
    }
  });
});

describe('Agent neighborhoodProfileTool outputMode enforcement', () => {
  test('text-only mode (default) skips Google Places and returns open-data summary', async () => {
    let calledGoogle = false;
    const tool = createNeighborhoodProfileTool({
      fetch: (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/places/nearbySearch')) {
          calledGoogle = true;
        }
        return new Response(JSON.stringify({ places: [] }), { status: 200 });
      }) as typeof fetch,
      now: () => new Date('2026-12-28T00:00:00Z'),
      newId: () => 'test-id-1',
    });

    const result = await tool.handler(
      {
        parcelId: 'ERF-100',
        center: [18.4241, -33.9249],
      },
      { tenantId: 'tenant-test', userId: 'u1', traceId: 't1' } as any
    );

    assert.equal(calledGoogle, false, 'text-only mode must not call Google Places');
    const jsonBlock = result.content.find((c) => c.type === 'json') as { type: 'json'; data: Record<string, unknown> } | undefined;
    assert.ok(jsonBlock, 'expected json content block');
    assert.equal(jsonBlock.data.provider, 'osm');
    assert.equal(jsonBlock.data.displayContext, 'text-only');
    assert.equal(jsonBlock.data.googlePlacesRestricted, true);
    assert.equal(jsonBlock.data.requiresGoogleMapDisplay, false);
  });

  test('google-map mode queries /api/places/nearbySearch and flags requiresGoogleMapDisplay + Powered by Google attribution', async () => {
    const tool = createNeighborhoodProfileTool({
      fetch: (async () =>
        new Response(
          JSON.stringify({
            provider: 'google-places',
            places: [
              {
                id: 'p1',
                name: 'Gardens Primary',
                category: 'education',
                straightLineDistanceMeters: 300,
                routeDurationMinutes: 4,
                location: [18.424, -33.925],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )) as typeof fetch,
      now: () => new Date('2026-12-28T00:00:00Z'),
      newId: () => 'test-id-2',
    });

    const result = await tool.handler(
      {
        parcelId: 'ERF-100',
        center: [18.4241, -33.9249],
        outputMode: 'google-map',
      },
      { tenantId: 'tenant-test', userId: 'u1', traceId: 't1' } as any
    );

    const jsonBlock = result.content.find((c) => c.type === 'json') as { type: 'json'; data: Record<string, unknown> } | undefined;
    assert.ok(jsonBlock, 'expected json content block');
    assert.equal(jsonBlock.data.provider, 'google-places');
    assert.equal(jsonBlock.data.displayContext, 'google-map');
    assert.equal(jsonBlock.data.requiresGoogleMapDisplay, true);
    assert.equal(jsonBlock.data.attribution, 'Powered by Google');
  });
});

describe('Source contracts: Cache-Control no-store, PDF generator, and basemap isolation', () => {
  test('server.ts strips Places Firestore caching, enforces Cache-Control: no-store on Google media/tiles, and preserves solar 30-day cache deletion', () => {
    const serverSrc = readRepoFile('server.ts');

    // Verify Places endpoints no longer read/write _api_cache
    assert.ok(!serverSrc.includes('places_nearby_'), 'server.ts must not read/write places_nearby_* in _api_cache');
    assert.ok(!serverSrc.includes('place_detail_'), 'server.ts must not read/write place_detail_* in _api_cache');

    // Verify Solar 30-day cache deletion remains intact
    assert.ok(serverSrc.includes('solar_'), 'POST /api/maps/solar cache key must remain intact');
    assert.ok(serverSrc.includes('snap.ref.delete()'), 'POST /api/maps/solar 30-day explicit deletion must remain intact');

    // Verify no 7-day Cache-Control remains on Street View, and Google media/tile routes set no-store
    assert.ok(!serverSrc.includes('max-age=604800'), 'must not set 7-day Cache-Control on Street View');
    for (const routeMarker of [
      "app.get('/api/streetview/static'",
      "app.get('/api/maps/tiles/:session/:z/:x/:y'",
      "app.get('/api/maps/places/photo/:photoName'",
    ]) {
      const start = serverSrc.indexOf(routeMarker);
      assert.ok(start !== -1, `Expected route ${routeMarker} in server.ts`);
      const slice = serverSrc.slice(start, start + 2600);
      assert.ok(slice.includes("Cache-Control', 'no-store'"), `${routeMarker} must set Cache-Control: no-store`);
      assert.ok(!slice.includes('max-age=86400'), `${routeMarker} must not set 24h Cache-Control`);
    }
  });

  test('placesRoutes.ts never reads or writes placeCache and sets Cache-Control: no-store', () => {
    const placesSrc = readRepoFile('src/server/routes/placesRoutes.ts');
    assert.ok(!placesSrc.includes("collection('placeCache')"), 'placesRoutes.ts must never access Firestore placeCache');
    assert.ok(placesSrc.includes("res.setHeader('Cache-Control', 'no-store')"));
    assert.ok(placesSrc.includes('checkAndConsumePlacesQuota'));
  });

  test('pdfGenerator.ts never fetches /api/streetview/static and uses /api/map/static-thumbnail', () => {
    const pdfSrc = readRepoFile('src/utils/pdfGenerator.ts');
    assert.ok(!pdfSrc.includes('/api/streetview/static'), 'PDF export must never embed Google Street View imagery');
    assert.ok(pdfSrc.includes('/api/map/static-thumbnail'), 'PDF export must use /api/map/static-thumbnail');
  });

  test('GoogleTrafficSource does not mount a MapLibre raster source/layer over non-Google basemaps', () => {
    const googleSrc = readRepoFile('src/sources/GoogleMapsSource.ts');
    assert.ok(googleSrc.includes('mapLibreSource: null'), 'GoogleTrafficSource must not attach a MapLibre raster source');
    assert.ok(googleSrc.includes('mapLibreLayers: []'), 'GoogleTrafficSource must not attach MapLibre layers');
  });

  test('Map UI views pair Google Maps Content with GoogleMapsCanvas and Google attribution', () => {
    const mapPageSrc = readRepoFile('src/pages/app/MapPage.tsx');
    const nearbySrc = readRepoFile('src/components/map/GoogleNearbyPlaces.tsx');
    const popupSrc = readRepoFile('src/components/map/FeaturePopup.tsx');
    const parcelDetailSrc = readRepoFile('src/pages/app/ParcelDetailPage.tsx');

    assert.ok(mapPageSrc.includes('GoogleMapsCanvas'), 'MapPage must render GoogleMapsCanvas when Google Traffic is active');
    assert.ok(mapPageSrc.includes('basemapProvider="non-google"'), 'MapPage must pass basemapProvider="non-google" to FeaturePopup');
    assert.ok(nearbySrc.includes('GoogleMapsCanvas'), 'GoogleNearbyPlaces must pair places with GoogleMapsCanvas');
    assert.ok(nearbySrc.includes('Powered by Google'), 'GoogleNearbyPlaces must display Powered by Google attribution');
    assert.ok(popupSrc.includes('GoogleMapsCanvas'), 'FeaturePopup must isolate Street View modal in GoogleMapsCanvas when over non-google basemap');
    assert.ok(parcelDetailSrc.includes('GoogleMapsCanvas'), 'ParcelDetailPage must pair Street View with GoogleMapsCanvas');
  });
});
