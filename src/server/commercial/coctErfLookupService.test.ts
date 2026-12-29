/**
 * ============================================================
 * FILE: src/server/commercial/coctErfLookupService.test.ts
 * PURPOSE:
 *   Unit tests for CoCT erf lookup TTL coalescing cache, SQL suburb
 *   pushdown, geometry-free disambiguation, and parallel OBJECTID
 *   geometry + zoning enrichment.
 *
 * RESPONSIBILITIES:
 *   - Verify cache hits, single-flight coalescing, and non-caching of errors.
 *   - Verify SQL suburb pushdown (UPPER(OFC_SBRB_NAME) / UPPER(ALT_NAME))
 *     and resultRecordCount=5 when suburb is provided.
 *   - Verify returnGeometry=false on un-suburbed lookups for ambiguous and
 *     not_found responses with zero zoning requests.
 *   - Verify concurrent OBJECTID geometry and SL_LAND_PRCL_KEY zoning fetches
 *     on un-suburbed single-parcel matches, plus coordinate fallback when
 *     SL_LAND_PRCL_KEY is absent.
 *   - Verify BoundedTtlCoalescingCache LRU eviction and TTL semantics.
 *
 * ARCHITECTURE ROLE:
 *   Discovered automatically by `npm run test:discover` (tsx --test).
 *
 * KEY ELEMENTS:
 *   - lookupLiveCoctErf
 *   - clearCoctErfLookupCacheForTesting
 *   - CoctCadastreUnavailableError
 *   - BoundedTtlCoalescingCache
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./coctErfLookupService.ts
 *   - ../cache/boundedTtlCoalescingCache.ts
 *
 * DATA FLOW:
 *   Input: deterministic mocked fetch responses
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to verify TTL coalescing cache, SQL suburb pushdown,
 *     and parallel enrichment for coctErfLookupService.
 *
 * AI AGENT NOTES:
 *   - Always call clearCoctErfLookupCacheForTesting() in beforeEach/afterEach
 *     so tests remain strictly isolated.
 * ============================================================
 */

import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  lookupLiveCoctErf,
  clearCoctErfLookupCacheForTesting,
  CoctCadastreUnavailableError,
} from './coctErfLookupService.ts';
import { BoundedTtlCoalescingCache } from '../cache/boundedTtlCoalescingCache.ts';

const SAMPLE_POLYGON = {
  type: 'Polygon',
  coordinates: [
    [
      [18.46, -33.98],
      [18.462, -33.98],
      [18.462, -33.982],
      [18.46, -33.982],
      [18.46, -33.98],
    ],
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('coctErfLookupService: TTL coalescing cache, SQL pushdown, and parallel enrichment', () => {
  beforeEach(() => {
    clearCoctErfLookupCacheForTesting();
  });

  afterEach(() => {
    clearCoctErfLookupCacheForTesting();
  });

  test('returns cached found result on repeat lookup within TTL with zero additional fetchFn calls', async () => {
    let fetchCount = 0;
    const mockFetch = (async () => {
      fetchCount += 1;
      return jsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: SAMPLE_POLYGON,
            properties: {
              OBJECTID: 101,
              SG26_CODE: 'C01600070005544300000',
              SL_LAND_PRCL_KEY: 'LPK-55443',
              PRTY_NMBR: '55443',
              OFC_SBRB_NAME: 'CLAREMONT',
              ADR_NO: '12',
              STR_NAME: 'GROVE',
              LU_STR_NAME_TYPE: 'AVENUE',
              Shape__Area: 812.4,
              ZONING: 'GR2',
            },
          },
        ],
      });
    }) as typeof fetch;

    const first = await lookupLiveCoctErf(' 55443 ', ' claremont ', {
      fetchFn: mockFetch,
      bypassCache: false,
    });
    assert.equal(first.status, 'found');
    assert.equal(fetchCount, 1);

    const second = await lookupLiveCoctErf('55443', 'CLAREMONT', {
      fetchFn: mockFetch,
      bypassCache: false,
    });
    assert.deepEqual(second, first);
    assert.equal(fetchCount, 1, 'repeat lookup within TTL must trigger zero upstream calls');
  });

  test('coalesces two concurrent lookups for the same key into a single upstream ArcGIS request', async () => {
    let fetchCount = 0;
    let releaseUpstream!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseUpstream = resolve;
    });

    const mockFetch = (async () => {
      fetchCount += 1;
      await gate;
      return jsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: SAMPLE_POLYGON,
            properties: {
              OBJECTID: 202,
              SG26_CODE: 'C01600070001029000000',
              SL_LAND_PRCL_KEY: 'LPK-1029',
              PRTY_NMBR: '1029',
              OFC_SBRB_NAME: 'CAMPS BAY',
              Shape__Area: 950,
              ZONING: 'SR1',
            },
          },
        ],
      });
    }) as typeof fetch;

    const p1 = lookupLiveCoctErf('1029', 'camps bay', { fetchFn: mockFetch, bypassCache: false });
    const p2 = lookupLiveCoctErf(' 1029 ', 'CAMPS BAY', { fetchFn: mockFetch, bypassCache: false });

    // Allow microtasks to run so both callers enter getOrLoad before upstream resolves
    await Promise.resolve();
    assert.equal(fetchCount, 1, 'concurrent lookups must share a single in-flight upstream request');

    releaseUpstream();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.status, 'found');
    assert.deepEqual(r1, r2);
    assert.equal(fetchCount, 1);
  });

  test('does not cache CoctCadastreUnavailableError on 503 or timeout so the next call retries upstream', async () => {
    let attempt = 0;
    const mockFetch = (async () => {
      attempt += 1;
      if (attempt === 1) {
        return new Response('Service Unavailable', { status: 503 });
      }
      if (attempt === 2) {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }
      return jsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: SAMPLE_POLYGON,
            properties: {
              OBJECTID: 303,
              PRTY_NMBR: '7777',
              OFC_SBRB_NAME: 'SEA POINT',
              ZONING: 'GB1',
            },
          },
        ],
      });
    }) as typeof fetch;

    await assert.rejects(
      () => lookupLiveCoctErf('7777', 'SEA POINT', { fetchFn: mockFetch, bypassCache: false }),
      (err: unknown) => err instanceof CoctCadastreUnavailableError && err.statusCode === 503,
    );

    await assert.rejects(
      () => lookupLiveCoctErf('7777', 'SEA POINT', { fetchFn: mockFetch, bypassCache: false }),
      (err: unknown) => err instanceof CoctCadastreUnavailableError && err.code === 'COCT_CADASTRE_UNAVAILABLE',
    );

    const recovered = await lookupLiveCoctErf('7777', 'SEA POINT', {
      fetchFn: mockFetch,
      bypassCache: false,
    });
    assert.equal(recovered.status, 'found');
    assert.equal(attempt, 3, 'failed attempts must not be cached');
  });

  test('bypasses module-level cache by default when custom fetchFn is supplied or bypassCache is true', async () => {
    let fetchCount = 0;
    const mockFetch = (async () => {
      fetchCount += 1;
      return jsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: SAMPLE_POLYGON,
            properties: {
              OBJECTID: 404,
              PRTY_NMBR: '4040',
              OFC_SBRB_NAME: 'RONDEBOSCH',
              ZONING: 'SR1',
            },
          },
        ],
      });
    }) as typeof fetch;

    // Default behavior with custom fetchFn: bypasses cache for test isolation
    await lookupLiveCoctErf('4040', 'RONDEBOSCH', { fetchFn: mockFetch });
    await lookupLiveCoctErf('4040', 'RONDEBOSCH', { fetchFn: mockFetch });
    assert.equal(fetchCount, 2);

    // Explicit bypassCache: true bypasses even after warming cache
    await lookupLiveCoctErf('4040', 'RONDEBOSCH', { fetchFn: mockFetch, bypassCache: false });
    assert.equal(fetchCount, 3);
    await lookupLiveCoctErf('4040', 'RONDEBOSCH', { fetchFn: mockFetch, bypassCache: true });
    assert.equal(fetchCount, 4);
  });

  test('pushes SQL suburb filter into ArcGIS where clause with SQL escaping and resultRecordCount=5', async () => {
    const seenUrls: URL[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      seenUrls.push(new URL(String(input)));
      return jsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: SAMPLE_POLYGON,
            properties: {
              OBJECTID: 505,
              PRTY_NMBR: '8812',
              OFC_SBRB_NAME: "SIMON'S TOWN",
              ZONING: 'SR1',
            },
          },
        ],
      });
    }) as typeof fetch;

    const result = await lookupLiveCoctErf('8812', "Simon's Town", { fetchFn: mockFetch });
    assert.equal(result.status, 'found');
    assert.equal(seenUrls.length, 1);

    const params = seenUrls[0].searchParams;
    const where = params.get('where') || '';
    assert.ok(where.includes("PRTY_NMBR = '8812'"), `expected PRTY_NMBR filter in where: ${where}`);
    assert.ok(
      where.includes("(UPPER(OFC_SBRB_NAME) = 'SIMON''S TOWN' OR UPPER(ALT_NAME) = 'SIMON''S TOWN')"),
      `expected escaped SQL suburb pushdown in where: ${where}`,
    );
    assert.equal(params.get('resultRecordCount'), '5');
    assert.equal(params.get('returnGeometry'), 'true');
  });

  test('ambiguous un-suburbed lookup uses returnGeometry=false and issues zero zoning requests', async () => {
    const seenUrls: URL[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      seenUrls.push(new URL(String(input)));
      return jsonResponse({
        type: 'FeatureCollection',
        features: [
          { properties: { OBJECTID: 1, PRTY_NMBR: '1029', OFC_SBRB_NAME: 'SEA POINT' }, geometry: null },
          { properties: { OBJECTID: 2, PRTY_NMBR: '1029', OFC_SBRB_NAME: 'CAMPS BAY' }, geometry: null },
        ],
      });
    }) as typeof fetch;

    const result = await lookupLiveCoctErf('1029', undefined, { fetchFn: mockFetch });
    assert.equal(result.status, 'ambiguous');
    if (result.status !== 'ambiguous') return;
    assert.deepEqual(result.suburbs, ['CAMPS BAY', 'SEA POINT']);
    assert.equal(seenUrls.length, 1, 'must not issue geometry or zoning requests on ambiguous result');
    assert.equal(seenUrls[0].searchParams.get('returnGeometry'), 'false');
    assert.equal(seenUrls[0].searchParams.get('resultRecordCount'), '50');
    assert.ok(!seenUrls[0].pathname.includes('/Zoning/'), 'must issue zero zoning requests');
  });

  test('un-suburbed single-match lookup with blank ZONING and SL_LAND_PRCL_KEY fetches geometry and zoning concurrently', async () => {
    const seenUrls: URL[] = [];
    let geometryStarted = false;
    let zoningStarted = false;
    let bothStartedBeforeResolve = false;

    let resolveGeometry!: (res: Response) => void;
    let resolveZoning!: (res: Response) => void;

    const checkConcurrency = () => {
      if (geometryStarted && zoningStarted) {
        bothStartedBeforeResolve = true;
        resolveGeometry(
          jsonResponse({
            type: 'FeatureCollection',
            features: [{ type: 'Feature', geometry: SAMPLE_POLYGON, properties: { OBJECTID: 99123 } }],
          }),
        );
        resolveZoning(
          jsonResponse({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { SL_LAND_PRCL_KEY: 'LPK-55443', INT_ZONE_CODE: 'GR2' },
              },
            ],
          }),
        );
      }
    };

    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      seenUrls.push(url);

      // Phase 1: un-suburbed attribute-only query
      if (url.pathname.includes('/Property/FeatureServer/0/query') && url.searchParams.get('returnGeometry') === 'false') {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: null,
              properties: {
                OBJECTID: 99123,
                SG26_CODE: 'C01600070005544300000',
                SL_LAND_PRCL_KEY: 'LPK-55443',
                PRTY_NMBR: '55443',
                OFC_SBRB_NAME: 'CLAREMONT',
                Shape__Area: 812.4,
                ZONING: '',
              },
            },
          ],
        });
      }

      // Phase 2a: geometry fetch by OBJECTID
      if (url.pathname.includes('/Property/FeatureServer/0/query') && url.searchParams.get('returnGeometry') === 'true') {
        geometryStarted = true;
        return new Promise<Response>((resolve) => {
          resolveGeometry = resolve;
          checkConcurrency();
        });
      }

      // Phase 2b: zoning fetch by SL_LAND_PRCL_KEY
      if (url.pathname.includes('/Zoning/FeatureServer/0/query')) {
        zoningStarted = true;
        return new Promise<Response>((resolve) => {
          resolveZoning = resolve;
          checkConcurrency();
        });
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const result = await lookupLiveCoctErf('55443', undefined, {
      fetchFn: mockFetch,
      bypassCache: false,
    });

    assert.equal(bothStartedBeforeResolve, true, 'geometry and zoning requests must run concurrently');
    assert.equal(result.status, 'found');
    if (result.status !== 'found') return;
    assert.equal(result.parcel.zoning, 'GR2');
    assert.ok(result.parcel.coordinates);
    assert.equal(seenUrls.length, 3);

    const geomUrl = seenUrls.find(
      (u) => u.pathname.includes('/Property/') && u.searchParams.get('returnGeometry') === 'true',
    );
    assert.ok(geomUrl, 'expected OBJECTID geometry query');
    assert.equal(geomUrl.searchParams.get('where'), 'OBJECTID = 99123');
    assert.equal(geomUrl.searchParams.get('resultRecordCount'), '1');

    // Verify resolved suburb cache key was warmed so webhook follow-up hits cache with 0 upstream calls
    const webhookFollowup = await lookupLiveCoctErf('55443', 'CLAREMONT', {
      fetchFn: mockFetch,
      bypassCache: false,
    });
    assert.deepEqual(webhookFollowup, result);
    assert.equal(seenUrls.length, 3, 'suburb-warmed follow-up must hit cache with zero upstream calls');
  });

  test('falls back to coordinate-based zoning only when SL_LAND_PRCL_KEY is absent', async () => {
    const seenUrls: URL[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      seenUrls.push(url);

      if (url.pathname.includes('/Property/FeatureServer/0/query') && url.searchParams.get('returnGeometry') === 'false') {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: null,
              properties: {
                OBJECTID: 777,
                PRTY_NMBR: '1234',
                OFC_SBRB_NAME: 'NEWLANDS',
                ZONING: '',
              },
            },
          ],
        });
      }

      if (url.pathname.includes('/Property/FeatureServer/0/query') && url.searchParams.get('returnGeometry') === 'true') {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [{ type: 'Feature', geometry: SAMPLE_POLYGON, properties: { OBJECTID: 777 } }],
        });
      }

      if (url.pathname.includes('/Zoning/FeatureServer/0/query')) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [{ type: 'Feature', properties: { INT_ZONE_CODE: 'SR1' } }],
        });
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const result = await lookupLiveCoctErf('1234', undefined, { fetchFn: mockFetch });
    assert.equal(result.status, 'found');
    if (result.status !== 'found') return;
    assert.equal(result.parcel.zoning, 'SR1');
    assert.ok(result.parcel.coordinates);

    const zoningUrl = seenUrls.find((u) => u.pathname.includes('/Zoning/'));
    assert.ok(zoningUrl, 'expected coordinate-based zoning fallback query');
    assert.equal(zoningUrl.searchParams.get('geometryType'), 'esriGeometryPoint');
    assert.ok(zoningUrl.searchParams.get('geometry'), 'expected point geometry payload');
  });

  test('BoundedTtlCoalescingCache enforces maxEntries LRU cap and per-entry TTL expiration', async () => {
    const cache = new BoundedTtlCoalescingCache<string>(2, 60_000);
    cache.set('k1', 'v1');
    cache.set('k2', 'v2');
    // Touch k1 so k2 becomes least-recently-used
    assert.deepEqual(cache.get('k1'), { hit: true, value: 'v1' });
    cache.set('k3', 'v3');

    assert.equal(cache.size(), 2);
    assert.deepEqual(cache.get('k2'), { hit: false });
    assert.deepEqual(cache.get('k1'), { hit: true, value: 'v1' });
    assert.deepEqual(cache.get('k3'), { hit: true, value: 'v3' });

    // Short per-entry TTL expires quickly
    cache.set('short', 'val', 10);
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.deepEqual(cache.get('short'), { hit: false });
  });
});
