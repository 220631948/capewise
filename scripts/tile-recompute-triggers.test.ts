/**
 * ============================================================
 * FILE: scripts/tile-recompute-triggers.test.ts
 * PURPOSE:
 *   Unit tests for `functions/src/tileRecomputeTriggers.ts`:
 *   - `erfs/{erfId}` and `property_data/{docId}` creates, overlay-field
 *     updates, and deletes enqueue a `tile_recompute` job for that tenant
 *   - Non-overlay field updates, unchanged nested values, empty `tenantId`,
 *     and invalid `tenantId` documents are ignored
 *   - Rapid burst writes (100+ parcels) for one tenant coalesce into
 *     bounded `_jobs` documents instead of flooding `_jobs`
 *   - In-flight `processing` jobs are never clobbered; follow-up writes
 *     coalesce into the secondary pending slot
 *   - `functions/src/index.ts` exports both Firestore v2 triggers
 *
 * RESPONSIBILITIES:
 *   - Exercise `handleOverlayDocumentWrite`, `hasOverlayProjectedFieldChanged`,
 *     `enqueueCoalescedTileRecompute`, and `isValidTenantId` with an
 *     instrumented transactional Firestore double
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to verify Firestore v2 overlay trigger filtering,
 *     strict tenant isolation, and burst-write coalescing.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildNextTileRecomputeJobId,
  buildPendingTileRecomputeJobId,
  enqueueCoalescedTileRecompute,
  handleOverlayDocumentWrite,
  hasOverlayProjectedFieldChanged,
  isValidTenantId,
  OVERLAY_PROJECTED_FIELDS,
  type TriggerDocRefLike,
  type TriggerDocSnapshotLike,
  type TriggerFirestoreLike,
  type TriggerTransactionLike,
} from '../functions/src/tileRecomputeTriggers.js';

const CAPE_TOWN_POLYGON = [
  [
    [18.4241, -33.9249],
    [18.4251, -33.9249],
    [18.4251, -33.9259],
    [18.4241, -33.9259],
    [18.4241, -33.9249],
  ],
];

function createInstrumentedTriggerFirestore(
  initialJobs: Record<string, Record<string, unknown>> = {},
) {
  const jobs = new Map<string, Record<string, unknown>>();
  for (const [id, data] of Object.entries(initialJobs)) {
    jobs.set(id, { ...data });
  }
  let writeCount = 0;
  let txChain: Promise<unknown> = Promise.resolve();

  interface InternalRef extends TriggerDocRefLike {
    __id: string;
  }

  const makeRef = (id: string): InternalRef => ({
    __id: id,
    async get(): Promise<TriggerDocSnapshotLike> {
      const found = jobs.get(id);
      return {
        id,
        exists: Boolean(found),
        data: () => (found ? { ...found } : undefined),
      };
    },
    async set(data: Record<string, unknown>) {
      writeCount += 1;
      jobs.set(id, { ...data });
    },
  });

  const db: TriggerFirestoreLike = {
    collection(name: string) {
      assert.equal(name, '_jobs');
      return {
        doc: (id: string) => makeRef(id),
      };
    },
    async runTransaction<T>(fn: (tx: TriggerTransactionLike) => Promise<T>): Promise<T> {
      const run = async (): Promise<T> => {
        const staged: Array<{ id: string; data: Record<string, unknown> }> = [];
        const tx: TriggerTransactionLike = {
          async get(ref) {
            return ref.get();
          },
          set(ref, data) {
            staged.push({ id: (ref as InternalRef).__id, data: { ...data } });
          },
        };
        const result = await fn(tx);
        for (const item of staged) {
          writeCount += 1;
          jobs.set(item.id, item.data);
        }
        return result;
      };
      const next = txChain.then(run, run);
      txChain = next.catch(() => undefined);
      return next;
    },
  };

  return { db, jobs, getWriteCount: () => writeCount };
}

test('erfs and property_data creates, overlay-field updates, and deletes enqueue tile_recompute jobs', async () => {
  const fixedNow = () => new Date('2026-12-29T10:00:00.000Z');

  // 1. Create on erfs/{erfId}
  {
    const { db, jobs } = createInstrumentedTriggerFirestore();
    const res = await handleOverlayDocumentWrite(
      'erfs',
      'erf-101',
      undefined,
      { tenantId: 'tenant-alpha', erfNumber: '101', valuationZar: 2_500_000, coordinates: CAPE_TOWN_POLYGON },
      db,
      fixedNow,
    );
    assert.equal(res.enqueued.length, 1);
    assert.equal(res.enqueued[0].tenantId, 'tenant-alpha');
    assert.equal(res.enqueued[0].coalesced, false);
    const job = jobs.get(buildPendingTileRecomputeJobId('tenant-alpha'));
    assert.ok(job);
    assert.equal(job.type, 'tile_recompute');
    assert.equal(job.tenantId, 'tenant-alpha');
    assert.equal(job.status, 'pending');
    assert.equal(job.reason, 'firestore_erfs_create:erf-101');
  }

  // 2. Overlay-field update on property_data/{docId} (nested valuation/risk/location)
  for (const field of OVERLAY_PROJECTED_FIELDS) {
    const { db, jobs } = createInstrumentedTriggerFirestore();
    const before: Record<string, unknown> = {
      tenantId: 'tenant-beta',
      erfNumber: '202',
      valuation: { estimatedValue: 1_000_000 },
      valuationZar: 1_000_000,
      risk: { totalScore: 20 },
      propertyType: 'residential',
      allotmentArea: 'Sea Point',
      coordinates: CAPE_TOWN_POLYGON,
      location: { lat: -33.9249, lng: 18.4241 },
    };
    const after: Record<string, unknown> = { ...before };
    if (field === 'valuation') after.valuation = { estimatedValue: 1_750_000 };
    else if (field === 'risk') after.risk = { totalScore: 75 };
    else if (field === 'location') after.location = { lat: -33.93, lng: 18.43 };
    else if (field === 'coordinates') {
      after.coordinates = [
        [
          [18.43, -33.93],
          [18.431, -33.93],
          [18.431, -33.931],
          [18.43, -33.931],
          [18.43, -33.93],
        ],
      ];
    } else {
      after[field] = typeof before[field] === 'number' ? 3_000_000 : 'updated-val';
    }

    const res = await handleOverlayDocumentWrite('property_data', `doc-${field}`, before, after, db, fixedNow);
    assert.equal(res.enqueued.length, 1, `expected enqueue when field "${field}" changes`);
    assert.equal(jobs.get(buildPendingTileRecomputeJobId('tenant-beta'))?.status, 'pending');
  }

  // 3. Delete on property_data/{docId} and erfs/{erfId}
  for (const collection of ['erfs', 'property_data'] as const) {
    const { db, jobs } = createInstrumentedTriggerFirestore();
    const res = await handleOverlayDocumentWrite(
      collection,
      'doc-del-1',
      { tenantId: 'tenant-gamma', erfNumber: '999', location: { lat: -33.92, lng: 18.42 } },
      undefined,
      db,
      fixedNow,
    );
    assert.equal(res.enqueued.length, 1);
    assert.equal(jobs.get(buildPendingTileRecomputeJobId('tenant-gamma'))?.reason, `firestore_${collection}_delete:doc-del-1`);
  }
});

test('non-overlay field updates, identical nested values, and empty/invalid tenantId documents are ignored', async () => {
  // Non-overlay field update only (e.g., notes, updatedAt, internalFlags)
  {
    const { db, jobs, getWriteCount } = createInstrumentedTriggerFirestore();
    const before = {
      tenantId: 'tenant-alpha',
      erfNumber: '101',
      valuation: { estimatedValue: 1_500_000 },
      risk: { totalScore: 30 },
      coordinates: CAPE_TOWN_POLYGON,
      location: { lat: -33.9249, lng: 18.4241 },
      notes: 'old note',
    };
    const after = {
      tenantId: 'tenant-alpha',
      erfNumber: '101',
      valuation: { estimatedValue: 1_500_000 },
      risk: { totalScore: 30 },
      coordinates: JSON.parse(JSON.stringify(CAPE_TOWN_POLYGON)),
      location: { lat: -33.9249, lng: 18.4241 },
      notes: 'new note',
      updatedAt: '2026-12-29T10:05:00.000Z',
    };
    assert.equal(hasOverlayProjectedFieldChanged(before, after), false);
    const res = await handleOverlayDocumentWrite('property_data', 'p-1', before, after, db);
    assert.equal(res.enqueued.length, 0);
    assert.equal(res.skippedReason, 'no_overlay_field_change');
    assert.equal(jobs.size, 0);
    assert.equal(getWriteCount(), 0);
  }

  // Empty, missing, or path-traversal tenantId documents
  for (const badTenant of [undefined, null, '', '   ', '../escape', 'tenant/slash', 'bad tenant']) {
    assert.equal(isValidTenantId(badTenant), false);
    const { db, jobs, getWriteCount } = createInstrumentedTriggerFirestore();
    const res = await handleOverlayDocumentWrite(
      'erfs',
      'erf-global',
      undefined,
      { tenantId: badTenant, erfNumber: '555', coordinates: CAPE_TOWN_POLYGON },
      db,
    );
    assert.equal(res.enqueued.length, 0);
    assert.equal(res.skippedReason, 'invalid_tenant');
    assert.equal(jobs.size, 0);
    assert.equal(getWriteCount(), 0);
  }
});

test('burst writes of 120 parcels for one tenant coalesce into 1 pending _jobs write and respect processing slot', async () => {
  const { db, jobs, getWriteCount } = createInstrumentedTriggerFirestore();

  // Fire 120 concurrent parcel updates for the same tenant
  const results = await Promise.all(
    Array.from({ length: 120 }, (_, i) =>
      handleOverlayDocumentWrite(
        'erfs',
        `erf-burst-${i}`,
        undefined,
        { tenantId: 'tenant-burst', erfNumber: String(1000 + i), valuationZar: 1_000_000 + i },
        db,
      ),
    ),
  );

  assert.equal(jobs.size, 1, '120 burst writes must coalesce into exactly 1 _jobs document');
  assert.equal(getWriteCount(), 1, '120 burst writes must produce exactly 1 Firestore write');
  const createdCount = results.filter((r) => r.enqueued[0]?.coalesced === false).length;
  const coalescedCount = results.filter((r) => r.enqueued[0]?.coalesced === true).length;
  assert.equal(createdCount, 1);
  assert.equal(coalescedCount, 119);

  // Now simulate worker claiming primary job (`status: 'processing'`) and 50 more writes arriving
  const primaryId = buildPendingTileRecomputeJobId('tenant-burst');
  const primaryJob = jobs.get(primaryId)!;
  primaryJob.status = 'processing';

  await Promise.all(
    Array.from({ length: 50 }, (_, i) =>
      enqueueCoalescedTileRecompute(db, 'tenant-burst', { reason: `burst_during_processing:${i}` }),
    ),
  );

  assert.equal(jobs.size, 2, 'processing primary + coalesced next slot must cap at 2 _jobs documents');
  assert.equal(getWriteCount(), 2, '50 writes during processing must produce exactly 1 additional write');
  assert.equal(jobs.get(primaryId)?.status, 'processing', 'in-flight processing job must not be clobbered');
  assert.equal(jobs.get(buildNextTileRecomputeJobId('tenant-burst'))?.status, 'pending');
});

test('functions/src/index.ts exports onErfOverlayChanged and onPropertyDataOverlayChanged', () => {
  const indexSrc = readFileSync(new URL('../functions/src/index.ts', import.meta.url), 'utf8');
  assert.match(indexSrc, /onErfOverlayChanged/);
  assert.match(indexSrc, /onPropertyDataOverlayChanged/);
  assert.match(indexSrc, /\.\/tileRecomputeTriggers/);
});
