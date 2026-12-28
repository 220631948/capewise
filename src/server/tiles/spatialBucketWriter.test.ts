/**
 * ============================================================
 * FILE: src/server/tiles/spatialBucketWriter.test.ts
 * PURPOSE:
 *   Unit tests for the canonical server write helper in
 *   `src/server/tiles/spatialBucketWriter.ts`.
 *
 * RESPONSIBILITIES:
 *   - Verify `prepareSpatialBucketWritePayload` attaches deterministic sorted
 *     zoom-13 `spatialBuckets` for point and polygon payloads
 *   - Verify fail-closed rejection on missing geometry or Null Island [0, 0]
 *   - Verify `writeSpatialIndexedDoc` works for both `erfs` and `property_data`
 *   - Verify `updateSpatialIndexedDoc` preserves buckets on metadata-only
 *     updates and recomputes buckets when geometry moves
 *
 * ARCHITECTURE ROLE:
 *   Test suite for the synchronous write-time spatial bucket contract.
 *
 * KEY ELEMENTS:
 *   - prepareSpatialBucketWritePayload
 *   - writeSpatialIndexedDoc
 *   - updateSpatialIndexedDoc
 *   - SpatialBucketWriteError
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./spatialBucketWriter.ts
 *   - ./spatialBuckets.ts
 *
 * DATA FLOW:
 *   Input: In-memory mock Firestore store + synthetic parcel documents
 *   Output: Verified persisted `spatialBuckets` arrays and error guards
 *
 * CHANGE NOTES:
 *   - Pure unit tests; no live Firestore or network calls.
 *
 * AI AGENT NOTES:
 *   - Keep all coordinates in EPSG:4326 [lng, lat] order.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeDocumentSpatialBuckets } from './spatialBuckets.ts';
import {
  SpatialBucketWriteError,
  prepareSpatialBucketWritePayload,
  updateSpatialIndexedDoc,
  writeSpatialIndexedDoc,
  type SpatialWriteFirestoreLike,
} from './spatialBucketWriter.ts';

function createInMemoryWriteDb() {
  const store = new Map<string, Map<string, Record<string, unknown>>>();
  let autoIdSeq = 0;

  function getCol(name: string) {
    let col = store.get(name);
    if (!col) {
      col = new Map();
      store.set(name, col);
    }
    return col;
  }

  const db: SpatialWriteFirestoreLike = {
    collection(name: string) {
      const col = getCol(name);
      return {
        doc(id?: string) {
          const docId = id ?? `auto-${++autoIdSeq}`;
          return {
            id: docId,
            async get() {
              const existing = col.get(docId);
              return {
                exists: existing !== undefined,
                id: docId,
                data: () => (existing ? { ...existing } : undefined),
              };
            },
            async set(data: Record<string, unknown>, options?: { merge?: boolean }) {
              if (options?.merge) {
                const existing = col.get(docId) ?? {};
                col.set(docId, { ...existing, ...data });
              } else {
                col.set(docId, { ...data });
              }
            },
          };
        },
      };
    },
  };

  return { db, store };
}

test('prepareSpatialBucketWritePayload attaches deterministic z13 buckets and rejects Null Island / missing geometry', () => {
  const pointPayload = prepareSpatialBucketWritePayload({
    tenantId: 'tenant_a',
    erfNumber: '1234',
    location: { lat: -33.9249, lng: 18.4241 },
  });
  assert.deepEqual(
    pointPayload.spatialBuckets,
    computeDocumentSpatialBuckets({ location: { lat: -33.9249, lng: 18.4241 } })
  );
  assert.equal(pointPayload.spatialBuckets.length, 1);

  // Rejects missing geometry
  assert.throws(
    () => prepareSpatialBucketWritePayload({ tenantId: 'tenant_a', erfNumber: '9999' }),
    (err: unknown) =>
      err instanceof SpatialBucketWriteError && err.code === 'INVALID_GEOMETRY'
  );

  // Rejects Null Island [0, 0]
  assert.throws(
    () =>
      prepareSpatialBucketWritePayload({
        tenantId: 'tenant_a',
        location: { lat: 0, lng: 0 },
      }),
    (err: unknown) =>
      err instanceof SpatialBucketWriteError && err.code === 'INVALID_GEOMETRY'
  );
});

test('writeSpatialIndexedDoc persists deterministic spatialBuckets on both erfs and property_data and fires onWrite', async () => {
  const { db, store } = createInMemoryWriteDb();
  let writeCallbacks = 0;

  const erfResult = await writeSpatialIndexedDoc(
    db,
    'erfs',
    'erf-101',
    {
      tenantId: 'tenant_a',
      erfNumber: '101',
      coordinates: [
        [
          [18.42, -33.93],
          [18.43, -33.93],
          [18.43, -33.92],
          [18.42, -33.92],
          [18.42, -33.93],
        ],
      ],
    },
    { onWrite: () => { writeCallbacks += 1; } }
  );

  assert.equal(erfResult.id, 'erf-101');
  assert.ok(erfResult.spatialBuckets.length >= 1);
  assert.deepEqual(store.get('erfs')?.get('erf-101')?.spatialBuckets, erfResult.spatialBuckets);

  const propResult = await writeSpatialIndexedDoc(
    db,
    'property_data',
    undefined,
    {
      tenantId: 'tenant_a',
      erfNumber: '202',
      location: { lat: -33.9189, lng: 18.3889 },
    },
    { onWrite: () => { writeCallbacks += 1; } }
  );

  assert.equal(propResult.id, 'auto-1');
  assert.equal(propResult.spatialBuckets.length, 1);
  assert.deepEqual(
    store.get('property_data')?.get('auto-1')?.spatialBuckets,
    propResult.spatialBuckets
  );
  assert.equal(writeCallbacks, 2);
});

test('updateSpatialIndexedDoc preserves buckets on metadata updates and recomputes buckets on geometry changes', async () => {
  const { db, store } = createInMemoryWriteDb();

  const initial = await writeSpatialIndexedDoc(db, 'erfs', 'erf-500', {
    tenantId: 'tenant_a',
    erfNumber: '500',
    valuationZar: 4_000_000,
    center: { lat: -33.9249, lng: 18.4241 },
  });

  // Metadata-only update must retain the existing geometry's spatialBuckets
  const metaUpdated = await updateSpatialIndexedDoc(db, 'erfs', 'erf-500', {
    valuationZar: 4_500_000,
  });
  assert.deepEqual(metaUpdated.spatialBuckets, initial.spatialBuckets);
  assert.equal(store.get('erfs')?.get('erf-500')?.valuationZar, 4_500_000);
  assert.deepEqual(store.get('erfs')?.get('erf-500')?.spatialBuckets, initial.spatialBuckets);

  // Geometry update to a distant suburb must recompute spatialBuckets synchronously
  const moved = await updateSpatialIndexedDoc(db, 'erfs', 'erf-500', {
    center: { lat: -34.0483, lng: 18.6047 },
  });
  assert.notDeepEqual(moved.spatialBuckets, initial.spatialBuckets);
  assert.deepEqual(
    moved.spatialBuckets,
    computeDocumentSpatialBuckets({ center: { lat: -34.0483, lng: 18.6047 } })
  );
  assert.deepEqual(store.get('erfs')?.get('erf-500')?.spatialBuckets, moved.spatialBuckets);

  // Updating a nonexistent document throws DOCUMENT_NOT_FOUND
  await assert.rejects(
    () => updateSpatialIndexedDoc(db, 'erfs', 'does-not-exist', { valuationZar: 1 }),
    (err: unknown) =>
      err instanceof SpatialBucketWriteError && err.code === 'DOCUMENT_NOT_FOUND'
  );
});
