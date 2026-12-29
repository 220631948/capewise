/**
 * ============================================================
 * FILE: scripts/functions-tenant-overlay.test.ts
 * PURPOSE:
 *   Unit and contract tests for offloading tenant overlay rebuilds to
 *   Firebase Cloud Functions v2 (`functions/src/tenantOverlayJob.ts`,
 *   `functions/src/sentry.ts`), `_jobs` composite indexing, and Express
 *   server cleanup (`server.ts`).
 *
 * RESPONSIBILITIES:
 *   - Verify `handleTileRecomputeJobCreated` extracts tenant-isolated
 *     `property_data` and `erfs`, rejects Null Island `[0, 0]`, uploads
 *     versioned GeoJSON, writes `properties_overlay`, and releases `overlay_lock`
 *   - Verify concurrent triggers for the same tenant coalesce under the
 *     transactional per-tenant `overlay_lock` with zero overlapping builds
 *   - Verify build/upload failures record scrubbed errors, release the lock,
 *     and report scrubbed exceptions to Sentry
 *   - Verify `reapExpiredTileRecomputeJobs` releases expired locks, requeues
 *     recoverable jobs, and reports exhausted jobs to Sentry
 *   - Verify `firestore.indexes.json`, `functions/src/index.ts`, and `server.ts`
 *     contracts
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI test suite validating the event-driven Cloud Functions
 *   overlay rebuild pipeline with zero network or emulator calls.
 *
 * KEY ELEMENTS:
 *   - createMockTransactionalFirestore
 *   - handleTileRecomputeJobCreated tests
 *   - reapExpiredTileRecomputeJobs tests
 *   - scrubFunctionsText / functionsBeforeSendScrubber tests
 *   - static contract checks for firestore.indexes.json and server.ts
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../functions/src/tenantOverlayJob.ts
 *   - ../functions/src/sentry.ts
 *
 * DATA FLOW:
 *   Input: In-memory transactional Firestore & BlobStore mocks
 *   Output: Pass/fail assertions across all Cloud Function acceptance criteria
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite for Cloud Functions overlay offload.
 *
 * AI AGENT NOTES:
 *   - Never use realistic high-entropy secret literals in test fixtures.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  handleTileRecomputeJobCreated,
  reapExpiredTileRecomputeJobs,
  OVERLAY_LOCK_DOC_ID,
  OVERLAY_MANIFEST_DOC_ID,
  type FirestoreCollectionLike,
  type FirestoreDbLike,
  type FirestoreDocLike,
  type FirestoreDocRefLike,
  type FirestoreQueryLike,
  type FirestoreTransactionLike,
} from '../functions/src/tenantOverlayJob';
import {
  functionsBeforeSendScrubber,
  scrubFunctionsText,
} from '../functions/src/sentry';

const CAPE_TOWN_POLYGON = [
  [
    [18.4241, -33.9249],
    [18.4251, -33.9249],
    [18.4251, -33.9259],
    [18.4241, -33.9259],
    [18.4241, -33.9249],
  ],
];

interface StoredDoc {
  id: string;
  data: Record<string, unknown>;
}

function createMockTransactionalFirestore(initial: Record<string, StoredDoc[]> = {}) {
  const collections = new Map<string, StoredDoc[]>();
  for (const [name, docs] of Object.entries(initial)) {
    collections.set(
      name,
      docs.map((d) => ({ id: d.id, data: { ...d.data } })),
    );
  }
  let seq = 1;
  let txChain: Promise<unknown> = Promise.resolve();

  const getList = (collectionName: string): StoredDoc[] => {
    let list = collections.get(collectionName);
    if (!list) {
      list = [];
      collections.set(collectionName, list);
    }
    return list;
  };

  const makeDocRef = (collectionName: string, id: string): FirestoreDocRefLike & { _collection: string; _id: string } => ({
    id,
    _collection: collectionName,
    _id: id,
    async get(): Promise<FirestoreDocLike> {
      const found = getList(collectionName).find((d) => d.id === id);
      return {
        id,
        exists: Boolean(found),
        data: () => (found ? { ...found.data } : undefined),
        ref: makeDocRef(collectionName, id),
      };
    },
    async set(data: Record<string, unknown>, options?: { merge?: boolean }) {
      const list = getList(collectionName);
      const idx = list.findIndex((d) => d.id === id);
      if (idx >= 0) {
        list[idx] = {
          id,
          data: options?.merge ? { ...list[idx].data, ...data } : { ...data },
        };
      } else {
        list.push({ id, data: { ...data } });
      }
    },
    async update(patch: Record<string, unknown>) {
      const found = getList(collectionName).find((d) => d.id === id);
      if (found) {
        Object.assign(found.data, patch);
      }
    },
  });

  const makeCollection = (collectionName: string): FirestoreCollectionLike => {
    const makeQuery = (
      filters: Array<[string, string, unknown]> = [],
      orderByField?: string,
      orderDir: 'asc' | 'desc' = 'asc',
      limitCount?: number,
    ): FirestoreQueryLike => ({
      where(field, op, value) {
        return makeQuery([...filters, [field, op, value]], orderByField, orderDir, limitCount);
      },
      select() {
        return makeQuery(filters, orderByField, orderDir, limitCount);
      },
      orderBy(field, dir = 'asc') {
        return makeQuery(filters, field, dir, limitCount);
      },
      limit(count) {
        return makeQuery(filters, orderByField, orderDir, count);
      },
      async get() {
        let matched = getList(collectionName).filter((entry) =>
          filters.every(([field, op, val]) => {
            const actual = entry.data[field];
            if (op === '==') return actual === val;
            if (op === '<=') {
              return typeof actual === 'string' && typeof val === 'string' && actual <= val;
            }
            return true;
          }),
        );
        if (orderByField) {
          matched = [...matched].sort((a, b) => {
            const av = String(orderByField === '__name__' ? a.id : (a.data[orderByField] ?? ''));
            const bv = String(orderByField === '__name__' ? b.id : (b.data[orderByField] ?? ''));
            return orderDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
          });
        }
        if (typeof limitCount === 'number') {
          matched = matched.slice(0, limitCount);
        }
        const docs: FirestoreDocLike[] = matched.map((entry) => ({
          id: entry.id,
          exists: true,
          data: () => ({ ...entry.data }),
          ref: makeDocRef(collectionName, entry.id),
        }));
        return {
          docs,
          forEach(cb) {
            docs.forEach(cb);
          },
        };
      },
    });

    const baseQuery = makeQuery();
    return {
      ...baseQuery,
      doc(id: string) {
        return makeDocRef(collectionName, id);
      },
      async add(data: Record<string, unknown>) {
        const id = `job-auto-${seq++}`;
        getList(collectionName).push({ id, data: { ...data } });
        return { id };
      },
    };
  };

  const db: FirestoreDbLike = {
    collection: (name: string) => makeCollection(name),
    batch: () => {
      const ops: Array<() => Promise<unknown>> = [];
      return {
        update(ref, data) {
          ops.push(() => ref.update(data));
        },
        async commit() {
          for (const op of ops) {
            await op();
          }
        },
      };
    },
    async runTransaction<T>(fn: (tx: FirestoreTransactionLike) => Promise<T>): Promise<T> {
      const run = txChain.then(async () => {
        const pendingWrites: Array<() => Promise<unknown>> = [];
        const tx: FirestoreTransactionLike = {
          get: (ref) => ref.get(),
          set: (ref, data, options) => {
            pendingWrites.push(() => ref.set(data, options));
          },
          update: (ref, data) => {
            pendingWrites.push(() => ref.update(data));
          },
        };
        const result = await fn(tx);
        for (const write of pendingWrites) {
          await write();
        }
        return result;
      });
      txChain = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
  };

  return { db, collections };
}

test('1. onTileRecomputeJobCreated builds tenant-isolated GeoJSON, rejects Null Island, uploads to Azure Blob, and releases lock', async () => {
  const { db, collections } = createMockTransactionalFirestore({
    property_data: [
      {
        id: 'prop-1',
        data: {
          tenantId: 'tenant-alpha',
          erfNumber: '1001',
          valuation: { estimatedValue: 2500000 },
          risk: { totalScore: 18 },
          propertyType: 'residential',
          location: { lng: 18.4241, lat: -33.9249 },
        },
      },
      {
        id: 'prop-null-island',
        data: {
          tenantId: 'tenant-alpha',
          erfNumber: '1002',
          location: { lng: 0, lat: 0 },
        },
      },
      {
        id: 'prop-other-tenant',
        data: {
          tenantId: 'tenant-beta',
          erfNumber: '2001',
          location: { lng: 18.5, lat: -33.9 },
        },
      },
    ],
    erfs: [
      {
        id: 'erf-1',
        data: {
          tenantId: 'tenant-alpha',
          erfNumber: '3001',
          valuationZar: 4100000,
          propertyType: 'commercial',
          allotmentArea: 'Cape Town',
          coordinates: CAPE_TOWN_POLYGON,
        },
      },
    ],
    _jobs: [
      {
        id: 'job-1',
        data: {
          type: 'tile_recompute',
          tenantId: 'tenant-alpha',
          status: 'pending',
          createdAt: '2026-12-28T10:00:00.000Z',
        },
      },
    ],
  });

  const uploads: Array<{ blobPath: string; payload: Buffer; contentType: string }> = [];
  const fixedNow = new Date('2026-12-28T10:05:00.000Z');

  const result = await handleTileRecomputeJobCreated(
    {
      jobId: 'job-1',
      jobData: collections.get('_jobs')![0].data,
      executionId: 'exec-1',
    },
    {
      db,
      blobStore: {
        async upload(blobPath, payload, contentType) {
          uploads.push({ blobPath, payload, contentType });
        },
      },
      now: () => fixedNow,
      captureException: () => {
        throw new Error('captureException should not be called on success');
      },
      flushSentry: async () => true,
    },
  );

  assert.equal(result.status, 'completed');
  assert.equal(result.tenantId, 'tenant-alpha');
  assert.equal(result.completedJobs, 1);
  assert.equal(uploads.length, 1);
  assert.ok(uploads[0].blobPath.startsWith('tenants/tenant-alpha/overlays/properties-'));
  assert.equal(uploads[0].contentType, 'application/geo+json');

  const parsedGeoJson = JSON.parse(uploads[0].payload.toString('utf8'));
  assert.equal(parsedGeoJson.features.length, 2);
  assert.deepEqual(
    parsedGeoJson.features.map((f: { properties: { id: string } }) => f.properties.id),
    ['erf-1', 'prop-1'],
  );

  const manifestSnap = await db
    .collection('tenants/tenant-alpha/tile_artifacts')
    .doc(OVERLAY_MANIFEST_DOC_ID)
    .get();
  assert.equal(manifestSnap.exists, true);
  assert.equal(manifestSnap.data()?.tenantId, 'tenant-alpha');
  assert.equal(manifestSnap.data()?.featureCount, 2);
  assert.equal(manifestSnap.data()?.blobPath, uploads[0].blobPath);

  const lockSnap = await db
    .collection('tenants/tenant-alpha/tile_artifacts')
    .doc(OVERLAY_LOCK_DOC_ID)
    .get();
  assert.equal(lockSnap.data()?.ownerExecutionId, null);
  assert.equal(lockSnap.data()?.leaseUntil, null);

  const jobDoc = collections.get('_jobs')!.find((j) => j.id === 'job-1')!;
  assert.equal(jobDoc.data.status, 'completed');
  assert.equal(jobDoc.data.artifactPath, uploads[0].blobPath);
  assert.equal(jobDoc.data.leaseUntil, null);
});

test('2. Concurrent triggers for the same tenant coalesce under transactional overlay_lock with zero overlapping builds', async () => {
  const { db, collections } = createMockTransactionalFirestore({
    property_data: [
      {
        id: 'prop-1',
        data: {
          tenantId: 'tenant-burst',
          erfNumber: '501',
          location: { lng: 18.4241, lat: -33.9249 },
        },
      },
    ],
    _jobs: [
      {
        id: 'job-a',
        data: { type: 'tile_recompute', tenantId: 'tenant-burst', status: 'pending' },
      },
      {
        id: 'job-b',
        data: { type: 'tile_recompute', tenantId: 'tenant-burst', status: 'pending' },
      },
      {
        id: 'job-c',
        data: { type: 'tile_recompute', tenantId: 'tenant-burst', status: 'pending' },
      },
    ],
  });

  let activeUploads = 0;
  let maxConcurrentUploads = 0;
  let totalUploads = 0;
  const fixedNow = new Date('2026-12-28T11:00:00.000Z');

  const blobStore = {
    async upload() {
      activeUploads += 1;
      maxConcurrentUploads = Math.max(maxConcurrentUploads, activeUploads);
      totalUploads += 1;
      await new Promise((resolve) => setTimeout(resolve, 25));
      activeUploads -= 1;
    },
  };

  const jobs = collections.get('_jobs')!;
  const [resA, resB, resC] = await Promise.all([
    handleTileRecomputeJobCreated(
      { jobId: 'job-a', jobData: jobs[0].data, executionId: 'exec-a' },
      { db, blobStore, now: () => fixedNow, flushSentry: async () => true },
    ),
    handleTileRecomputeJobCreated(
      { jobId: 'job-b', jobData: jobs[1].data, executionId: 'exec-b' },
      { db, blobStore, now: () => fixedNow, flushSentry: async () => true },
    ),
    handleTileRecomputeJobCreated(
      { jobId: 'job-c', jobData: jobs[2].data, executionId: 'exec-c' },
      { db, blobStore, now: () => fixedNow, flushSentry: async () => true },
    ),
  ]);

  assert.equal(maxConcurrentUploads, 1, 'overlapping builds must never occur for one tenant');
  assert.equal(totalUploads, 1, 'burst jobs for one tenant must coalesce into a single upload');

  const statuses = [resA.status, resB.status, resC.status].sort();
  assert.deepEqual(statuses, ['coalesced', 'coalesced', 'completed']);

  for (const job of jobs) {
    assert.equal(job.data.status, 'completed', `job ${job.id} should be marked completed`);
  }
});

test('3. Build failure marks job failed with scrubbed error, releases overlay_lock, and reports to Sentry', async () => {
  const { db, collections } = createMockTransactionalFirestore({
    property_data: [
      {
        id: 'prop-1',
        data: {
          tenantId: 'tenant-fail',
          erfNumber: '900',
          location: { lng: 18.4241, lat: -33.9249 },
        },
      },
    ],
    _jobs: [
      {
        id: 'job-fail',
        data: { type: 'tile_recompute', tenantId: 'tenant-fail', status: 'pending' },
      },
    ],
  });

  const captured: Array<{ err: unknown; tags?: Record<string, string> }> = [];
  let flushed = false;
  const rawError = new Error(
    'Azure upload failed for owner@example.com ID 9001015009087 AccountKey=TESTKEY000000== ?sig=TESTSIG0000',
  );

  const result = await handleTileRecomputeJobCreated(
    {
      jobId: 'job-fail',
      jobData: collections.get('_jobs')![0].data,
      executionId: 'exec-fail',
    },
    {
      db,
      blobStore: {
        async upload() {
          throw rawError;
        },
      },
      now: () => new Date('2026-12-28T12:00:00.000Z'),
      logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
      captureException: (err, ctx) => {
        captured.push({ err, tags: ctx?.tags });
      },
      flushSentry: async () => {
        flushed = true;
        return true;
      },
    },
  );

  assert.equal(result.status, 'failed');
  assert.ok(result.error);
  assert.ok(!result.error.includes('owner@example.com'));
  assert.ok(!result.error.includes('9001015009087'));
  assert.ok(!result.error.includes('TESTKEY000000'));
  assert.ok(!result.error.includes('TESTSIG0000'));

  assert.equal(captured.length, 1);
  assert.equal(captured[0].tags?.tenantId, 'tenant-fail');
  assert.equal(flushed, true);

  const lockSnap = await db
    .collection('tenants/tenant-fail/tile_artifacts')
    .doc(OVERLAY_LOCK_DOC_ID)
    .get();
  assert.equal(lockSnap.data()?.ownerExecutionId, null);
  assert.equal(lockSnap.data()?.leaseUntil, null);

  const jobDoc = collections.get('_jobs')![0];
  assert.equal(jobDoc.data.status, 'failed');
  assert.equal(jobDoc.data.leaseUntil, null);
});

test('4. Sentry scrubber redacts POPIA fields, Bearer tokens, Postgres creds, and Azure secrets', () => {
  const raw =
    'Contact 0821234567 / user@domain.co.za / 9001015009087 with Bearer abc.def.ghi postgres://admin:pass@db:5432/app AccountKey=TESTKEY000== ?sig=TESTSIG000';
  const scrubbed = scrubFunctionsText(raw);
  assert.ok(!scrubbed.includes('0821234567'));
  assert.ok(!scrubbed.includes('user@domain.co.za'));
  assert.ok(!scrubbed.includes('9001015009087'));
  assert.ok(!scrubbed.includes('abc.def.ghi'));
  assert.ok(!scrubbed.includes('admin:pass'));
  assert.ok(!scrubbed.includes('TESTKEY000=='));
  assert.ok(!scrubbed.includes('TESTSIG000'));

  const event = functionsBeforeSendScrubber({
    type: undefined,
    message: raw,
    user: {
      id: '1234567890abcdef',
      email: 'user@domain.co.za',
      username: 'jdoe',
      ip_address: '10.0.0.1',
    },
  });
  assert.ok(event);
  assert.equal(event.user?.id, '12345678');
  assert.equal(event.user?.email, undefined);
  assert.equal(event.user?.username, undefined);
  assert.equal(event.user?.ip_address, undefined);
});

test('5. Scheduled reaper releases expired locks, requeues under-limit jobs, and reports exhausted jobs to Sentry', async () => {
  const now = new Date('2026-12-28T13:00:00.000Z');
  const { db, collections } = createMockTransactionalFirestore({
    _jobs: [
      {
        id: 'job-stale-retry',
        data: {
          type: 'tile_recompute',
          tenantId: 'tenant-retry',
          status: 'processing',
          attempts: 1,
          leaseUntil: '2026-12-28T12:40:00.000Z',
          ownerExecutionId: 'exec-crashed-1',
          reason: 'property_update',
        },
      },
      {
        id: 'job-stale-exhausted',
        data: {
          type: 'tile_recompute',
          tenantId: 'tenant-exhausted',
          status: 'processing',
          attempts: 3,
          leaseUntil: '2026-12-28T12:30:00.000Z',
          ownerExecutionId: 'exec-crashed-2',
        },
      },
      {
        id: 'job-active',
        data: {
          type: 'tile_recompute',
          tenantId: 'tenant-active',
          status: 'processing',
          attempts: 1,
          leaseUntil: '2026-12-28T13:09:00.000Z',
          ownerExecutionId: 'exec-live',
        },
      },
    ],
    'tenants/tenant-retry/tile_artifacts': [
      {
        id: OVERLAY_LOCK_DOC_ID,
        data: {
          tenantId: 'tenant-retry',
          ownerExecutionId: 'exec-crashed-1',
          leaseUntil: '2026-12-28T12:40:00.000Z',
          coalescedPending: false,
        },
      },
    ],
    'tenants/tenant-active/tile_artifacts': [
      {
        id: OVERLAY_LOCK_DOC_ID,
        data: {
          tenantId: 'tenant-active',
          ownerExecutionId: 'exec-live',
          leaseUntil: '2026-12-28T13:09:00.000Z',
          coalescedPending: false,
        },
      },
    ],
  });

  const captured: Array<{ err: unknown; tags?: Record<string, string> }> = [];
  let flushed = false;

  const result = await reapExpiredTileRecomputeJobs({
    db,
    now: () => now,
    maxAttempts: 3,
    captureException: (err, ctx) => {
      captured.push({ err, tags: ctx?.tags });
    },
    flushSentry: async () => {
      flushed = true;
      return true;
    },
  });

  assert.equal(result.scanned, 2);
  assert.equal(result.requeued, 1);
  assert.equal(result.exhausted, 1);
  assert.equal(result.locksReleased, 1);

  const jobs = collections.get('_jobs')!;
  const requeuedNewJob = jobs.find((j) => j.data.requeuedFromJobId === 'job-stale-retry');
  assert.ok(requeuedNewJob, 'expected a fresh pending _jobs doc to trigger onDocumentCreated');
  assert.equal(requeuedNewJob.data.status, 'pending');
  assert.equal(requeuedNewJob.data.tenantId, 'tenant-retry');
  assert.equal(requeuedNewJob.data.attempts, 1);

  const oldRetryJob = jobs.find((j) => j.id === 'job-stale-retry')!;
  assert.equal(oldRetryJob.data.status, 'failed');
  assert.equal(oldRetryJob.data.requeuedJobId, requeuedNewJob.id);

  const exhaustedJob = jobs.find((j) => j.id === 'job-stale-exhausted')!;
  assert.equal(exhaustedJob.data.status, 'failed');
  assert.equal(exhaustedJob.data.leaseUntil, null);

  assert.equal(captured.length, 1);
  assert.equal(captured[0].tags?.jobId, 'job-stale-exhausted');
  assert.equal(flushed, true);

  const activeLock = collections
    .get('tenants/tenant-active/tile_artifacts')!
    .find((d) => d.id === OVERLAY_LOCK_DOC_ID)!;
  assert.equal(activeLock.data.ownerExecutionId, 'exec-live', 'active lock must not be released');
});

test('6. Contracts: firestore.indexes.json declares _jobs index and server.ts has zero overlay pollers or setTimeout stub', () => {
  const repoRoot = path.resolve(import.meta.dirname, '..');

  const indexes = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'firestore.indexes.json'), 'utf8'),
  ) as {
    indexes: Array<{
      collectionGroup: string;
      fields: Array<{ fieldPath: string; order?: string }>;
    }>;
  };

  const jobsIndex = indexes.indexes.find((idx) => idx.collectionGroup === '_jobs');
  assert.ok(jobsIndex, 'firestore.indexes.json must declare a composite index for _jobs');
  assert.deepEqual(
    jobsIndex.fields.map((f) => f.fieldPath),
    ['type', 'status', 'leaseUntil'],
  );

  const functionsIndex = fs.readFileSync(
    path.join(repoRoot, 'functions/src/index.ts'),
    'utf8',
  );
  assert.ok(functionsIndex.includes('onTileRecomputeJobCreated'));
  assert.ok(functionsIndex.includes('reapStaleTileRecomputeJobs'));

  const serverSource = fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8');
  assert.ok(
    !serverSource.includes('startTenantOverlayWorker('),
    'server.ts must not start an in-process tenant overlay polling loop',
  );

  const routeStart = serverSource.indexOf("app.post('/api/recompute-tiles'");
  assert.ok(routeStart !== -1, 'POST /api/recompute-tiles must exist in server.ts');
  const routeSlice = serverSource.slice(routeStart, routeStart + 1800);
  assert.ok(
    !routeSlice.includes('setTimeout('),
    'POST /api/recompute-tiles must not contain a detached setTimeout stub',
  );
  assert.ok(
    routeSlice.includes('resolveAuthorizedTenantId('),
    'POST /api/recompute-tiles must authorize via resolveAuthorizedTenantId',
  );
  assert.ok(
    routeSlice.includes('enqueueTileRecomputeJob('),
    'POST /api/recompute-tiles must enqueue a real _jobs document via enqueueTileRecomputeJob',
  );
});
