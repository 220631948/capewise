/**
 * ============================================================
 * FILE: src/server/tiles/spatialBuckets.test.ts
 * PURPOSE:
 *   Unit tests for zoom-13 spatial bucket math, geometry bucket coverage,
 *   Null Island rejection, Firestore composite index manifest validation,
 *   and the one-time backfill script (`backfillCollectionSpatialBuckets`).
 *
 * RESPONSIBILITIES:
 *   - Verify point and multi-bucket polygon spatial bucket assignment
 *   - Verify tile-to-bucket mapping across zoom levels 10..22
 *   - Verify deterministic, idempotent backfill for points and polygons
 *   - Assert `(tenantId, spatialBuckets)` composite indexes in firestore.indexes.json
 *
 * ARCHITECTURE ROLE:
 *   Test suite for `src/server/tiles/spatialBuckets.ts` and
 *   `scripts/backfill-spatial-buckets.ts`.
 *
 * KEY ELEMENTS:
 *   - lonLatToTileXY, tileToSpatialBucketKeys, computeDocumentSpatialBuckets
 *   - backfillCollectionSpatialBuckets
 *   - firestore.indexes.json schema verification
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ./spatialBuckets.ts
 *   - ../../../scripts/backfill-spatial-buckets.ts
 *
 * DATA FLOW:
 *   Input: Synthetic Cape Town points, multi-bucket polygons, mock Firestore DB
 *   Output: Assertions on deterministic bucket keys and batched backfill writes
 *
 * CHANGE NOTES:
 *   - Pure unit tests; no live Firestore or network calls.
 *
 * AI AGENT NOTES:
 *   - Keep coordinates in EPSG:4326 [lng, lat] order throughout.
 * ============================================================
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  SPATIAL_BUCKET_ZOOM,
  computeDocumentSpatialBuckets,
  formatSpatialBucketKey,
  lonLatToTileXY,
  tileToSpatialBucketKeys,
  withSpatialBuckets,
  type SpatialBucketableDocument,
} from './spatialBuckets.ts';
import {
  backfillCollectionSpatialBuckets,
  type BackfillDocSnapshotLike,
  type BackfillFirestoreLike,
} from '../../../scripts/backfill-spatial-buckets.ts';
import { TILE_INDEX_STATUS_COLLECTION } from './spatialBucketWriter.ts';

test('lonLatToTileXY maps Cape Town CBD deterministically and rejects Null Island / out-of-range', () => {
  const cbd = lonLatToTileXY(18.4241, -33.9249, SPATIAL_BUCKET_ZOOM);
  assert.equal(typeof cbd.x, 'number');
  assert.equal(typeof cbd.y, 'number');
  assert.ok(cbd.x > 0 && cbd.y > 0);
  // Deterministic repeat
  assert.deepEqual(lonLatToTileXY(18.4241, -33.9249, SPATIAL_BUCKET_ZOOM), cbd);

  // Null Island [0, 0] must throw
  assert.throws(() => lonLatToTileXY(0, 0, SPATIAL_BUCKET_ZOOM), RangeError);
  // Beyond Web Mercator latitude limit must throw
  assert.throws(() => lonLatToTileXY(18.42, 89.5, SPATIAL_BUCKET_ZOOM), RangeError);
  assert.throws(() => lonLatToTileXY(18.42, -86, SPATIAL_BUCKET_ZOOM), RangeError);
  assert.throws(() => lonLatToTileXY(Number.NaN, -33.9, SPATIAL_BUCKET_ZOOM), RangeError);
});

test('tileToSpatialBucketKeys maps z>=13 to single parent bucket and z12 to 4 child buckets', () => {
  const z13 = lonLatToTileXY(18.4241, -33.9249, 13);
  const expectedParent = formatSpatialBucketKey(13, z13.x, z13.y);

  // Exact z13
  assert.deepEqual(tileToSpatialBucketKeys(13, z13.x, z13.y), [expectedParent]);

  // High zoom (z15, z20, z22) all map to the same parent z13 bucket
  assert.deepEqual(tileToSpatialBucketKeys(15, z13.x * 4 + 2, z13.y * 4 + 3), [expectedParent]);
  assert.deepEqual(tileToSpatialBucketKeys(20, z13.x * 128 + 5, z13.y * 128 + 9), [expectedParent]);
  assert.deepEqual(tileToSpatialBucketKeys(22, z13.x * 512 + 1, z13.y * 512 + 1), [expectedParent]);

  // z12 covers 4 child z13 buckets
  const z12X = Math.floor(z13.x / 2);
  const z12Y = Math.floor(z13.y / 2);
  const z12Buckets = tileToSpatialBucketKeys(12, z12X, z12Y);
  assert.equal(z12Buckets.length, 4);
  assert.ok(z12Buckets.includes(expectedParent));

  // z10 exceeds fan-out cap -> []
  assert.deepEqual(tileToSpatialBucketKeys(10, 0, 0), []);
  // Invalid coords -> []
  assert.deepEqual(tileToSpatialBucketKeys(-1, 0, 0), []);
  assert.deepEqual(tileToSpatialBucketKeys(13, Number.NaN, 0), []);
});

test('computeDocumentSpatialBuckets handles point geometries and multi-bucket polygons deterministically', () => {
  const pointDoc: SpatialBucketableDocument = {
    location: { lat: -33.9249, lng: 18.4241 },
  };
  const pointBuckets = computeDocumentSpatialBuckets(pointDoc);
  assert.equal(pointBuckets.length, 1);
  assert.ok(pointBuckets[0].startsWith('z13/'));

  const centerDoc: SpatialBucketableDocument = {
    center: { lat: -33.9249, lng: 18.4241 },
  };
  assert.deepEqual(computeDocumentSpatialBuckets(centerDoc), pointBuckets);

  // Large polygon spanning ~0.10 deg (~10km) across multiple z13 tiles (~4km each)
  const multiBucketPolygon: SpatialBucketableDocument = {
    coordinates: [
      [
        [18.38, -33.96],
        [18.48, -33.96],
        [18.48, -33.88],
        [18.38, -33.88],
        [18.38, -33.96],
      ],
    ],
  };
  const polyBuckets = computeDocumentSpatialBuckets(multiBucketPolygon);
  assert.ok(polyBuckets.length >= 4, `Expected multi-bucket coverage, got ${polyBuckets.length}`);
  // Verify deterministic sorted order and uniqueness
  const sortedUnique = [...new Set(polyBuckets)].sort();
  assert.deepEqual(polyBuckets, sortedUnique);
  // Every corner's z13 tile must be present
  const nw = lonLatToTileXY(18.38, -33.88, 13);
  const se = lonLatToTileXY(18.48, -33.96, 13);
  assert.ok(polyBuckets.includes(formatSpatialBucketKey(13, nw.x, nw.y)));
  assert.ok(polyBuckets.includes(formatSpatialBucketKey(13, se.x, se.y)));

  // withSpatialBuckets preserves original fields and attaches spatialBuckets
  const enriched = withSpatialBuckets({ id: 'p1', location: { lat: -33.9249, lng: 18.4241 } });
  assert.equal(enriched.id, 'p1');
  assert.deepEqual(enriched.spatialBuckets, pointBuckets);
});

test('backfillCollectionSpatialBuckets populates point and multi-bucket polygon docs idempotently', async () => {
  const docsStore = new Map<string, SpatialBucketableDocument>([
    [
      'pt-1',
      {
        tenantId: 'tenant_a',
        location: { lat: -33.9249, lng: 18.4241 },
      },
    ],
    [
      'poly-multi',
      {
        tenantId: 'tenant_a',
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
    ],
    [
      'no-geom',
      {
        tenantId: 'tenant_a',
        erfNumber: '9999',
      },
    ],
  ]);

  const statusHistory: Array<{ collection: string; status: string; bucketZoom?: number }> = [];
  const statusStore = new Map<string, Record<string, unknown>>();

  const mockDb: BackfillFirestoreLike = {
    collection: (name: string) => ({
      doc: (id: string) => ({
        set: async (data: Record<string, unknown>) => {
          assert.equal(name, TILE_INDEX_STATUS_COLLECTION);
          const merged = { ...(statusStore.get(id) ?? {}), ...data };
          statusStore.set(id, merged);
          statusHistory.push({
            collection: id,
            status: String(data.status ?? ''),
            bucketZoom: typeof data.bucketZoom === 'number' ? data.bucketZoom : undefined,
          });
        },
      }),
      get: async () => {
        const snapshots: BackfillDocSnapshotLike[] = [...docsStore.entries()].map(([id, data]) => ({
          id,
          ref: { id },
          data: () => ({ ...data }),
        }));
        return {
          docs: snapshots,
          forEach: (cb) => snapshots.forEach(cb),
        };
      },
    }),
    batch: () => {
      const pending: Array<{ id: string; data: Record<string, unknown> }> = [];
      return {
        update(ref, data) {
          pending.push({ id: ref.id, data });
        },
        async commit() {
          for (const op of pending) {
            const existing = docsStore.get(op.id) ?? {};
            docsStore.set(op.id, { ...existing, ...op.data });
          }
        },
      };
    },
  };

  // Dry run reports updates without mutating store or writing status marker
  const drySummary = await backfillCollectionSpatialBuckets(mockDb, 'property_data', {
    dryRun: true,
    batchSize: 1,
  });
  assert.equal(drySummary.scanned, 3);
  assert.equal(drySummary.updated, 2);
  assert.equal(drySummary.skippedNoGeometry, 1);
  assert.equal(drySummary.batchesCommitted, 0);
  assert.equal(docsStore.get('pt-1')?.spatialBuckets, undefined);
  assert.equal(statusHistory.length, 0);

  // Live run writes deterministically in batches and transitions status in_progress -> complete
  const liveSummary = await backfillCollectionSpatialBuckets(mockDb, 'property_data', {
    dryRun: false,
    batchSize: 1,
  });
  assert.equal(liveSummary.scanned, 3);
  assert.equal(liveSummary.updated, 2);
  assert.equal(liveSummary.skippedNoGeometry, 1);
  assert.equal(liveSummary.batchesCommitted, 2);
  assert.deepEqual(statusHistory, [
    { collection: 'property_data', status: 'in_progress', bucketZoom: SPATIAL_BUCKET_ZOOM },
    { collection: 'property_data', status: 'complete', bucketZoom: SPATIAL_BUCKET_ZOOM },
  ]);
  assert.equal(statusStore.get('property_data')?.status, 'complete');
  assert.equal(statusStore.get('property_data')?.bucketZoom, SPATIAL_BUCKET_ZOOM);

  const ptBuckets = docsStore.get('pt-1')?.spatialBuckets as string[];
  const polyBuckets = docsStore.get('poly-multi')?.spatialBuckets as string[];
  assert.equal(ptBuckets.length, 1);
  assert.ok(polyBuckets.length >= 4);

  // Second run is completely idempotent (0 updates, 0 batch commits)
  const rerunSummary = await backfillCollectionSpatialBuckets(mockDb, 'property_data', {
    dryRun: false,
  });
  assert.equal(rerunSummary.updated, 0);
  assert.equal(rerunSummary.skippedUpToDate, 2);
  assert.equal(rerunSummary.skippedNoGeometry, 1);
  assert.equal(rerunSummary.batchesCommitted, 0);
  assert.equal(statusStore.get('property_data')?.status, 'complete');
});

test('backfillCollectionSpatialBuckets leaves status as in_progress if a batch commit fails', async () => {
  const statusStore = new Map<string, Record<string, unknown>>();
  const failingDb: BackfillFirestoreLike = {
    collection: (name: string) => ({
      doc: (id: string) => ({
        set: async (data: Record<string, unknown>) => {
          if (name === TILE_INDEX_STATUS_COLLECTION) {
            statusStore.set(id, { ...(statusStore.get(id) ?? {}), ...data });
          }
        },
      }),
      get: async () => {
        const snapshots: BackfillDocSnapshotLike[] = [
          {
            id: 'erf-1',
            ref: { id: 'erf-1' },
            data: () => ({ tenantId: 'tenant_a', location: { lat: -33.9249, lng: 18.4241 } }),
          },
        ];
        return {
          docs: snapshots,
          forEach: (cb) => snapshots.forEach(cb),
        };
      },
    }),
    batch: () => ({
      update() {},
      async commit() {
        throw new Error('Simulated Firestore batch commit failure');
      },
    }),
  };

  await assert.rejects(
    () => backfillCollectionSpatialBuckets(failingDb, 'erfs', { dryRun: false, batchSize: 1 }),
    /Simulated Firestore batch commit failure/
  );
  assert.equal(statusStore.get('erfs')?.status, 'in_progress');
  assert.equal(statusStore.get('erfs')?.bucketZoom, SPATIAL_BUCKET_ZOOM);
});

test('firestore.indexes.json declares composite (tenantId, spatialBuckets) indexes for property_data and erfs', () => {
  const indexesPath = path.resolve(process.cwd(), 'firestore.indexes.json');
  const parsed = JSON.parse(fs.readFileSync(indexesPath, 'utf8')) as {
    indexes: Array<{
      collectionGroup: string;
      queryScope: string;
      fields: Array<{ fieldPath: string; order?: string; arrayConfig?: string }>;
    }>;
  };

  for (const collectionGroup of ['property_data', 'erfs']) {
    const match = parsed.indexes.find(
      (idx) =>
        idx.collectionGroup === collectionGroup &&
        idx.queryScope === 'COLLECTION' &&
        idx.fields.length === 2 &&
        idx.fields[0].fieldPath === 'tenantId' &&
        idx.fields[0].order === 'ASCENDING' &&
        idx.fields[1].fieldPath === 'spatialBuckets' &&
        idx.fields[1].arrayConfig === 'CONTAINS'
    );
    assert.ok(
      match,
      `Expected composite index (tenantId ASCENDING, spatialBuckets CONTAINS) on ${collectionGroup}`
    );
  }
});
