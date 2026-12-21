/**
 * ============================================================
 * FILE: src/server/routes/propertyTilesCache.test.ts
 * PURPOSE:
 *   Unit and regression test suite for PropertyTileCache covering
 *   in-flight request coalescing, tenant & super-admin cache isolation,
 *   parallel field-projected Firestore queries, shared CADASTRE_PARCELS_STORE
 *   fallback caching, stale-while-revalidate refresh without setTimeout,
 *   transient error recovery, bounded LRU eviction, and MVT PBF output.
 *
 * RESPONSIBILITIES:
 *   - Verify 20 concurrent cold-start requests trigger 1 Firestore batch and 1 geojsonvt build
 *   - Verify tenant queries filter by tenantId, drop cross-tenant docs via allowedTenant,
 *     and stay isolated from super_admin ('all') cache entries
 *   - Verify stale-while-revalidate serves warm tiles immediately, triggers at most 1
 *     background refresh, and never schedules setTimeout timers
 *   - Verify property_data and erfs run in parallel with .select() projections and
 *     fall back to cached CADASTRE_PARCELS_STORE features when no polygons exist
 *   - Verify failed in-flight promises clear in finally so subsequent requests recover
 *   - Verify LRU eviction caps cached tenant indexes at maxEntries
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` and `npx tsx --test`. Guards the
 *   GET /api/tiles/properties/:z/:x/:y.pbf cache layer against regressions.
 *
 * KEY ELEMENTS:
 *   - Fake Firestore query recorder (where, select, limit, get)
 *   - Concurrency, tenant isolation, SWR, parallel query, error recovery, and LRU tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - geojson-vt, vt-pbf
 *   - ./propertyTilesCache.ts
 *
 * DATA FLOW:
 *   Input:
 *     Injected fake Firestore collections, parcelsStore fixtures, and virtual clock
 *   Output:
 *     Assertions on query counts, projections, tenant boundaries, and PBF buffers
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created alongside PropertyTileCache extraction.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic with an injected clock (no real sleeps or timers).
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type * as GeoJSON from 'geojson';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import {
  PropertyTileCache,
  buildPropertyTileCacheKey,
  PROPERTY_DATA_SELECT_FIELDS,
  ERFS_SELECT_FIELDS,
  ERFS_QUERY_LIMIT,
  PROPERTY_TILES_CACHE_TTL_MS,
  type PropertyTilesFirestore,
  type PropertyTileQuery,
  type PropertyTileDocSnapshot,
  type PropertyTileCacheScope,
  type CadastreParcelFixtureLike,
  type GeojsonVtIndex,
} from './propertyTilesCache.ts';

interface RecordedQuery {
  collection: string;
  wheres: Array<[string, string, unknown]>;
  selects: string[];
  limitValue: number | null;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeScope(callerTenant: string | null, isSuper = false): PropertyTileCacheScope {
  return {
    callerTenant,
    isSuper,
    allowedTenant: (docTenantId: string | undefined | null): boolean => {
      if (isSuper) return true;
      if (!docTenantId) return true;
      return docTenantId === callerTenant;
    },
  };
}

function makeSnapshot(docs: Array<{ id: string; data: Record<string, unknown> }>) {
  const snapshots: PropertyTileDocSnapshot[] = docs.map((d) => ({
    id: d.id,
    data: () => d.data,
  }));
  return {
    forEach: (cb: (doc: PropertyTileDocSnapshot) => void) => {
      snapshots.forEach(cb);
    },
  };
}

const SAMPLE_POLYGON: number[][][] = [
  [
    [18.423, -33.924],
    [18.425, -33.924],
    [18.425, -33.926],
    [18.423, -33.926],
    [18.423, -33.924],
  ],
];

const SAMPLE_FALLBACK_PARCELS: CadastreParcelFixtureLike[] = [
  {
    id: 'fallback-erf-1',
    objectId: 101,
    erfNumber: '101',
    suburb: 'Cafda Village',
    zoningDescription: 'Single Residential 1',
    valuationZar: 1450000,
    address: '5 Retreat Road, Cafda Village',
    coordinates: SAMPLE_POLYGON,
  },
];

function createFakeDb(
  handler: (q: RecordedQuery) => Promise<ReturnType<typeof makeSnapshot>>
): { db: PropertyTilesFirestore; queries: RecordedQuery[] } {
  const queries: RecordedQuery[] = [];

  const db: PropertyTilesFirestore = {
    collection(collectionPath: string): PropertyTileQuery {
      const state: RecordedQuery = {
        collection: collectionPath,
        wheres: [],
        selects: [],
        limitValue: null,
      };

      const queryObj: PropertyTileQuery = {
        where(fieldPath: string, opStr: '==', value: unknown) {
          state.wheres.push([fieldPath, opStr, value]);
          return queryObj;
        },
        select(...fields: string[]) {
          state.selects.push(...fields);
          return queryObj;
        },
        limit(limit: number) {
          state.limitValue = limit;
          return queryObj;
        },
        get() {
          const snapshotRecord: RecordedQuery = {
            collection: state.collection,
            wheres: [...state.wheres],
            selects: [...state.selects],
            limitValue: state.limitValue,
          };
          queries.push(snapshotRecord);
          return handler(snapshotRecord);
        },
      };

      return queryObj;
    },
  };

  return { db, queries };
}

test('concurrency: 20 simultaneous cold-start requests run one Firestore batch and one geojsonvt build', async () => {
  const propDeferred = createDeferred<ReturnType<typeof makeSnapshot>>();
  const erfsDeferred = createDeferred<ReturnType<typeof makeSnapshot>>();

  const { db, queries } = createFakeDb(async (q) => {
    if (q.collection === 'property_data') return propDeferred.promise;
    if (q.collection === 'erfs') return erfsDeferred.promise;
    throw new Error(`Unexpected collection: ${q.collection}`);
  });

  let buildCount = 0;
  const cache = new PropertyTileCache({
    parcelsStore: SAMPLE_FALLBACK_PARCELS,
    createTileIndex: (geojson, opts) => {
      buildCount += 1;
      return new geojsonvt(geojson, opts);
    },
  });

  const scope = makeScope('tenant-alpha', false);
  const requests = Array.from({ length: 20 }, () => cache.getTileIndex(db, scope));

  assert.equal(cache.getInFlightCount(), 1, 'exactly one in-flight build should be active');

  propDeferred.resolve(
    makeSnapshot([
      {
        id: 'prop-1',
        data: {
          tenantId: 'tenant-alpha',
          coordinates: SAMPLE_POLYGON,
          erfNumber: '5001',
          valuation: { estimatedValue: 2500000 },
          risk: { totalScore: 15 },
          propertyType: 'Residential',
        },
      },
    ])
  );
  erfsDeferred.resolve(makeSnapshot([]));

  const results = await Promise.all(requests);

  assert.equal(queries.length, 2, 'should run exactly 1 property_data + 1 erfs query');
  assert.equal(
    queries.filter((q) => q.collection === 'property_data').length,
    1,
    'property_data should be queried once'
  );
  assert.equal(
    queries.filter((q) => q.collection === 'erfs').length,
    1,
    'erfs should be queried once'
  );
  assert.equal(buildCount, 1, 'new geojsonvt(...) should run exactly once');
  assert.equal(cache.getInFlightCount(), 0, 'in-flight map should be cleared after completion');

  for (const idx of results) {
    assert.strictEqual(idx, results[0], 'all 20 callers should receive the same coalesced index');
  }
});

test('tenant isolation: standard tenant queries filter by tenantId, drop foreign docs, and isolate from super_admin cache', async () => {
  assert.equal(buildPropertyTileCacheKey('tenant-a', false), 'property_data_tiles_tenant-a');
  assert.equal(buildPropertyTileCacheKey('tenant-a', true), 'property_data_tiles_all');
  assert.equal(buildPropertyTileCacheKey(null, true), 'property_data_tiles_all');
  assert.equal(buildPropertyTileCacheKey(null, false), 'property_data_tiles_public');

  const builtCollections: Record<string, GeoJSON.FeatureCollection> = {};

  const { db, queries } = createFakeDb(async (q) => {
    if (q.collection === 'property_data') {
      // Simulate a leaky store returning both tenant-a and tenant-b docs to verify
      // allowedTenant defense-in-depth in addition to the Firestore .where() filter.
      return makeSnapshot([
        {
          id: 'doc-a',
          data: {
            tenantId: 'tenant-a',
            coordinates: SAMPLE_POLYGON,
            erfNumber: 'A1',
            valuation: { estimatedValue: 1000000 },
            risk: { totalScore: 10 },
            propertyType: 'Residential',
          },
        },
        {
          id: 'doc-b',
          data: {
            tenantId: 'tenant-b',
            coordinates: SAMPLE_POLYGON,
            erfNumber: 'B1',
            valuation: { estimatedValue: 9000000 },
            risk: { totalScore: 50 },
            propertyType: 'Commercial',
          },
        },
      ]);
    }
    return makeSnapshot([]);
  });

  const builtKeys: string[] = [];
  const cache = new PropertyTileCache({
    parcelsStore: [],
    createTileIndex: (geojson) => {
      const key = `build-${builtKeys.length}`;
      builtKeys.push(key);
      builtCollections[key] = geojson;
      return { getTile: () => ({ key, featureCount: geojson.features.length }) };
    },
  });

  // 1. Standard tenant-a request
  const tenantIndex = await cache.getTileIndex(db, makeScope('tenant-a', false));
  const tenantPropQuery = queries.find((q) => q.collection === 'property_data');
  const tenantErfsQuery = queries.find((q) => q.collection === 'erfs');

  assert.deepEqual(tenantPropQuery?.wheres, [['tenantId', '==', 'tenant-a']]);
  assert.deepEqual(tenantErfsQuery?.wheres, [['tenantId', '==', 'tenant-a']]);

  const tenantFeatures = builtCollections['build-0'].features;
  assert.equal(tenantFeatures.length, 1, 'foreign tenant-b doc must be dropped by allowedTenant');
  assert.equal(tenantFeatures[0].properties?.id, 'doc-a');
  assert.equal(tenantFeatures[0].properties?.tenantId, 'tenant-a');

  // 2. Super-admin request (even if super-admin also carries tenantId='tenant-a')
  const superIndex = await cache.getTileIndex(db, makeScope('tenant-a', true));
  assert.notStrictEqual(superIndex, tenantIndex, 'super_admin must not share tenant-a cache entry');

  const superQueries = queries.slice(2);
  assert.equal(superQueries.length, 2);
  assert.deepEqual(superQueries[0].wheres, [], 'super_admin property_data query should not filter by tenantId');
  assert.deepEqual(superQueries[1].wheres, [], 'super_admin erfs query should not filter by tenantId');

  const superFeatures = builtCollections['build-1'].features;
  assert.equal(superFeatures.length, 2, 'super_admin sees both tenant-a and tenant-b features');

  // 3. Subsequent tenant-a hit still returns isolated tenantIndex (never polluted by super_admin)
  const tenantIndexAgain = await cache.getTileIndex(db, makeScope('tenant-a', false));
  assert.strictEqual(tenantIndexAgain, tenantIndex);
  assert.deepEqual(cache.getCachedKeys(), ['property_data_tiles_all', 'property_data_tiles_tenant-a']);
});

test('stale-while-revalidate: expired entry serves immediately, triggers at most one background refresh, and never uses setTimeout', async () => {
  let currentTime = 1_000_000;
  let refreshDeferred: Deferred<ReturnType<typeof makeSnapshot>> | null = null;
  let callBatch = 0;

  const { db, queries } = createFakeDb(async (q) => {
    if (q.collection === 'property_data') {
      callBatch += 1;
      if (callBatch === 1) {
        return makeSnapshot([
          { id: 'v1', data: { tenantId: 'tenant-swr', coordinates: SAMPLE_POLYGON, erfNumber: '1' } },
        ]);
      }
      refreshDeferred = createDeferred<ReturnType<typeof makeSnapshot>>();
      return refreshDeferred.promise;
    }
    return makeSnapshot([]);
  });

  let buildNum = 0;
  const cache = new PropertyTileCache({
    parcelsStore: [],
    now: () => currentTime,
    ttlMs: PROPERTY_TILES_CACHE_TTL_MS,
    createTileIndex: () => {
      buildNum += 1;
      const version = buildNum;
      return { getTile: () => ({ version }) };
    },
  });

  // Spy on globalThis.setTimeout to guarantee zero setTimeout eviction timers are created
  const originalSetTimeout = globalThis.setTimeout;
  let setTimeoutCalls = 0;
  globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
    setTimeoutCalls += 1;
    return originalSetTimeout(...args);
  }) as typeof setTimeout;

  try {
    const scope = makeScope('tenant-swr', false);
    const v1Index = await cache.getTileIndex(db, scope);
    assert.deepEqual(v1Index.getTile(0, 0, 0), { version: 1 });
    assert.equal(setTimeoutCalls, 0, 'cold build must not schedule setTimeout');

    // Advance clock past 15-minute TTL
    currentTime += PROPERTY_TILES_CACHE_TTL_MS + 1;

    // Issue 10 concurrent requests against the expired entry
    const staleResults = await Promise.all(
      Array.from({ length: 10 }, () => cache.getTileIndex(db, scope))
    );

    // All 10 return immediately with warm v1 index while background refresh is still pending
    for (const idx of staleResults) {
      assert.strictEqual(idx, v1Index, 'stale requests must immediately receive warm index');
    }
    assert.equal(
      queries.filter((q) => q.collection === 'property_data').length,
      2,
      'must trigger at most one background refresh despite 10 stale requests'
    );
    assert.equal(setTimeoutCalls, 0, 'SWR refresh must not schedule setTimeout');

    // Complete background refresh
    assert.ok(refreshDeferred, 'background refresh should be in flight');
    refreshDeferred.resolve(
      makeSnapshot([
        { id: 'v2', data: { tenantId: 'tenant-swr', coordinates: SAMPLE_POLYGON, erfNumber: '2' } },
      ])
    );

    // Allow microtasks to settle
    await new Promise((resolve) => originalSetTimeout(resolve, 10));

    const v2Index = await cache.getTileIndex(db, scope);
    assert.notStrictEqual(v2Index, v1Index, 'subsequent request should receive refreshed v2 index');
    assert.deepEqual(v2Index.getTile(0, 0, 0), { version: 2 });
    assert.equal(setTimeoutCalls, 0, 'no setTimeout calls should ever occur');
  } finally {
    globalThis.setTimeout = originalSetTimeout;
  }
});

test('parallel queries, .select() projections, and shared CADASTRE_PARCELS_STORE fallback', async () => {
  const propDeferred = createDeferred<ReturnType<typeof makeSnapshot>>();
  const erfsDeferred = createDeferred<ReturnType<typeof makeSnapshot>>();
  const startedCollections: string[] = [];

  const { db, queries } = createFakeDb(async (q) => {
    startedCollections.push(q.collection);
    if (q.collection === 'property_data') return propDeferred.promise;
    if (q.collection === 'erfs') return erfsDeferred.promise;
    throw new Error(`Unexpected collection: ${q.collection}`);
  });

  // Track how many times parcel fixture coordinates are read to verify shared public cache
  let parcelGetterReads = 0;
  const instrumentedParcels: CadastreParcelFixtureLike[] = SAMPLE_FALLBACK_PARCELS.map((p) => ({
    ...p,
    get coordinates() {
      parcelGetterReads += 1;
      return p.coordinates;
    },
  }));

  const capturedGeoJsons: GeoJSON.FeatureCollection[] = [];
  const cache = new PropertyTileCache({
    parcelsStore: instrumentedParcels,
    createTileIndex: (geojson, opts) => {
      capturedGeoJsons.push(geojson);
      return new geojsonvt(geojson, opts);
    },
  });

  // Start build for tenant-1 (will only return a Point, no Polygons -> triggers fallback)
  const build1Promise = cache.getTileIndex(db, makeScope('tenant-1', false));

  // Before either Firestore query resolves, BOTH queries must already have been initiated in parallel
  assert.deepEqual(
    startedCollections,
    ['property_data', 'erfs'],
    'property_data and erfs must be queried concurrently via Promise.all'
  );

  const propQuery = queries.find((q) => q.collection === 'property_data');
  const erfsQuery = queries.find((q) => q.collection === 'erfs');

  assert.deepEqual(propQuery?.selects, [...PROPERTY_DATA_SELECT_FIELDS]);
  assert.deepEqual(erfsQuery?.selects, [...ERFS_SELECT_FIELDS]);
  assert.equal(erfsQuery?.limitValue, ERFS_QUERY_LIMIT);

  propDeferred.resolve(
    makeSnapshot([
      {
        id: 'pt-1',
        data: {
          tenantId: 'tenant-1',
          location: { lat: -33.925, lng: 18.424 },
          erfNumber: 'PT1',
          valuation: { estimatedValue: 500000 },
          risk: { totalScore: 5 },
          propertyType: 'Residential',
        },
      },
    ])
  );
  erfsDeferred.resolve(makeSnapshot([]));

  const tileIndex = await build1Promise;

  // Verify Point + fallback Polygon from CADASTRE_PARCELS_STORE
  assert.equal(capturedGeoJsons[0].features.length, 2);
  assert.equal(capturedGeoJsons[0].features[0].geometry.type, 'Point');
  assert.equal(capturedGeoJsons[0].features[1].geometry.type, 'Polygon');
  assert.equal(capturedGeoJsons[0].features[1].properties?.id, 'fallback-erf-1');
  assert.equal(capturedGeoJsons[0].features[1].properties?.tenantId, '');
  assert.equal(parcelGetterReads, 1, 'CADASTRE_PARCELS_STORE should be converted once');

  // Verify real geojson-vt + vt-pbf encoding and empty tile behavior
  const z = 14;
  const n = 2 ** z;
  const tileX = Math.floor(((18.424 + 180) / 360) * n);
  const latRad = (-33.925 * Math.PI) / 180;
  const tileY = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  const nonEmptyTile = tileIndex.getTile(z, tileX, tileY);
  assert.ok(nonEmptyTile, 'Cape Town tile should be populated');
  const pbf = Buffer.from(vtpbf.fromGeojsonVt({ properties: nonEmptyTile as Parameters<typeof vtpbf.fromGeojsonVt>[0][string] }));
  assert.ok(pbf.byteLength > 0, 'encoded MVT protobuf buffer should be non-empty');
  assert.equal(tileIndex.getTile(z, 0, 0), null, 'unrelated tile should return null (204)');

  // Second tenant also needing fallback should reuse shared public cache without re-reading parcelsStore
  const { db: db2 } = createFakeDb(async () => makeSnapshot([]));
  await cache.getTileIndex(db2, makeScope('tenant-2', false));
  assert.equal(parcelGetterReads, 1, 'second tenant build must reuse shared public parcel cache');
});

test('transient failure recovery: failed in-flight promise clears in finally and does not poison cache', async () => {
  let attempt = 0;
  const warnings: unknown[] = [];

  const { db } = createFakeDb(async (q) => {
    if (attempt === 0) {
      throw new Error(`Transient Firestore outage on ${q.collection}`);
    }
    if (q.collection === 'property_data') {
      return makeSnapshot([
        { id: 'recovered', data: { tenantId: 'tenant-err', coordinates: SAMPLE_POLYGON, erfNumber: 'R1' } },
      ]);
    }
    return makeSnapshot([]);
  });

  const cache = new PropertyTileCache({
    parcelsStore: [],
    logger: { warn: (...args) => warnings.push(args) },
    createTileIndex: (geojson) => ({ getTile: () => ({ count: geojson.features.length }) }),
  });

  const scope = makeScope('tenant-err', false);

  await assert.rejects(() => cache.getTileIndex(db, scope), /Transient Firestore outage/);
  assert.equal(cache.getInFlightCount(), 0, 'failed in-flight promise must be cleared immediately');
  assert.deepEqual(cache.getCachedKeys(), [], 'failed build must not populate cache');

  // Retry succeeds cleanly
  attempt = 1;
  const recoveredIndex = await cache.getTileIndex(db, scope);
  assert.deepEqual(recoveredIndex.getTile(0, 0, 0), { count: 1 });
  assert.ok(warnings.length > 0);
});

test('bounded LRU eviction caps cached tenant indexes and evicts least-recently-used key', async () => {
  const { db } = createFakeDb(async () => makeSnapshot([]));

  const cache = new PropertyTileCache({
    parcelsStore: SAMPLE_FALLBACK_PARCELS,
    maxEntries: 2,
    createTileIndex: (): GeojsonVtIndex => ({ getTile: () => null }),
  });

  await cache.getTileIndex(db, makeScope('tenant-1', false));
  await cache.getTileIndex(db, makeScope('tenant-2', false));
  assert.deepEqual(cache.getCachedKeys(), [
    'property_data_tiles_tenant-1',
    'property_data_tiles_tenant-2',
  ]);

  // Touch tenant-1 so tenant-2 becomes LRU
  await cache.getTileIndex(db, makeScope('tenant-1', false));
  assert.deepEqual(cache.getCachedKeys(), [
    'property_data_tiles_tenant-2',
    'property_data_tiles_tenant-1',
  ]);

  // Inserting tenant-3 evicts tenant-2 (LRU)
  await cache.getTileIndex(db, makeScope('tenant-3', false));
  assert.deepEqual(cache.getCachedKeys(), [
    'property_data_tiles_tenant-1',
    'property_data_tiles_tenant-3',
  ]);
});
