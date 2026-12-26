/**
 * ============================================================
 * FILE: scripts/tenant-overlay-worker-isolated.test.ts
 * PURPOSE:
 *   Integration and regression tests for the isolated event-driven tenant
 *   overlay worker (`functions/src/tenantOverlayWorker.ts` and
 *   `src/backend/tenantOverlayWorker.ts`):
 *   - Event-driven `_jobs` creation trigger without 30-second Express polling
 *   - Per-tenant lease contention, burst coalescing, failure release, and
 *     expired-lease recovery
 *   - Projected `.select(...)` + `__name__` cursor-paginated Firestore scans
 *   - Streaming GeoJSON serialization, incremental SHA-256 integrity, and
 *     module-scoped `ContainerClient` reuse
 *   - Chunked `WriteBatch` `_jobs` status transitions
 *   - Express `server.ts` isolated-mode default disabling in-process polling
 *
 * RESPONSIBILITIES:
 *   - Exercise both the Cloud Functions handler (`handleTileRecomputeJobCreated`)
 *     and shared worker primitives with an instrumented transactional,
 *     paginated, batch-capable in-memory Firestore mock (zero network calls)
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';

import {
  ERFS_OVERLAY_SELECT_FIELDS,
  PROPERTY_DATA_OVERLAY_SELECT_FIELDS,
  TENANT_OVERLAY_LEASE_DOC_ID,
  acquireTenantOverlayLease,
  buildAndPublishTenantOverlay,
  clearAzureContainerClientCache,
  createAzureTenantOverlayBlobStore,
  processTenantOverlayJob,
  shouldStartInProcessTenantOverlayWorker,
  type FirestoreCollectionLike,
  type FirestoreDbLike,
  type FirestoreDocLike,
  type FirestoreDocRefLike,
  type FirestoreQueryLike,
} from '../src/backend/tenantOverlayWorker';
import {
  clearContainerClientCache,
  createAzureOverlayBlobStore,
  handleTileRecomputeJobCreated,
} from '../functions/src/tenantOverlayWorker.js';
import type { TenantOverlayManifest } from '../src/types/tenantOverlay';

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

interface QueryAuditEntry {
  collection: string;
  filters: Array<[string, string, unknown]>;
  selectFields: string[] | null;
  orderByField: string | null;
  startAfterId: string | null;
  limitCount: number | null;
  returnedCount: number;
}

function projectRecord(data: Record<string, unknown>, fields: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const fieldPath of fields) {
    const parts = fieldPath.split('.');
    let srcCursor: unknown = data;
    let found = true;
    for (const part of parts) {
      if (srcCursor && typeof srcCursor === 'object' && part in (srcCursor as Record<string, unknown>)) {
        srcCursor = (srcCursor as Record<string, unknown>)[part];
      } else {
        found = false;
        break;
      }
    }
    if (!found) continue;

    let dstCursor = out;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const part = parts[i];
      if (!dstCursor[part] || typeof dstCursor[part] !== 'object') {
        dstCursor[part] = {};
      }
      dstCursor = dstCursor[part] as Record<string, unknown>;
    }
    dstCursor[parts[parts.length - 1]] = srcCursor;
  }
  return out;
}

/**
 * Full-featured in-memory Firestore test double supporting:
 * - `.select(...)` projection
 * - `.orderBy('__name__', 'asc')`
 * - `.startAfter(lastDoc)` cursor pagination
 * - `.limit(n)`
 * - `batch()` with commit tracking
 * - `runTransaction()` with serialized execution (atomic lease contention)
 */
function createInstrumentedFirestore(initial: Record<string, StoredDoc[]> = {}) {
  const collections = new Map<string, StoredDoc[]>();
  for (const [name, docs] of Object.entries(initial)) {
    collections.set(
      name,
      docs.map((d) => ({ id: d.id, data: structuredClone(d.data) })),
    );
  }

  const queryLog: QueryAuditEntry[] = [];
  const batchCommitSizes: number[] = [];
  let unbatchedUpdateCount = 0;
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
    _collection: collectionName,
    _id: id,
    async get() {
      const found = getList(collectionName).find((d) => d.id === id);
      return {
        id,
        exists: Boolean(found),
        data: () => (found ? structuredClone(found.data) : undefined),
        ref: makeDocRef(collectionName, id),
      };
    },
    async set(data: Record<string, unknown>) {
      const list = getList(collectionName);
      const idx = list.findIndex((d) => d.id === id);
      if (idx >= 0) list[idx] = { id, data: structuredClone(data) };
      else list.push({ id, data: structuredClone(data) });
    },
    async update(patch: Record<string, unknown>) {
      unbatchedUpdateCount += 1;
      const found = getList(collectionName).find((d) => d.id === id);
      if (found) Object.assign(found.data, structuredClone(patch));
    },
    async delete() {
      const list = getList(collectionName);
      const idx = list.findIndex((d) => d.id === id);
      if (idx >= 0) list.splice(idx, 1);
    },
  });

  const makeCollection = (collectionName: string): FirestoreCollectionLike => {
    const makeQuery = (state: {
      filters: Array<[string, string, unknown]>;
      selectFields: string[] | null;
      orderByField: string | null;
      startAfterId: string | null;
      limitCount: number | null;
    }): FirestoreQueryLike => ({
      where(field, op, value) {
        return makeQuery({ ...state, filters: [...state.filters, [field, op, value]] });
      },
      select(...fields) {
        return makeQuery({ ...state, selectFields: fields });
      },
      orderBy(field) {
        return makeQuery({ ...state, orderByField: field });
      },
      startAfter(...values) {
        const first = values[0] as { id?: string } | string | undefined;
        const cursorId = typeof first === 'string' ? first : (first?.id ?? null);
        return makeQuery({ ...state, startAfterId: cursorId });
      },
      limit(count) {
        return makeQuery({ ...state, limitCount: count });
      },
      async get() {
        let matched = getList(collectionName).filter((entry) =>
          state.filters.every(([field, op, val]) => {
            if (op === '==') return entry.data[field] === val;
            return true;
          }),
        );

        if (state.orderByField === '__name__') {
          matched = [...matched].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        }
        if (state.startAfterId !== null) {
          matched = matched.filter((entry) => entry.id > state.startAfterId!);
        }
        if (state.limitCount !== null) {
          matched = matched.slice(0, state.limitCount);
        }

        queryLog.push({
          collection: collectionName,
          filters: [...state.filters],
          selectFields: state.selectFields ? [...state.selectFields] : null,
          orderByField: state.orderByField,
          startAfterId: state.startAfterId,
          limitCount: state.limitCount,
          returnedCount: matched.length,
        });

        const docs: FirestoreDocLike[] = matched.map((entry) => ({
          id: entry.id,
          exists: true,
          data: () =>
            state.selectFields
              ? projectRecord(entry.data, state.selectFields)
              : structuredClone(entry.data),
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

    const baseQuery = makeQuery({
      filters: [],
      selectFields: null,
      orderByField: null,
      startAfterId: null,
      limitCount: null,
    });

    return {
      ...baseQuery,
      doc(id: string) {
        return makeDocRef(collectionName, id);
      },
      async add(data: Record<string, unknown>) {
        const id = `doc-${seq++}`;
        getList(collectionName).push({ id, data: structuredClone(data) });
        return { id };
      },
    };
  };

  const db: FirestoreDbLike = {
    collection: (name: string) => makeCollection(name),
    batch() {
      const ops: Array<() => void> = [];
      return {
        update(ref, patch) {
          const typed = ref as unknown as { _collection: string; _id: string };
          ops.push(() => {
            const found = getList(typed._collection).find((d) => d.id === typed._id);
            if (found) Object.assign(found.data, structuredClone(patch));
          });
        },
        async commit() {
          batchCommitSizes.push(ops.length);
          for (const op of ops) op();
        },
      };
    },
    async runTransaction<T>(fn: (tx: {
      get: (ref: FirestoreDocRefLike) => Promise<FirestoreDocLike>;
      set: (ref: FirestoreDocRefLike, data: Record<string, unknown>) => void;
      delete: (ref: FirestoreDocRefLike) => void;
    }) => Promise<T>): Promise<T> {
      const run = async (): Promise<T> => {
        const stagedWrites: Array<() => Promise<unknown>> = [];
        const tx = {
          get: (ref: FirestoreDocRefLike) => ref.get(),
          set: (ref: FirestoreDocRefLike, data: Record<string, unknown>) => {
            stagedWrites.push(() => ref.set(data));
          },
          delete: (ref: FirestoreDocRefLike) => {
            stagedWrites.push(() => (ref.delete ? ref.delete() : Promise.resolve()));
          },
        };
        const result = await fn(tx);
        for (const write of stagedWrites) {
          await write();
        }
        return result;
      };
      const next = txChain.then(run, run);
      txChain = next.catch(() => undefined);
      return next;
    },
  };

  return {
    db,
    collections,
    queryLog,
    batchCommitSizes,
    getUnbatchedUpdateCount: () => unbatchedUpdateCount,
  };
}

async function consumeReadable(stream: Readable): Promise<{ buffer: Buffer; chunkCount: number }> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return { buffer: Buffer.concat(chunks), chunkCount: chunks.length };
}

// ---------------------------------------------------------------------------
// 1. Event-driven Cloud Function ignores unrelated jobs with 0 extra reads
// ---------------------------------------------------------------------------
test('1. handleTileRecomputeJobCreated ignores non-tile_recompute or non-pending _jobs with zero reads', async () => {
  const { db, queryLog } = createInstrumentedFirestore();
  let uploadCalls = 0;

  const deps = {
    db,
    blobStore: {
      async uploadStream() {
        uploadCalls += 1;
      },
    },
  };

  const r1 = await handleTileRecomputeJobCreated(
    { id: 'job-other', data: () => ({ type: 'feasibility_export', status: 'pending', tenantId: 'tenant-a' }) },
    deps,
  );
  const r2 = await handleTileRecomputeJobCreated(
    { id: 'job-done', data: () => ({ type: 'tile_recompute', status: 'completed', tenantId: 'tenant-a' }) },
    deps,
  );

  assert.equal(r1.status, 'ignored');
  assert.equal(r2.status, 'ignored');
  assert.equal(queryLog.length, 0);
  assert.equal(uploadCalls, 0);
});

// ---------------------------------------------------------------------------
// 2. Projected cursor pagination + two-way merge + streaming SHA-256 integrity
// ---------------------------------------------------------------------------
test('2. Worker queries with .select() projection and __name__ cursor pagination, streaming deterministic GeoJSON & SHA-256', async () => {
  const { db, queryLog } = createInstrumentedFirestore({
    property_data: [
      {
        id: 'p-05',
        data: {
          tenantId: 'tenant-a',
          erfNumber: 'ERF-5',
          valuation: { estimatedValue: 5_000_000, comparables: ['heavy-unused-payload'] },
          risk: { totalScore: 15, factors: ['heavy-unused'] },
          forecast: { tenYearSeries: new Array(100).fill(1) },
          rental: { yield: 0.08 },
          segmentation: { tier: 'prime' },
          propertyType: 'Residential',
          coordinates: CAPE_TOWN_POLYGON,
        },
      },
      {
        id: 'p-01',
        data: {
          tenantId: 'tenant-a',
          erfNumber: 'ERF-1',
          valuation: { estimatedValue: 1_000_000 },
          risk: { totalScore: 10 },
          propertyType: 'Commercial',
          location: { lng: 18.42, lat: -33.92 },
        },
      },
      {
        id: 'p-03-null',
        data: {
          tenantId: 'tenant-a',
          erfNumber: 'ERF-NULL',
          location: { lng: 0, lat: 0 },
        },
      },
      {
        id: 'p-04',
        data: {
          tenantId: 'tenant-a',
          erfNumber: 'ERF-4',
          valuation: { estimatedValue: 4_000_000 },
          risk: { totalScore: 22 },
          propertyType: 'Industrial',
          coordinates: CAPE_TOWN_POLYGON,
        },
      },
      {
        id: 'p-02-other-tenant',
        data: {
          tenantId: 'tenant-b',
          erfNumber: 'ERF-SECRET',
          coordinates: CAPE_TOWN_POLYGON,
        },
      },
    ],
    erfs: [
      {
        id: 'e-03',
        data: {
          tenantId: 'tenant-a',
          erfNumber: 'ERF-E3',
          valuationZar: 3_000_000,
          allotmentArea: 'Green Point',
          propertyType: 'Residential',
          zoningRaw: 'unused-extra-metadata',
          coordinates: CAPE_TOWN_POLYGON,
        },
      },
      {
        id: 'e-01',
        data: {
          tenantId: 'tenant-a',
          erfNumber: 'ERF-E1',
          valuationZar: 2_000_000,
          allotmentArea: 'Sea Point',
          coordinates: CAPE_TOWN_POLYGON,
        },
      },
      {
        id: 'e-02',
        data: {
          tenantId: 'tenant-a',
          erfNumber: 'ERF-E2',
          valuationZar: 2_500_000,
          allotmentArea: 'Claremont',
          coordinates: CAPE_TOWN_POLYGON,
        },
      },
    ],
  });

  const uploaded = new Map<string, { buffer: Buffer; chunkCount: number; contentType: string }>();
  const { manifest } = await buildAndPublishTenantOverlay(
    {
      db,
      pageSize: 2,
      now: () => new Date('2026-12-26T10:00:00.000Z'),
      blobStore: {
        async uploadStream(blobPath, stream, contentType) {
          const { buffer, chunkCount } = await consumeReadable(stream);
          uploaded.set(blobPath, { buffer, chunkCount, contentType });
        },
      },
    },
    'tenant-a',
  );

  // Verify paginated & projected queries for both collections
  const propQueries = queryLog.filter((q) => q.collection === 'property_data');
  const erfQueries = queryLog.filter((q) => q.collection === 'erfs');

  // 4 tenant-a property_data docs with pageSize=2 -> 3 queries (page1:2, page2:2, page3:0)
  assert.equal(propQueries.length, 3);
  assert.deepEqual(propQueries[0].selectFields, [...PROPERTY_DATA_OVERLAY_SELECT_FIELDS]);
  assert.equal(propQueries[0].orderByField, '__name__');
  assert.equal(propQueries[0].limitCount, 2);
  assert.equal(propQueries[0].startAfterId, null);
  assert.equal(propQueries[1].startAfterId, 'p-03-null');
  assert.equal(propQueries[2].startAfterId, 'p-05');
  assert.ok(propQueries.every((q) => q.returnedCount <= 2));

  // 3 tenant-a erfs docs with pageSize=2 -> 2 queries (page1:2, page2:1)
  assert.equal(erfQueries.length, 2);
  assert.deepEqual(erfQueries[0].selectFields, [...ERFS_OVERLAY_SELECT_FIELDS]);
  assert.equal(erfQueries[0].orderByField, '__name__');
  assert.equal(erfQueries[0].limitCount, 2);
  assert.equal(erfQueries[1].startAfterId, 'e-02');
  assert.ok(erfQueries.every((q) => q.returnedCount <= 2));

  // Verify streamed upload integrity, deterministic sorting, and SHA-256
  const entry = uploaded.get(manifest.blobPath);
  assert.ok(entry, 'expected streamed upload at manifest.blobPath');
  assert.equal(entry.contentType, 'application/geo+json');
  assert.ok(entry.chunkCount > 2, 'payload must stream in incremental chunks');

  const expectedSha = crypto.createHash('sha256').update(entry.buffer).digest('hex');
  assert.equal(manifest.sha256, expectedSha);
  assert.equal(manifest.bytes, entry.buffer.byteLength);
  assert.equal(manifest.featureCount, 6);

  const parsed = JSON.parse(entry.buffer.toString('utf8')) as GeoJSON.FeatureCollection;
  assert.equal(parsed.type, 'FeatureCollection');
  assert.deepEqual(
    parsed.features.map((f) => f.properties?.id),
    ['e-01', 'e-02', 'e-03', 'p-01', 'p-04', 'p-05'],
  );
  assert.equal(
    parsed.features.every((f) => f.properties?.tenantId === 'tenant-a'),
    true,
  );
  // Byte-for-byte match against standard JSON.stringify
  assert.equal(entry.buffer.toString('utf8'), JSON.stringify(parsed));
});

// ---------------------------------------------------------------------------
// 3. Burst _jobs contention: per-tenant lease coalesces into 1 upload + WriteBatch
// ---------------------------------------------------------------------------
test('3. Burst _jobs for the same tenant coalesce under one per-tenant lease with WriteBatch transitions', async () => {
  const burstJobs = Array.from({ length: 5 }, (_, i) => ({
    id: `burst-job-${i + 1}`,
    data: { type: 'tile_recompute', tenantId: 'tenant-burst', status: 'pending' },
  }));

  const { db, collections, batchCommitSizes, getUnbatchedUpdateCount } = createInstrumentedFirestore({
    property_data: [
      {
        id: 'prop-1',
        data: { tenantId: 'tenant-burst', erfNumber: 'ERF-1', coordinates: CAPE_TOWN_POLYGON },
      },
    ],
    _jobs: burstJobs,
  });

  let uploadCount = 0;
  const fixedNow = () => new Date('2026-12-26T11:00:00.000Z');

  const blobStore = {
    async uploadStream(_blobPath: string, stream: Readable) {
      uploadCount += 1;
      await new Promise((r) => setTimeout(r, 20));
      await consumeReadable(stream);
    },
  };

  // Fire 5 concurrent Cloud Function invocations for the same tenant
  const results = await Promise.all(
    burstJobs.map((job) =>
      handleTileRecomputeJobCreated(
        {
          id: job.id,
          data: () => ({ ...job.data }),
          ref: db.collection('_jobs').doc(job.id),
        },
        { db, blobStore, now: fixedNow },
      ),
    ),
  );

  const completedRuns = results.filter((r) => r.status === 'completed');
  const coalescedRuns = results.filter((r) => r.status === 'coalesced');

  assert.equal(completedRuns.length, 1, 'exactly one invocation must win the per-tenant lease');
  assert.equal(coalescedRuns.length, 4, 'other 4 concurrent invocations must coalesce');
  assert.equal(completedRuns[0].completedJobs, 5, 'winning worker must complete all 5 burst jobs');
  assert.equal(uploadCount, 1, 'burst must produce exactly 1 Azure Blob streaming upload');

  // All 5 jobs transitioned via WriteBatch (processing batch + completed batch) and 0 unbatched updates
  assert.equal(getUnbatchedUpdateCount(), 0, 'all _jobs status transitions must use WriteBatch');
  assert.deepEqual(batchCommitSizes, [5, 5]);

  const storedJobs = collections.get('_jobs') ?? [];
  assert.equal(
    storedJobs.every((j) => j.data.status === 'completed' && typeof j.data.artifactPath === 'string'),
    true,
  );

  // Lease must be released after completion
  const leaseSnap = await db
    .collection('tenants/tenant-burst/tile_artifacts')
    .doc(TENANT_OVERLAY_LEASE_DOC_ID)
    .get();
  assert.equal(leaseSnap.exists, false, 'per-tenant lease must be released after completion');
});

// ---------------------------------------------------------------------------
// 4. Lease recovery after build failure AND after crashed-worker TTL expiration
// ---------------------------------------------------------------------------
test('4. Lease is released on build failure and expired leases from crashed workers are reclaimed', async () => {
  const { db, collections } = createInstrumentedFirestore({
    property_data: [
      {
        id: 'prop-1',
        data: { tenantId: 'tenant-rec', erfNumber: 'ERF-1', coordinates: CAPE_TOWN_POLYGON },
      },
    ],
    _jobs: [
      { id: 'job-fail', data: { type: 'tile_recompute', tenantId: 'tenant-rec', status: 'pending' } },
    ],
  });

  // 4a. First build fails during Azure upload -> job marked failed, lease released in finally
  const failRes = await handleTileRecomputeJobCreated(
    {
      id: 'job-fail',
      data: () => ({ type: 'tile_recompute', tenantId: 'tenant-rec', status: 'pending' }),
      ref: db.collection('_jobs').doc('job-fail'),
    },
    {
      db,
      now: () => new Date('2026-12-26T12:00:00.000Z'),
      logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
      blobStore: {
        async uploadStream(_path, stream) {
          stream.resume();
          throw new Error('Transient Azure 503');
        },
      },
    },
  );

  assert.equal(failRes.status, 'failed');
  assert.equal(failRes.failedJobs, 1);
  assert.equal(collections.get('_jobs')?.[0].data.status, 'failed');

  const leaseAfterFail = await db
    .collection('tenants/tenant-rec/tile_artifacts')
    .doc(TENANT_OVERLAY_LEASE_DOC_ID)
    .get();
  assert.equal(leaseAfterFail.exists, false, 'lease must be released even when upload fails');

  // 4b. Simulate crashed worker leaving an expired active lease (expiresAtMs in the past)
  const crashedAt = new Date('2026-12-26T12:00:00.000Z');
  await acquireTenantOverlayLease(db, 'tenant-rec', {
    ownerId: 'crashed-worker-1',
    now: crashedAt,
    leaseTtlMs: 60_000,
  });

  // Unexpired check (30s later) -> blocked
  const blocked = await acquireTenantOverlayLease(db, 'tenant-rec', {
    ownerId: 'worker-2',
    now: new Date('2026-12-26T12:00:30.000Z'),
    leaseTtlMs: 60_000,
  });
  assert.equal(blocked.acquired, false);

  // Expired check (61s later) -> reclaimed and rebuild succeeds
  const jobRecover = {
    id: 'job-recover',
    data: { type: 'tile_recompute', tenantId: 'tenant-rec', status: 'pending' },
  };
  collections.get('_jobs')?.push(jobRecover);

  const recovered = await processTenantOverlayJob(
    {
      db,
      now: () => new Date('2026-12-26T12:01:05.000Z'),
      leaseTtlMs: 60_000,
      blobStore: {
        async uploadStream(_path, stream) {
          await consumeReadable(stream);
        },
      },
    },
    {
      id: jobRecover.id,
      data: () => ({ ...jobRecover.data }),
      ref: db.collection('_jobs').doc(jobRecover.id),
    },
  );

  assert.equal(recovered.status, 'completed');
  assert.equal(recovered.completedJobs, 1);
  const manifestSnap = await db
    .collection('tenants/tenant-rec/tile_artifacts')
    .doc('properties_overlay')
    .get();
  const manifest = manifestSnap.data() as unknown as TenantOverlayManifest;
  assert.equal(manifest.tenantId, 'tenant-rec');
  assert.equal(manifest.featureCount, 1);
});

// ---------------------------------------------------------------------------
// 5. Module-scoped Azure ContainerClient reuse across multiple uploads
// ---------------------------------------------------------------------------
test('5. Azure blob store reuses module-scoped ContainerClient across uploads and uses uploadStream', async () => {
  clearAzureContainerClientCache();
  clearContainerClientCache();

  let backendClientConstructs = 0;
  const backendStreamCalls: string[] = [];

  const backendStore = createAzureTenantOverlayBlobStore({
    connectionString: 'DefaultEndpointsProtocol=https;AccountName=testacct;AccountKey=mock-test-key',
    container: 'app-uploads',
    loadSdk: async () => ({
      BlobServiceClient: {
        fromConnectionString() {
          backendClientConstructs += 1;
          return {
            getContainerClient() {
              return {
                getBlockBlobClient(blobPath: string) {
                  return {
                    async uploadStream(stream: Readable) {
                      backendStreamCalls.push(blobPath);
                      await consumeReadable(stream);
                    },
                  };
                },
              };
            },
          };
        },
      },
    }),
  });

  await backendStore.uploadStream!('tenants/a/overlays/properties-v1.geojson', Readable.from(['{}']), 'application/geo+json');
  await backendStore.uploadStream!('tenants/b/overlays/properties-v2.geojson', Readable.from(['{}']), 'application/geo+json');

  assert.equal(backendClientConstructs, 1, 'BlobServiceClient/ContainerClient must be constructed once and reused');
  assert.deepEqual(backendStreamCalls, [
    'tenants/a/overlays/properties-v1.geojson',
    'tenants/b/overlays/properties-v2.geojson',
  ]);

  // Also verify functions/src/tenantOverlayWorker.ts ContainerClient reuse
  let fnClientConstructs = 0;
  const fnStreamCalls: string[] = [];

  const fnStore = createAzureOverlayBlobStore({
    connectionString: 'DefaultEndpointsProtocol=https;AccountName=testacct;AccountKey=mock-test-key',
    container: 'app-uploads',
    clientFactory: () => {
      fnClientConstructs += 1;
      return {
        getBlockBlobClient(blobPath: string) {
          return {
            async uploadStream(stream: Readable) {
              fnStreamCalls.push(blobPath);
              await consumeReadable(stream);
            },
          };
        },
      } as never;
    },
  });

  await fnStore.uploadStream('tenants/a/overlays/properties-v1.geojson', Readable.from(['{}']), 'application/geo+json');
  await fnStore.uploadStream('tenants/b/overlays/properties-v2.geojson', Readable.from(['{}']), 'application/geo+json');

  assert.equal(fnClientConstructs, 1, 'Cloud Function ContainerClient must be cached at module scope');
  assert.equal(fnStreamCalls.length, 2);

  clearAzureContainerClientCache();
  clearContainerClientCache();
});

// ---------------------------------------------------------------------------
// 6. Express server.ts disables in-process polling by default + Functions export
// ---------------------------------------------------------------------------
test('6. Express server.ts does not run in-process worker by default and functions/src/index.ts exports onTileRecomputeJobCreated', () => {
  assert.equal(shouldStartInProcessTenantOverlayWorker({}), false);
  assert.equal(
    shouldStartInProcessTenantOverlayWorker({
      TENANT_OVERLAY_ISOLATED_WORKER: 'true',
      TENANT_OVERLAY_IN_PROCESS_WORKER: 'true',
    }),
    false,
  );
  assert.equal(
    shouldStartInProcessTenantOverlayWorker({
      TENANT_OVERLAY_WORKER_ENABLED: 'false',
      TENANT_OVERLAY_IN_PROCESS_WORKER: 'true',
    }),
    false,
  );
  assert.equal(
    shouldStartInProcessTenantOverlayWorker({ TENANT_OVERLAY_IN_PROCESS_WORKER: 'true' }),
    true,
  );

  const serverSrc = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.match(
    serverSrc,
    /shouldStartInProcessTenantOverlayWorker\(\)/,
    'server.ts must gate startTenantOverlayWorker behind shouldStartInProcessTenantOverlayWorker()',
  );

  const functionsIndexSrc = readFileSync(new URL('../functions/src/index.ts', import.meta.url), 'utf8');
  assert.match(
    functionsIndexSrc,
    /export\s*\{\s*onTileRecomputeJobCreated\s*\}\s*from\s*'\.\/tenantOverlayWorker'/,
    'functions/src/index.ts must re-export onTileRecomputeJobCreated',
  );
});
