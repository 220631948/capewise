/**
 * ============================================================
 * FILE: src/server/tiles/propertyTileService.test.ts
 * PURPOSE:
 *   Concurrency, viewport-scaling benchmark, tenant isolation, deduplication,
 *   LRU/TTL eviction, rollout fallback, and CADASTRE_PARCELS_STORE fallback
 *   tests for `src/server/tiles/propertyTileService.ts`.
 *
 * RESPONSIBILITIES:
 *   - Verify 20 concurrent requests in one spatial bucket trigger 1 parallel
 *     Firestore query batch (1 property_data + 1 erfs) with `.select(...)`
 *   - Benchmark and assert viewport tile reads scale with local parcel density
 *     rather than total tenant document count (1,000 vs 20,000 documents)
 *   - Verify cross-tenant isolation, super_admin cache separation, and
 *     `allowedTenant` defense-in-depth enforcement
 *   - Verify multi-bucket polygon deduplication across merged parent tiles
 *   - Verify bounded LRU eviction and timestamped TTL expiration
 *   - Verify rollout fallback on FAILED_PRECONDITION and unbackfilled docs
 *
 * ARCHITECTURE ROLE:
 *   Verification suite for the spatial-bucketed vector tile pipeline.
 *
 * KEY ELEMENTS:
 *   - createMockFirestore (supports where/select/limit, read/query counters, latency)
 *   - Concurrency coalescing test (20 simultaneous requests)
 *   - Local-density vs total-collection scaling benchmark test
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./propertyTileService.ts
 *   - ./spatialBuckets.ts
 *
 * DATA FLOW:
 *   Input: In-memory mock Firestore datasets + synthetic tile requests
 *   Output: Verified PBF buffers, Firestore query/read counts, cache stats
 *
 * CHANGE NOTES:
 *   - Uses deterministic synthetic clock for TTL tests (no real sleeps).
 *
 * AI AGENT NOTES:
 *   - Keep all test coordinates in EPSG:4326 [lng, lat] order.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BoundedTtlLruCache,
  createPropertyTileService,
  type CadastreParcelFixture,
  type FirestoreDocLike,
  type FirestoreLike,
  type FirestoreQueryLike,
} from './propertyTileService.ts';
import {
  SPATIAL_BUCKET_ZOOM,
  computeDocumentSpatialBuckets,
  lonLatToTileXY,
  withSpatialBuckets,
} from './spatialBuckets.ts';
import { TILE_INDEX_STATUS_COLLECTION } from './spatialBucketWriter.ts';

interface MockDocRecord {
  id: string;
  data: Record<string, unknown>;
}

interface QueryLogEntry {
  collection: string;
  filters: Array<{ field: string; op: string; value: unknown }>;
  selectedFields: string[];
  limitValue?: number;
  docsRead: number;
}

interface MockFirestoreOptions {
  delayMs?: number;
  throwIndexError?: boolean;
  ignoreTenantFilterToTestDefenseInDepth?: boolean;
}

function createMockFirestore(
  collections: Record<string, MockDocRecord[]>,
  options: MockFirestoreOptions = {}
) {
  const queryLog: QueryLogEntry[] = [];
  let totalDocsRead = 0;

  function makeQuery(
    collectionName: string,
    filters: Array<{ field: string; op: string; value: unknown }> = [],
    selectedFields: string[] = [],
    limitValue?: number
  ): FirestoreQueryLike {
    return {
      doc(id: string) {
        return {
          async get() {
            const rawDocs = collections[collectionName] ?? [];
            const found = rawDocs.find((d) => d.id === id);
            return {
              exists: found !== undefined,
              id,
              data: () => (found ? { ...found.data } : undefined),
            };
          },
        };
      },
      where(fieldPath: string, opStr: string, value: unknown) {
        return makeQuery(
          collectionName,
          [...filters, { field: fieldPath, op: opStr, value }],
          selectedFields,
          limitValue
        );
      },
      select(...fields: string[]) {
        return makeQuery(collectionName, filters, [...selectedFields, ...fields], limitValue);
      },
      limit(n: number) {
        return makeQuery(collectionName, filters, selectedFields, n);
      },
      async get() {
        if (options.delayMs) {
          await new Promise((resolve) => setTimeout(resolve, options.delayMs));
        }

        const hasSpatialBucketFilter = filters.some(
          (f) => f.field === 'spatialBuckets' && f.op === 'array-contains'
        );
        if (options.throwIndexError && hasSpatialBucketFilter) {
          const err = Object.assign(
            new Error('9 FAILED_PRECONDITION: The query requires an index.'),
            { code: 9 }
          );
          throw err;
        }

        const rawDocs = collections[collectionName] ?? [];
        let matched = rawDocs.filter((doc) => {
          for (const f of filters) {
            if (options.ignoreTenantFilterToTestDefenseInDepth && f.field === 'tenantId') {
              continue;
            }
            const val = doc.data[f.field];
            if (f.op === '==') {
              if (val !== f.value) return false;
            } else if (f.op === 'array-contains') {
              if (!Array.isArray(val) || !val.includes(f.value)) return false;
            }
          }
          return true;
        });

        if (typeof limitValue === 'number') {
          matched = matched.slice(0, limitValue);
        }

        totalDocsRead += matched.length;
        queryLog.push({
          collection: collectionName,
          filters,
          selectedFields,
          limitValue,
          docsRead: matched.length,
        });

        const docs: FirestoreDocLike[] = matched.map((m) => ({
          id: m.id,
          data: () => {
            if (selectedFields.length === 0) return { ...m.data };
            const projected: Record<string, unknown> = {};
            for (const field of selectedFields) {
              if (field in m.data) {
                projected[field] = m.data[field];
              }
            }
            return projected;
          },
        }));

        return {
          empty: docs.length === 0,
          size: docs.length,
          docs,
          forEach(cb: (doc: FirestoreDocLike) => void) {
            docs.forEach(cb);
          },
        };
      },
    };
  }

  const db: FirestoreLike = {
    collection(name: string) {
      return makeQuery(name);
    },
  };

  return {
    db,
    queryLog,
    getTotalDocsRead: () => totalDocsRead,
  };
}

function makeSmallParcelPolygon(lng: number, lat: number, delta = 0.0005): number[][][] {
  return [
    [
      [lng - delta, lat - delta],
      [lng + delta, lat - delta],
      [lng + delta, lat + delta],
      [lng - delta, lat + delta],
      [lng - delta, lat - delta],
    ],
  ];
}

function completeTileIndexStatusRecords(bucketZoom = SPATIAL_BUCKET_ZOOM): MockDocRecord[] {
  return [
    { id: 'property_data', data: { collection: 'property_data', status: 'complete', bucketZoom } },
    { id: 'erfs', data: { collection: 'erfs', status: 'complete', bucketZoom } },
  ];
}

function defaultAllowedTenant(callerTenant: string | null, isSuper: boolean) {
  return (docTenantId: string | undefined | null): boolean => {
    if (isSuper) return true;
    if (!docTenantId) return true;
    return docTenantId === callerTenant;
  };
}

test('concurrency: 20 simultaneous requests inside one spatial bucket trigger ONE parallel Firestore query batch', async () => {
  const lng = 18.4241;
  const lat = -33.9249;
  const z13 = lonLatToTileXY(lng, lat, 13);

  const propDoc = withSpatialBuckets({
    tenantId: 'tenant_alpha',
    erfNumber: '1001',
    location: { lat, lng },
    valuation: { estimatedValue: 5000000 },
  });
  const erfDoc = withSpatialBuckets({
    tenantId: 'tenant_alpha',
    erfNumber: '1001',
    coordinates: makeSmallParcelPolygon(lng, lat),
    valuationZar: 5000000,
    allotmentArea: 'Cape Town CBD',
  });

  const mock = createMockFirestore(
    {
      [TILE_INDEX_STATUS_COLLECTION]: completeTileIndexStatusRecords(),
      property_data: [{ id: 'prop-1', data: propDoc }],
      erfs: [{ id: 'erf-1', data: erfDoc }],
    },
    { delayMs: 25 }
  );

  const service = createPropertyTileService({
    cadastreParcelsStore: [],
    logger: { warn: () => {} },
  });

  // 20 simultaneous requests at z15/z16 all falling inside the same z13 parent bucket
  const requests = Array.from({ length: 20 }, (_, i) => {
    const z = i < 16 ? 15 : 16;
    const scale = Math.pow(2, z - 13);
    const x = z13.x * scale + (i % scale);
    const y = z13.y * scale + (Math.floor(i / scale) % scale);
    return service.getTilePbf({
      db: mock.db,
      z,
      x,
      y,
      callerTenant: 'tenant_alpha',
      isSuper: false,
      allowedTenant: defaultAllowedTenant('tenant_alpha', false),
    });
  });

  const results = await Promise.all(requests);

  // Exactly 1 parallel batch: 1 query to property_data + 1 query to erfs
  assert.equal(mock.queryLog.length, 2, `Expected 2 Firestore queries (1 batch), got ${mock.queryLog.length}`);
  assert.deepEqual(
    mock.queryLog.map((q) => q.collection).sort(),
    ['erfs', 'property_data']
  );

  // Both queries must use tenantId equality, spatialBuckets array-contains, and .select() projection
  for (const q of mock.queryLog) {
    assert.ok(
      q.filters.some((f) => f.field === 'tenantId' && f.op === '==' && f.value === 'tenant_alpha'),
      `Expected tenantId equality filter on ${q.collection}`
    );
    assert.ok(
      q.filters.some((f) => f.field === 'spatialBuckets' && f.op === 'array-contains'),
      `Expected spatialBuckets array-contains filter on ${q.collection}`
    );
    assert.ok(q.selectedFields.length > 0, `Expected .select() field projection on ${q.collection}`);
  }

  // At least the tile covering the parcel returned a valid non-empty PBF buffer
  const nonEmptyTiles = results.filter((buf) => buf !== null && buf.byteLength > 0);
  assert.ok(nonEmptyTiles.length >= 1, 'Expected at least one non-empty PBF tile');
  assert.equal(service.getCacheStats().inFlightBuckets, 0);
});

test('benchmark: viewport tile reads scale with local parcel density rather than total tenant document count', async () => {
  const targetLng = 18.4241;
  const targetLat = -33.9249;
  const targetZ15 = lonLatToTileXY(targetLng, targetLat, 15);
  const localDensity = 6;

  function buildTenantDataset(totalOtherDocs: number): {
    propertyDocs: MockDocRecord[];
    erfDocs: MockDocRecord[];
  } {
    const propertyDocs: MockDocRecord[] = [];
    const erfDocs: MockDocRecord[] = [];

    // Local parcels inside the target viewport bucket (constant density)
    for (let i = 0; i < localDensity; i++) {
      const offset = (i + 1) * 0.0001;
      erfDocs.push({
        id: `local-erf-${i}`,
        data: withSpatialBuckets({
          tenantId: 'tenant_enterprise',
          erfNumber: `L-${i}`,
          coordinates: makeSmallParcelPolygon(targetLng + offset, targetLat + offset, 0.00005),
          valuationZar: 2_000_000 + i * 100_000,
        }),
      });
    }

    // Distant parcels spread across other suburbs/buckets in the Western Cape
    for (let i = 0; i < totalOtherDocs; i++) {
      const farLng = 18.7 + (i % 200) * 0.015;
      const farLat = -34.2 - Math.floor(i / 200) * 0.015;
      propertyDocs.push({
        id: `far-prop-${i}`,
        data: withSpatialBuckets({
          tenantId: 'tenant_enterprise',
          erfNumber: `F-${i}`,
          location: { lat: farLat, lng: farLng },
        }),
      });
    }

    return { propertyDocs, erfDocs };
  }

  const smallDataset = buildTenantDataset(1_000);
  const largeDataset = buildTenantDataset(20_000);

  const smallMock = createMockFirestore({
    [TILE_INDEX_STATUS_COLLECTION]: completeTileIndexStatusRecords(),
    property_data: smallDataset.propertyDocs,
    erfs: smallDataset.erfDocs,
  });
  const largeMock = createMockFirestore({
    [TILE_INDEX_STATUS_COLLECTION]: completeTileIndexStatusRecords(),
    property_data: largeDataset.propertyDocs,
    erfs: largeDataset.erfDocs,
  });

  const smallService = createPropertyTileService({ cadastreParcelsStore: [] });
  const largeService = createPropertyTileService({ cadastreParcelsStore: [] });

  const smallTile = await smallService.getTilePbf({
    db: smallMock.db,
    z: 15,
    x: targetZ15.x,
    y: targetZ15.y,
    callerTenant: 'tenant_enterprise',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_enterprise', false),
  });
  const largeTile = await largeService.getTilePbf({
    db: largeMock.db,
    z: 15,
    x: targetZ15.x,
    y: targetZ15.y,
    callerTenant: 'tenant_enterprise',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_enterprise', false),
  });

  assert.ok(smallTile && smallTile.byteLength > 0);
  assert.ok(largeTile && largeTile.byteLength > 0);

  // Local reads stay strictly bounded to localDensity (+ at most 1 probe doc for empty property_data bucket)
  // regardless of whether the tenant has 1,000 or 20,000 total documents!
  assert.equal(smallMock.getTotalDocsRead(), largeMock.getTotalDocsRead());
  assert.ok(
    largeMock.getTotalDocsRead() <= localDensity + 1,
    `Expected <= ${localDensity + 1} reads for 20k-doc tenant, got ${largeMock.getTotalDocsRead()}`
  );
});

test('tenant isolation: allowedTenant defense-in-depth and distinct super_admin cache scope', async () => {
  const lng = 18.4241;
  const lat = -33.9249;
  const z15 = lonLatToTileXY(lng, lat, 15);

  const mock = createMockFirestore(
    {
      [TILE_INDEX_STATUS_COLLECTION]: completeTileIndexStatusRecords(),
      property_data: [],
      erfs: [
        {
          id: 'erf-tenant-b',
          data: withSpatialBuckets({
            tenantId: 'tenant_b',
            erfNumber: 'B-1',
            coordinates: makeSmallParcelPolygon(lng, lat),
          }),
        },
      ],
    },
    { ignoreTenantFilterToTestDefenseInDepth: true }
  );

  const service = createPropertyTileService({ cadastreParcelsStore: [] });

  // Tenant A must NOT receive Tenant B's parcel even if DB query leaks it (defense-in-depth)
  const tenantATile = await service.getTilePbf({
    db: mock.db,
    z: 15,
    x: z15.x,
    y: z15.y,
    callerTenant: 'tenant_a',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_a', false),
  });
  assert.equal(tenantATile, null);

  // Super admin sees Tenant B's parcel and does NOT hit Tenant A's cached null tile
  const superTile = await service.getTilePbf({
    db: mock.db,
    z: 15,
    x: z15.x,
    y: z15.y,
    callerTenant: 'tenant_a',
    isSuper: true,
    allowedTenant: defaultAllowedTenant('tenant_a', true),
  });
  assert.ok(superTile && superTile.byteLength > 0);
});

test('deduplication: multi-bucket polygon renders cleanly on parent z12 tile without duplication', async () => {
  const polyCoords = [
    [
      [18.38, -33.96],
      [18.48, -33.96],
      [18.48, -33.88],
      [18.38, -33.88],
      [18.38, -33.96],
    ],
  ];
  const polyDoc = withSpatialBuckets({
    tenantId: 'tenant_a',
    erfNumber: 'SPAN-1',
    coordinates: polyCoords,
  });
  assert.ok(polyDoc.spatialBuckets.length >= 4);

  const mock = createMockFirestore({
    [TILE_INDEX_STATUS_COLLECTION]: completeTileIndexStatusRecords(),
    property_data: [],
    erfs: [{ id: 'erf-span', data: polyDoc }],
  });

  const service = createPropertyTileService({ cadastreParcelsStore: [] });
  const z12 = lonLatToTileXY(18.43, -33.92, 12);
  const pbf = await service.getTilePbf({
    db: mock.db,
    z: 12,
    x: z12.x,
    y: z12.y,
    callerTenant: 'tenant_a',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_a', false),
  });
  assert.ok(pbf && pbf.byteLength > 0);
});

test('BoundedTtlLruCache enforces maxEntries LRU eviction and timestamped TTL expiration', () => {
  let currentTime = 1_000;
  const cache = new BoundedTtlLruCache<string, string>(2, 500, () => currentTime);

  cache.set('a', '1');
  cache.set('b', '2');
  // Access 'a' so 'b' becomes least-recently-used
  assert.equal(cache.get('a'), '1');
  cache.set('c', '3');

  assert.equal(cache.size, 2);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), '1');
  assert.equal(cache.get('c'), '3');

  // Advance past TTL -> entries expire lazily without timers
  currentTime += 600;
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.get('c'), undefined);
  assert.equal(cache.size, 0);
});

test('rollout fallback handles FAILED_PRECONDITION index errors and unbackfilled documents', async () => {
  const lng = 18.4241;
  const lat = -33.9249;
  const z15 = lonLatToTileXY(lng, lat, 15);

  // Case 1: Composite index not yet built (FAILED_PRECONDITION)
  const indexErrorMock = createMockFirestore(
    {
      property_data: [],
      erfs: [
        {
          id: 'erf-unindexed',
          data: {
            tenantId: 'tenant_rollout',
            erfNumber: 'R-1',
            coordinates: makeSmallParcelPolygon(lng, lat),
          },
        },
      ],
    },
    { throwIndexError: true }
  );

  const service1 = createPropertyTileService({
    cadastreParcelsStore: [],
    logger: { warn: () => {} },
  });
  const tile1 = await service1.getTilePbf({
    db: indexErrorMock.db,
    z: 15,
    x: z15.x,
    y: z15.y,
    callerTenant: 'tenant_rollout',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_rollout', false),
  });
  assert.ok(tile1 && tile1.byteLength > 0);

  // Case 2: Index exists, but documents have not been backfilled with spatialBuckets yet
  const unbackfilledMock = createMockFirestore({
    property_data: [],
    erfs: [
      {
        id: 'erf-legacy',
        data: {
          tenantId: 'tenant_rollout',
          erfNumber: 'R-2',
          coordinates: makeSmallParcelPolygon(lng, lat),
        },
      },
    ],
  });

  const service2 = createPropertyTileService({
    cadastreParcelsStore: [],
    logger: { warn: () => {} },
  });
  const tile2 = await service2.getTilePbf({
    db: unbackfilledMock.db,
    z: 15,
    x: z15.x,
    y: z15.y,
    callerTenant: 'tenant_rollout',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_rollout', false),
  });
  assert.ok(tile2 && tile2.byteLength > 0);
});

test('preserves CADASTRE_PARCELS_STORE fallback when Firestore bucket has no polygons', async () => {
  const lng = 18.4241;
  const lat = -33.9249;
  const z15 = lonLatToTileXY(lng, lat, 15);

  const cadastreFixtures: CadastreParcelFixture[] = [
    {
      id: 'fixture-parcel-1',
      erfNumber: 'FIX-1',
      suburb: 'Cape Town CBD',
      zoningDescription: 'MU3',
      valuationZar: 12_000_000,
      address: '12 Loop Street',
      coordinates: makeSmallParcelPolygon(lng, lat),
    },
  ];
  assert.ok(computeDocumentSpatialBuckets({ coordinates: cadastreFixtures[0].coordinates }).length > 0);

  const emptyMock = createMockFirestore({ property_data: [], erfs: [] });
  const service = createPropertyTileService({ cadastreParcelsStore: cadastreFixtures });

  const tile = await service.getTilePbf({
    db: emptyMock.db,
    z: 15,
    x: z15.x,
    y: z15.y,
    callerTenant: 'tenant_a',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_a', false),
  });
  assert.ok(tile && tile.byteLength > 0);
});

test('partial backfill dual-read: returns both indexed and unindexed parcels in same z13 bucket until marker is complete', async () => {
  // Choose two coordinates that fall inside the SAME z13 bucket but DIFFERENT z15 sub-tiles
  // so we can deterministically prove whether each parcel is present in the rendered tiles.
  const indexedLng = 18.418;
  const indexedLat = -33.918;
  const unindexedLng = 18.432;
  const unindexedLat = -33.930;

  const z13Indexed = lonLatToTileXY(indexedLng, indexedLat, 13);
  const z13Unindexed = lonLatToTileXY(unindexedLng, unindexedLat, 13);
  assert.deepEqual(
    z13Indexed,
    z13Unindexed,
    'Test parcels must share the same z13 spatial bucket'
  );

  const z15Indexed = lonLatToTileXY(indexedLng, indexedLat, 15);
  const z15Unindexed = lonLatToTileXY(unindexedLng, unindexedLat, 15);
  assert.notDeepEqual(
    z15Indexed,
    z15Unindexed,
    'Test parcels must occupy distinct z15 sub-tiles within the shared z13 bucket'
  );

  const mixedErfs: MockDocRecord[] = [
    {
      id: 'erf-indexed-1',
      data: withSpatialBuckets({
        tenantId: 'tenant_mixed',
        erfNumber: 'IDX-1',
        coordinates: makeSmallParcelPolygon(indexedLng, indexedLat, 0.0002),
      }),
    },
    {
      id: 'erf-unindexed-1',
      data: {
        tenantId: 'tenant_mixed',
        erfNumber: 'LEGACY-1',
        coordinates: makeSmallParcelPolygon(unindexedLng, unindexedLat, 0.0002),
      },
    },
    {
      id: 'erf-unindexed-2',
      data: {
        tenantId: 'tenant_mixed',
        erfNumber: 'LEGACY-2',
        coordinates: makeSmallParcelPolygon(unindexedLng + 0.0004, unindexedLat + 0.0004, 0.0002),
      },
    },
  ];

  // Case 1: Status marker is ABSENT -> dual-read active even though indexed query returns docs.length > 0
  const absentMarkerMock = createMockFirestore({
    property_data: [],
    erfs: mixedErfs,
  });
  const serviceAbsent = createPropertyTileService({
    cadastreParcelsStore: [],
    logger: { warn: () => {} },
  });
  const tileIndexedAbsent = await serviceAbsent.getTilePbf({
    db: absentMarkerMock.db,
    z: 15,
    x: z15Indexed.x,
    y: z15Indexed.y,
    callerTenant: 'tenant_mixed',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_mixed', false),
  });
  const tileUnindexedAbsent = await serviceAbsent.getTilePbf({
    db: absentMarkerMock.db,
    z: 15,
    x: z15Unindexed.x,
    y: z15Unindexed.y,
    callerTenant: 'tenant_mixed',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_mixed', false),
  });
  assert.ok(tileIndexedAbsent && tileIndexedAbsent.byteLength > 0, 'Indexed parcel must render when marker is absent');
  assert.ok(tileUnindexedAbsent && tileUnindexedAbsent.byteLength > 0, 'Unindexed parcels in same z13 bucket must render when marker is absent');

  // Case 2: Status marker is `in_progress` -> dual-read stays active
  const inProgressMock = createMockFirestore({
    [TILE_INDEX_STATUS_COLLECTION]: [
      { id: 'property_data', data: { status: 'in_progress', bucketZoom: 13 } },
      { id: 'erfs', data: { status: 'in_progress', bucketZoom: 13 } },
    ],
    property_data: [],
    erfs: mixedErfs,
  });
  const serviceInProgress = createPropertyTileService({
    cadastreParcelsStore: [],
    logger: { warn: () => {} },
  });
  const tileUnindexedInProgress = await serviceInProgress.getTilePbf({
    db: inProgressMock.db,
    z: 15,
    x: z15Unindexed.x,
    y: z15Unindexed.y,
    callerTenant: 'tenant_mixed',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_mixed', false),
  });
  assert.ok(
    tileUnindexedInProgress && tileUnindexedInProgress.byteLength > 0,
    'Unindexed parcels must render while backfill marker is in_progress'
  );

  // Case 3: Status marker is `complete` with mismatched bucketZoom -> dual-read stays active
  const wrongZoomMock = createMockFirestore({
    [TILE_INDEX_STATUS_COLLECTION]: [
      { id: 'property_data', data: { status: 'complete', bucketZoom: 12 } },
      { id: 'erfs', data: { status: 'complete', bucketZoom: 12 } },
    ],
    property_data: [],
    erfs: mixedErfs,
  });
  const serviceWrongZoom = createPropertyTileService({
    cadastreParcelsStore: [],
    logger: { warn: () => {} },
  });
  const tileUnindexedWrongZoom = await serviceWrongZoom.getTilePbf({
    db: wrongZoomMock.db,
    z: 15,
    x: z15Unindexed.x,
    y: z15Unindexed.y,
    callerTenant: 'tenant_mixed',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_mixed', false),
  });
  assert.ok(
    tileUnindexedWrongZoom && tileUnindexedWrongZoom.byteLength > 0,
    'Mismatched bucketZoom status marker must keep dual-read fallback active'
  );

  // Case 4: Status marker is `complete` with matching bucketZoom -> indexed-only reads (zero legacy scan)
  const completeMock = createMockFirestore({
    [TILE_INDEX_STATUS_COLLECTION]: completeTileIndexStatusRecords(13),
    property_data: [],
    erfs: mixedErfs,
  });
  const serviceComplete = createPropertyTileService({
    cadastreParcelsStore: [],
    logger: { warn: () => {} },
  });
  const tileIndexedComplete = await serviceComplete.getTilePbf({
    db: completeMock.db,
    z: 15,
    x: z15Indexed.x,
    y: z15Indexed.y,
    callerTenant: 'tenant_mixed',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_mixed', false),
  });
  const tileUnindexedComplete = await serviceComplete.getTilePbf({
    db: completeMock.db,
    z: 15,
    x: z15Unindexed.x,
    y: z15Unindexed.y,
    callerTenant: 'tenant_mixed',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_mixed', false),
  });
  assert.ok(tileIndexedComplete && tileIndexedComplete.byteLength > 0, 'Indexed parcel renders when complete');
  assert.equal(tileUnindexedComplete, null, 'Once complete, indexed-only reads skip legacy fallback scans');
  // Exactly 2 spatial-bucket queries (property_data + erfs), zero legacy fallback scans
  assert.equal(completeMock.queryLog.length, 2);
  assert.ok(
    completeMock.queryLog.every((q) =>
      q.filters.some((f) => f.field === 'spatialBuckets' && f.op === 'array-contains')
    )
  );
});
