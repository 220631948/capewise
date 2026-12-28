/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/PermitwiseJobService.durable.test.ts
 * PURPOSE:
 *   Tests durable Firestore/LRU job stores, real Turf.js spatial buffer &
 *   intersect execution, real parcel/DMS feasibility evaluation (no Claremont
 *   SR1 stub), stalled job sweeper lifecycle, and production 500 error redaction.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  PermitwiseJobService,
  MemoryPermitwiseJobStore,
  FirestorePermitwiseJobStore,
  isValidSpatialJobKey,
  type FirestoreJobClient,
  type FirestoreJobCollectionRef,
  type FirestoreJobQuery,
  type IPermitwiseJobStore,
  type PermitwiseJobRecord,
} from '../PermitwiseJobService';

function createMockFirestoreClient() {
  const collections = new Map<string, Map<string, Record<string, unknown>>>();

  const getColMap = (name: string) => {
    let map = collections.get(name);
    if (!map) {
      map = new Map<string, Record<string, unknown>>();
      collections.set(name, map);
    }
    return map;
  };

  const makeQuery = (
    name: string,
    filters: Array<{ field: string; value: unknown }> = [],
    maxLimit = Infinity
  ): FirestoreJobQuery => ({
    where(field: string, _op: string, value: unknown) {
      return makeQuery(name, [...filters, { field, value }], maxLimit);
    },
    limit(n: number) {
      return makeQuery(name, filters, n);
    },
    async get() {
      const col = getColMap(name);
      const docs: Array<{ id: string; data: () => Record<string, unknown> }> = [];
      for (const [id, data] of col.entries()) {
        const matches = filters.every((f) => data[f.field] === f.value);
        if (matches) {
          docs.push({ id, data: () => ({ ...data }) });
          if (docs.length >= maxLimit) break;
        }
      }
      return { docs };
    },
  });

  const client: FirestoreJobClient = {
    collection(name: string): FirestoreJobCollectionRef {
      const baseQuery = makeQuery(name);
      return {
        ...baseQuery,
        doc(id: string) {
          return {
            async set(data: Record<string, unknown>) {
              // Verify no undefined values leaked into Firestore payload
              const checkNoUndefined = (val: unknown, path = 'root'): void => {
                if (val === undefined) {
                  throw new Error(`Undefined value at ${path}`);
                }
                if (Array.isArray(val)) {
                  val.forEach((item, idx) => checkNoUndefined(item, `${path}[${idx}]`));
                } else if (val !== null && typeof val === 'object' && !(val instanceof Date)) {
                  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
                    checkNoUndefined(v, `${path}.${k}`);
                  }
                }
              };
              checkNoUndefined(data);
              getColMap(name).set(id, { ...data });
            },
            async get() {
              const found = getColMap(name).get(id);
              return {
                exists: found !== undefined,
                data: () => (found ? { ...found } : undefined),
              };
            },
          };
        },
      };
    },
  };

  return { client, collections };
}

function createMockRes() {
  const state: { status: number; headers: Record<string, string>; body: Record<string, unknown> | null } = {
    status: 0,
    headers: {},
    body: null,
  };
  const res = {
    setHeader(name: string, value: string) {
      state.headers[name] = value;
    },
    status(code: number) {
      state.status = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      state.body = body;
      return this;
    },
  };
  return { res: res as unknown as import('express').Response, state };
}

describe('PermitwiseJobService durable spatial & feasibility runner', () => {
  const origNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = origNodeEnv;
  });

  it('validates spatial job keys and executes real Turf.js buffer jobs', async () => {
    const store = new MemoryPermitwiseJobStore();
    const deps = { store, autoProcessAsync: false };

    const proposal = {
      operation: 'buffer',
      center: [18.4241, -33.9249],
      radiusMeters: 250,
      steps: 32,
    };
    const jobKey =
      'spatial-buffer-' +
      crypto.createHash('sha256').update(JSON.stringify(proposal)).digest('hex').slice(0, 26);

    assert.strictEqual(jobKey.length, 41);
    assert.strictEqual(isValidSpatialJobKey(jobKey), true);

    const accepted = await PermitwiseJobService.enqueueJob(
      {
        tenantId: 'tenant-spatial',
        userId: 'planner-1',
        jobType: 'spatial_buffer',
        jobKey,
        proposal,
      },
      deps
    );
    assert.strictEqual(accepted.status, 'ACCEPTED');
    assert.strictEqual(accepted.jobType, 'spatial_buffer');

    const completed = await PermitwiseJobService.executeJobRunner(accepted.jobId, deps);
    assert.strictEqual(completed.status, 'COMPLETED');
    assert.strictEqual(completed.currentStage, 'FINISHED');
    assert.strictEqual(completed.result?.operation, 'buffer');
    assert.strictEqual(completed.result?.crs, 'EPSG:4326');
    const feature = completed.result?.feature as GeoJSON.Feature<GeoJSON.Polygon>;
    assert.strictEqual(feature.type, 'Feature');
    assert.strictEqual(feature.geometry.type, 'Polygon');
    assert.ok(feature.geometry.coordinates[0].length >= 16);
  });

  it('executes real Turf.js intersection jobs for overlapping and disjoint polygons', async () => {
    const store = new MemoryPermitwiseJobStore();
    const deps = { store, autoProcessAsync: false };

    const poly1: GeoJSON.Feature<GeoJSON.Polygon> = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [[[18.4, -33.9], [18.5, -33.9], [18.5, -34.0], [18.4, -34.0], [18.4, -33.9]]],
      },
    };
    const poly2: GeoJSON.Feature<GeoJSON.Polygon> = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [[[18.45, -33.95], [18.55, -33.95], [18.55, -34.05], [18.45, -34.05], [18.45, -33.95]]],
      },
    };

    const proposal = { operation: 'intersect', feature1: poly1, feature2: poly2 };
    const jobKey =
      'spatial-intersect-' +
      crypto.createHash('sha256').update(JSON.stringify(proposal)).digest('hex').slice(0, 26);

    assert.strictEqual(jobKey.length, 44);
    assert.strictEqual(isValidSpatialJobKey(jobKey), true);

    const accepted = await PermitwiseJobService.enqueueJob(
      {
        tenantId: 'tenant-spatial',
        userId: 'planner-1',
        jobType: 'spatial_intersect',
        jobKey,
        proposal,
      },
      deps
    );
    const completed = await PermitwiseJobService.executeJobRunner(accepted.jobId, deps);
    assert.strictEqual(completed.status, 'COMPLETED');
    assert.strictEqual(completed.result?.operation, 'intersect');
    assert.strictEqual(completed.result?.intersects, true);
    const intersection = completed.result?.feature as GeoJSON.Feature<GeoJSON.Polygon>;
    assert.ok(intersection);
    assert.strictEqual(intersection.geometry.type, 'Polygon');
  });

  it('never returns hardcoded Claremont SR1 data for unrelated feasibility parcels', async () => {
    const store = new MemoryPermitwiseJobStore();
    const deps = { store, autoProcessAsync: false };

    // 1. Known parcel C01600070000102900000 resolves to Cafda Village, Retreat (495 m²), not Claremont (850 m²)
    const known = await PermitwiseJobService.enqueueJob(
      { tenantId: 'tenant-1', userId: 'u1', sg26: 'C01600070000102900000' },
      deps
    );
    const knownDone = await PermitwiseJobService.executeJobRunner(known.jobId, deps);
    assert.strictEqual(knownDone.status, 'COMPLETED');
    const cadastre = knownDone.result?.cadastre as Record<string, unknown>;
    assert.strictEqual(cadastre.suburb, 'Cafda Village, Retreat');
    assert.strictEqual(cadastre.areaM2, 495);

    // 2. Unrelated unknown parcel without zoningCode fails cleanly with MISSING_PARCEL_FACTS
    const unknown = await PermitwiseJobService.enqueueJob(
      { tenantId: 'tenant-1', userId: 'u1', sg26: 'C01600070009999900000' },
      deps
    );
    const unknownDone = await PermitwiseJobService.executeJobRunner(unknown.jobId, deps);
    assert.strictEqual(unknownDone.status, 'FAILED');
    assert.strictEqual(unknownDone.error?.code, 'MISSING_PARCEL_FACTS');
    assert.strictEqual(unknownDone.result, undefined);

    // 3. Unrelated parcel with explicit GB1 zoning evaluates GB1 rules, never SR1 Claremont
    const gb1 = await PermitwiseJobService.enqueueJob(
      {
        tenantId: 'tenant-1',
        userId: 'u1',
        sg26: 'C01600070008888800000',
        proposal: { zoningCode: 'GB1', suburb: 'Woodstock', areaM2: 1200 },
      },
      deps
    );
    const gb1Done = await PermitwiseJobService.executeJobRunner(gb1.jobId, deps);
    assert.strictEqual(gb1Done.status, 'COMPLETED');
    const gb1Zoning = gb1Done.result?.zoning as Record<string, unknown>;
    const gb1Cadastre = gb1Done.result?.cadastre as Record<string, unknown>;
    assert.strictEqual(gb1Zoning.code, 'GB1');
    assert.strictEqual(gb1Cadastre.suburb, 'Woodstock');
  });

  it('evicts entries past maxEntries (LRU) and expires entries past ttlMs in MemoryPermitwiseJobStore', async () => {
    let clock = 1_000_000;
    const store = new MemoryPermitwiseJobStore({
      maxEntries: 2,
      ttlMs: 5_000,
      now: () => clock,
    });
    const deps = { store, autoProcessAsync: false };

    const j1 = await PermitwiseJobService.enqueueJob(
      { tenantId: 't1', userId: 'u1', sg26: 'C01600070000102900001', force: true },
      deps
    );
    const j2 = await PermitwiseJobService.enqueueJob(
      { tenantId: 't1', userId: 'u1', sg26: 'C01600070000102900002', force: true },
      deps
    );

    // Touch j1 so j2 becomes least-recently-used
    assert.ok(await store.getJob(j1.jobId));

    const j3 = await PermitwiseJobService.enqueueJob(
      { tenantId: 't1', userId: 'u1', sg26: 'C01600070000102900003', force: true },
      deps
    );

    assert.strictEqual(store.size(), 2);
    assert.strictEqual(await store.getJob(j2.jobId), null, 'LRU entry j2 should be evicted');
    assert.ok(await store.getJob(j1.jobId));
    assert.ok(await store.getJob(j3.jobId));

    // Advance clock past TTL
    clock += 6_000;
    assert.strictEqual(await store.getJob(j1.jobId), null, 'Expired entry j1 should return null');
    assert.strictEqual(await store.getJob(j3.jobId), null, 'Expired entry j3 should return null');
    assert.strictEqual(store.size(), 0);
  });

  it('persists, reads, deduplicates, recovers stalled jobs, and expires TTL in FirestorePermitwiseJobStore', async () => {
    let clock = 2_000_000;
    const { client, collections } = createMockFirestoreClient();
    const store = new FirestorePermitwiseJobStore(client, {
      collectionName: 'permitwiseJobs',
      ttlMs: 10_000,
      now: () => clock,
    });
    const deps = { store, autoProcessAsync: false };

    const first = await PermitwiseJobService.enqueueJob(
      { tenantId: 'tenant-fs', userId: 'u1', sg26: 'C01600070000102900000' },
      deps
    );

    // Verify stored in Firestore with expiresAt Date
    const rawDoc = collections.get('permitwiseJobs')?.get(first.jobId);
    assert.ok(rawDoc);
    assert.ok(rawDoc.expiresAt instanceof Date);

    // Dedupe works across store reads
    const dup = await PermitwiseJobService.enqueueJob(
      { tenantId: 'tenant-fs', userId: 'u2', sg26: 'C01600070000102900000' },
      deps
    );
    assert.strictEqual(dup.deDuplicated, true);
    assert.strictEqual(dup.jobId, first.jobId);

    // Mark as stalled RUNNING and verify recovery
    const loaded = await store.getJob(first.jobId);
    assert.ok(loaded);
    loaded.status = 'RUNNING';
    loaded.startedAt = new Date(clock - 120_000).toISOString();
    await store.saveJob(loaded);

    const recovered = await PermitwiseJobService.recoverStalledJobs(60_000, deps);
    assert.strictEqual(recovered, 1);
    const afterRecovery = await store.getJob(first.jobId);
    assert.strictEqual(afterRecovery?.status, 'FAILED');
    assert.strictEqual(afterRecovery?.error?.retryable, true);

    // Advance past TTL -> document treated as expired
    clock += 11_000;
    assert.strictEqual(await store.getJob(first.jobId), null);
  });

  it('schedules periodic stalled job recovery and cleans up timer on stop()', async () => {
    const store = new MemoryPermitwiseJobStore();
    const deps = { store, autoProcessAsync: false };
    const { jobId } = await PermitwiseJobService.enqueueJob(
      { tenantId: 'tenant-sweep', userId: 'u1', sg26: 'C01600070000102900000' },
      deps
    );
    const job = await store.getJob(jobId);
    assert.ok(job);
    job.status = 'RUNNING';
    job.startedAt = new Date(Date.now() - 120_000).toISOString();
    await store.saveJob(job);

    let recoveredTotal = 0;
    const sweeper = PermitwiseJobService.startStalledJobSweeper({
      intervalMs: 25,
      staleThresholdMs: 60_000,
      getDeps: () => deps,
      onRecovered: (count) => {
        recoveredTotal += count;
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 90));
    sweeper.stop();

    assert.strictEqual(recoveredTotal, 1);
    const updated = await store.getJob(jobId);
    assert.strictEqual(updated?.status, 'FAILED');
    assert.strictEqual(updated?.error?.code, 'JOB_TIMEOUT');
    assert.strictEqual(updated?.error?.retryable, true);
  });

  it('redacts raw err.message in production HTTP 500 responses from route handlers', async () => {
    process.env.NODE_ENV = 'production';
    const secretDetail = 'Firestore gRPC internal host 10.0.0.42 credentials error';
    const failingStore: IPermitwiseJobStore = {
      async saveJob(_job: PermitwiseJobRecord) {
        throw new Error(secretDetail);
      },
      async getJob(_jobId: string) {
        throw new Error(secretDetail);
      },
      async findActiveJobByDedupeHash(_hash: string) {
        throw new Error(secretDetail);
      },
      async listStalledJobs(_ms: number) {
        return [];
      },
    };
    const deps = { store: failingStore, autoProcessAsync: false };
    const auth = {
      decodedToken: { uid: 'u1' },
      identity: { uid: 'u1', tenantId: 'tenant-prod', role: 'standard_user', isSuperAdmin: false },
    };

    const enqueueRes = createMockRes();
    await PermitwiseJobService.handleEnqueueAssessmentJob(
      { auth, body: { sg26: 'C01600070000102900000' }, query: {} } as unknown as import('express').Request,
      enqueueRes.res,
      deps
    );
    assert.strictEqual(enqueueRes.state.status, 500);
    assert.strictEqual(enqueueRes.state.body?.code, 'JOB_ENQUEUE_ERROR');
    assert.ok(!String(enqueueRes.state.body?.error).includes(secretDetail));
    assert.strictEqual(enqueueRes.state.body?.error, 'Failed to enqueue assessment job.');

    const statusRes = createMockRes();
    await PermitwiseJobService.handleGetJobStatus(
      { auth, params: { jobId: 'job-pw-123' } } as unknown as import('express').Request,
      statusRes.res,
      deps
    );
    assert.strictEqual(statusRes.state.status, 500);
    assert.strictEqual(statusRes.state.body?.code, 'JOB_STATUS_ERROR');
    assert.ok(!String(statusRes.state.body?.error).includes(secretDetail));
    assert.strictEqual(statusRes.state.body?.error, 'Failed to fetch job status.');
  });
});
