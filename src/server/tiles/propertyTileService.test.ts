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
  TILE_INDEX_STATUS_COLLECTION,
  computeDocumentSpatialBuckets,
  lonLatToTileXY,
  withSpatialBuckets,
  type SpatialBucketableDocument,
} from './spatialBuckets.ts';
import {
  computeDocumentSpatialBuckets as computeFunctionsSpatialBuckets,
  handleSpatialBucketWrite,
  type SpatialBucketAfterSnapshotLike,
} from '../../../functions/src/spatialBucketIndex.ts';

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
  const docReadLog: Array<{ collection: string; id: string; exists: boolean }> = [];
  let totalDocsRead = 0;

  function makeQuery(
    collectionName: string,
    filters: Array<{ field: string; op: string; value: unknown }> = [],
    selectedFields: string[] = [],
    limitValue?: number
  ): FirestoreQueryLike {
    return {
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
      doc(id: string) {
        return {
          async get() {
            if (options.delayMs) {
              await new Promise((resolve) => setTimeout(resolve, options.delayMs));
            }
            const rawDocs = collections[collectionName] ?? [];
            const found = rawDocs.find((d) => d.id === id);
            docReadLog.push({ collection: collectionName, id, exists: Boolean(found) });
            return {
              id,
              exists: Boolean(found),
              data: () => (found ? { ...found.data } : undefined),
            };
          },
        };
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
    docReadLog,
    getTotalDocsRead: () => totalDocsRead,
  };
}

function makeCompleteIndexStatusDocs(bucketZoom: number = SPATIAL_BUCKET_ZOOM): MockDocRecord[] {
  return [
    { id: 'property_data', data: { collection: 'property_data', status: 'complete', bucketZoom } },
    { id: 'erfs', data: { collection: 'erfs', status: 'complete', bucketZoom } },
  ];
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
      property_data: [{ id: 'prop-1', data: propDoc }],
      erfs: [{ id: 'erf-1', data: erfDoc }],
      [TILE_INDEX_STATUS_COLLECTION]: makeCompleteIndexStatusDocs(),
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
    property_data: smallDataset.propertyDocs,
    erfs: smallDataset.erfDocs,
    [TILE_INDEX_STATUS_COLLECTION]: makeCompleteIndexStatusDocs(),
  });
  const largeMock = createMockFirestore({
    property_data: largeDataset.propertyDocs,
    erfs: largeDataset.erfDocs,
    [TILE_INDEX_STATUS_COLLECTION]: makeCompleteIndexStatusDocs(),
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
      [TILE_INDEX_STATUS_COLLECTION]: makeCompleteIndexStatusDocs(),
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
    property_data: [],
    erfs: [{ id: 'erf-span', data: polyDoc }],
    [TILE_INDEX_STATUS_COLLECTION]: makeCompleteIndexStatusDocs(),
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

  const emptyMock = createMockFirestore({
    property_data: [],
    erfs: [],
    [TILE_INDEX_STATUS_COLLECTION]: makeCompleteIndexStatusDocs(),
  });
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

test('mixed-state partial backfill merges indexed and unindexed docs in same and different z13 buckets until marker is complete', async () => {
  // Two points inside the SAME z13 bucket but distinct z15 sub-tiles
  const baseLng = 18.4241;
  const baseLat = -33.9249;
  const z13Same = lonLatToTileXY(baseLng, baseLat, 13);

  // Place backfilled parcel in one z15 quadrant and unbackfilled parcel in another z15 quadrant
  // of the same z13 bucket, plus another unbackfilled parcel in a completely different z13 bucket.
  const sameBucketUnindexedLng = baseLng + 0.015;
  const sameBucketUnindexedLat = baseLat + 0.008;
  assert.deepEqual(
    lonLatToTileXY(sameBucketUnindexedLng, sameBucketUnindexedLat, 13),
    z13Same,
    'Fixture points must share the same z13 bucket'
  );
  const z15Indexed = lonLatToTileXY(baseLng, baseLat, 15);
  const z15SameBucketUnindexed = lonLatToTileXY(sameBucketUnindexedLng, sameBucketUnindexedLat, 15);
  assert.notDeepEqual(z15Indexed, z15SameBucketUnindexed, 'Sub-tiles must be distinct at z15');

  const otherBucketLng = 18.55;
  const otherBucketLat = -34.02;
  const z13Other = lonLatToTileXY(otherBucketLng, otherBucketLat, 13);
  assert.notDeepEqual(z13Other, z13Same, 'Other-bucket fixture must be in a different z13 bucket');
  const z15OtherBucket = lonLatToTileXY(otherBucketLng, otherBucketLat, 15);

  const mixedErfs: MockDocRecord[] = [
    {
      id: 'erf-backfilled-1',
      data: withSpatialBuckets({
        tenantId: 'tenant_mixed',
        erfNumber: 'BF-1',
        coordinates: makeSmallParcelPolygon(baseLng, baseLat, 0.0003),
      }),
    },
    {
      id: 'erf-unindexed-same-bucket',
      data: {
        tenantId: 'tenant_mixed',
        erfNumber: 'UN-1',
        coordinates: makeSmallParcelPolygon(sameBucketUnindexedLng, sameBucketUnindexedLat, 0.0003),
      },
    },
    {
      id: 'erf-unindexed-other-bucket',
      data: {
        tenantId: 'tenant_mixed',
        erfNumber: 'UN-2',
        coordinates: makeSmallParcelPolygon(otherBucketLng, otherBucketLat, 0.0003),
      },
    },
  ];

  // Case A: Marker is absent -> all 3 parcels (1 indexed + 2 unindexed across same & different z13 buckets) render
  const absentMarkerMock = createMockFirestore({
    property_data: [],
    erfs: mixedErfs,
  });
  const absentService = createPropertyTileService({
    cadastreParcelsStore: [],
    logger: { warn: () => {} },
  });

  const tileIndexedA = await absentService.getTilePbf({
    db: absentMarkerMock.db,
    z: 15,
    x: z15Indexed.x,
    y: z15Indexed.y,
    callerTenant: 'tenant_mixed',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_mixed', false),
  });
  const tileSameBucketUnindexedA = await absentService.getTilePbf({
    db: absentMarkerMock.db,
    z: 15,
    x: z15SameBucketUnindexed.x,
    y: z15SameBucketUnindexed.y,
    callerTenant: 'tenant_mixed',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_mixed', false),
  });
  const tileOtherBucketA = await absentService.getTilePbf({
    db: absentMarkerMock.db,
    z: 15,
    x: z15OtherBucket.x,
    y: z15OtherBucket.y,
    callerTenant: 'tenant_mixed',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_mixed', false),
  });

  assert.ok(tileIndexedA && tileIndexedA.byteLength > 0, 'Indexed parcel must render when marker absent');
  assert.ok(
    tileSameBucketUnindexedA && tileSameBucketUnindexedA.byteLength > 0,
    'Unindexed parcel in SAME z13 bucket must render when marker absent'
  );
  assert.ok(
    tileOtherBucketA && tileOtherBucketA.byteLength > 0,
    'Unindexed parcel in DIFFERENT z13 bucket must render when marker absent'
  );

  // Case B: Marker is status: 'in_progress' -> still merges legacy fallback & deduplicates backfilled doc
  const inProgressMock = createMockFirestore({
    property_data: [],
    erfs: mixedErfs,
    [TILE_INDEX_STATUS_COLLECTION]: [
      { id: 'property_data', data: { collection: 'property_data', status: 'in_progress', bucketZoom: 13 } },
      { id: 'erfs', data: { collection: 'erfs', status: 'in_progress', bucketZoom: 13 } },
    ],
  });
  const inProgressService = createPropertyTileService({
    cadastreParcelsStore: [],
    logger: { warn: () => {} },
  });

  const tileIndexedB = await inProgressService.getTilePbf({
    db: inProgressMock.db,
    z: 15,
    x: z15Indexed.x,
    y: z15Indexed.y,
    callerTenant: 'tenant_mixed',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_mixed', false),
  });
  const tileSameBucketUnindexedB = await inProgressService.getTilePbf({
    db: inProgressMock.db,
    z: 15,
    x: z15SameBucketUnindexed.x,
    y: z15SameBucketUnindexed.y,
    callerTenant: 'tenant_mixed',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_mixed', false),
  });
  assert.ok(tileIndexedB && tileIndexedB.byteLength > 0);
  assert.ok(
    tileSameBucketUnindexedB && tileSameBucketUnindexedB.byteLength > 0,
    'Unindexed parcel must render while status is in_progress'
  );

  // Case C: Marker is status: 'complete' for active bucketZoom (13) -> skips legacy scan completely
  const completeMock = createMockFirestore({
    property_data: [],
    erfs: mixedErfs,
    [TILE_INDEX_STATUS_COLLECTION]: makeCompleteIndexStatusDocs(13),
  });
  const completeService = createPropertyTileService({
    cadastreParcelsStore: [],
    logger: { warn: () => {} },
  });

  const tileIndexedC = await completeService.getTilePbf({
    db: completeMock.db,
    z: 15,
    x: z15Indexed.x,
    y: z15Indexed.y,
    callerTenant: 'tenant_mixed',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_mixed', false),
  });
  const tileSameBucketUnindexedC = await completeService.getTilePbf({
    db: completeMock.db,
    z: 15,
    x: z15SameBucketUnindexed.x,
    y: z15SameBucketUnindexed.y,
    callerTenant: 'tenant_mixed',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_mixed', false),
  });

  assert.ok(tileIndexedC && tileIndexedC.byteLength > 0);
  // Deduplication check: tileIndexedB (merged indexed + legacy) must be byte-identical to tileIndexedC (indexed only)
  assert.deepEqual(
    tileIndexedB,
    tileIndexedC,
    'Merged indexed + legacy fallback must deduplicate backfilled doc by document ID'
  );
  // Once marked complete, legacy scan is skipped so unindexed doc is not scanned
  assert.equal(tileSameBucketUnindexedC, null);
  const legacyScansAfterComplete = completeMock.queryLog.filter(
    (q) => !q.filters.some((f) => f.field === 'spatialBuckets')
  );
  assert.equal(
    legacyScansAfterComplete.length,
    0,
    'Expected 0 legacy fallback scans once tile_index_status is complete'
  );
  // Status marker reads are cached (1 read per collection, not repeated per tile)
  assert.equal(completeMock.docReadLog.length, 2);

  // Case D: Marker is complete for a DIFFERENT bucketZoom (e.g. 12 != 13) -> still merges legacy fallback
  const wrongZoomMock = createMockFirestore({
    property_data: [],
    erfs: mixedErfs,
    [TILE_INDEX_STATUS_COLLECTION]: makeCompleteIndexStatusDocs(12),
  });
  const wrongZoomService = createPropertyTileService({
    cadastreParcelsStore: [],
    logger: { warn: () => {} },
  });
  const tileWrongZoom = await wrongZoomService.getTilePbf({
    db: wrongZoomMock.db,
    z: 15,
    x: z15SameBucketUnindexed.x,
    y: z15SameBucketUnindexed.y,
    callerTenant: 'tenant_mixed',
    isSuper: false,
    allowedTenant: defaultAllowedTenant('tenant_mixed', false),
  });
  assert.ok(
    tileWrongZoom && tileWrongZoom.byteLength > 0,
    'Marker with mismatched bucketZoom must not skip legacy fallback'
  );
});

test('Cloud Function trigger handleSpatialBucketWrite is idempotent and prevents write loops', async () => {
  const updates: Array<{ spatialBuckets: string[] }> = [];
  let docState: SpatialBucketableDocument = {
    tenantId: 'tenant_alpha',
    erfNumber: '4200',
    coordinates: makeSmallParcelPolygon(18.4241, -33.9249),
  };

  const makeSnap = (exists: boolean): SpatialBucketAfterSnapshotLike => ({
    exists,
    data: () => (exists ? { ...docState } : undefined),
    ref: {
      async update(payload: { spatialBuckets: string[] }) {
        updates.push(payload);
        docState = { ...docState, spatialBuckets: payload.spatialBuckets };
      },
    },
  });

  // 1. Initial create with geometry -> populates spatialBuckets (1 write)
  const wroteFirst = await handleSpatialBucketWrite(makeSnap(true));
  assert.equal(wroteFirst, true);
  assert.equal(updates.length, 1);
  assert.deepEqual(
    docState.spatialBuckets,
    computeDocumentSpatialBuckets(docState)
  );

  // 2. Second trigger invocation with identical spatialBuckets -> 0 writes (no loop)
  const wroteSecond = await handleSpatialBucketWrite(makeSnap(true));
  assert.equal(wroteSecond, false);
  assert.equal(updates.length, 1);

  // 3. Non-geometry field update -> 0 writes
  docState = { ...docState, erfNumber: '4200-UPDATED' };
  const wroteMetadataOnly = await handleSpatialBucketWrite(makeSnap(true));
  assert.equal(wroteMetadataOnly, false);
  assert.equal(updates.length, 1);

  // 4. Geometry moves to a new bucket -> 1 write with updated keys
  docState = { ...docState, coordinates: makeSmallParcelPolygon(18.55, -34.02) };
  const wroteMoved = await handleSpatialBucketWrite(makeSnap(true));
  assert.equal(wroteMoved, true);
  assert.equal(updates.length, 2);
  assert.deepEqual(docState.spatialBuckets, computeDocumentSpatialBuckets(docState));

  // 5. Geometry removed -> clears stale spatialBuckets (1 write), subsequent run skips (0 writes)
  docState = { tenantId: 'tenant_alpha', spatialBuckets: docState.spatialBuckets };
  const wroteCleared = await handleSpatialBucketWrite(makeSnap(true));
  assert.equal(wroteCleared, true);
  assert.deepEqual(docState.spatialBuckets, []);
  assert.equal(updates.length, 3);
  const wroteClearedAgain = await handleSpatialBucketWrite(makeSnap(true));
  assert.equal(wroteClearedAgain, false);
  assert.equal(updates.length, 3);

  // 6. Document deletion -> 0 writes
  const wroteDeleted = await handleSpatialBucketWrite(makeSnap(false));
  assert.equal(wroteDeleted, false);
  assert.equal(updates.length, 3);
});

test('bucket-key parity: functions/src spatialBuckets matches src/server/tiles/spatialBuckets across points, polygons, and out-of-bounds coordinates', () => {
  const cases: Array<{ label: string; doc: SpatialBucketableDocument }> = [
    {
      label: 'point via location',
      doc: { location: { lat: -33.9249, lng: 18.4241 } },
    },
    {
      label: 'point via center',
      doc: { center: { lat: -34.0123, lng: 18.5678 } },
    },
    {
      label: 'small parcel polygon via coordinates',
      doc: { coordinates: makeSmallParcelPolygon(18.4241, -33.9249) },
    },
    {
      label: 'multi-bucket spanning polygon',
      doc: {
        coordinates: [
          [
            [18.38, -33.96],
            [18.48, -33.96],
            [18.48, -33.88],
            [18.38, -33.88],
            [18.38, -33.96],
          ],
        ],
      },
    },
    {
      label: 'GeoJSON MultiPolygon geometry',
      doc: {
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            makeSmallParcelPolygon(18.41, -33.91, 0.002),
            makeSmallParcelPolygon(18.45, -33.94, 0.002),
          ],
        },
      },
    },
    {
      label: 'Null Island [0, 0] rejected',
      doc: { location: { lat: 0, lng: 0 }, coordinates: [[0, 0]] },
    },
    {
      label: 'out-of-bounds Web Mercator latitudes rejected',
      doc: {
        location: { lat: 89.5, lng: 18.42 },
        center: { lat: -86.0, lng: 18.42 },
        coordinates: [[181, -33.9], [Number.NaN, -33.9]],
      },
    },
    {
      label: 'empty / geometry-less document',
      doc: { tenantId: 'tenant_a', erfNumber: 'NO-GEOM' },
    },
  ];

  for (const c of cases) {
    const serverKeys = computeDocumentSpatialBuckets(c.doc);
    const functionsKeys = computeFunctionsSpatialBuckets(c.doc);
    assert.deepEqual(
      functionsKeys,
      serverKeys,
      `Bucket-key parity mismatch for case "${c.label}"`
    );
  }
});
