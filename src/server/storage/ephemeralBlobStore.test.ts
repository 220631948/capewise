/**
 * ============================================================
 * FILE: src/server/storage/ephemeralBlobStore.test.ts
 * PURPOSE:
 *   Unit and integration tests covering external-storage mode (mocked Azure
 *   Blob Storage and Firestore) and bounded local fallback mode across:
 *   - Staged GIS uploads & bounded importJobs (importRoutes.ts)
 *   - Shared Firestore & bounded fallback community rate limiting (planningWorkspaceRoutes.ts)
 *   - Bounded MCP session registry & .unref() sweep (mcpSessionOwnership.ts / server.ts)
 *   - Bounded agent SSE sessions, replay cap & .unref() sweep (agentStreamRoutes.ts)
 *   - Bounded tileCache LRU, Blob GeoJSON snapshots & super-admin query cap (propertiesTileFallbackRoute.ts)
 *
 * RESPONSIBILITIES:
 *   - Verify tenant-scoped blob paths, ownership checks, TTL expiry, and delete-on-commit.
 *   - Verify bounded local fallback eviction and periodic .unref() sweep timers.
 *   - Verify zero network/credential requirements in unit tests.
 *
 * ARCHITECTURE ROLE:
 *   Regression and reliability test suite for externalized staging and bounded registries.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, node:fs, express
 *   - ./ephemeralBlobStore.ts
 *   - ../routes/importRoutes.ts
 *   - ../routes/planningWorkspaceRoutes.ts
 *   - ../routes/agentStreamRoutes.ts
 *   - ../routes/propertiesTileFallbackRoute.ts
 *   - ../mcpSessionOwnership.ts
 *
 * DATA FLOW:
 *   Input: Mocked Azure Blob SDK, mocked Firestore, synthetic HTTP requests
 *   Output: Assertions verifying memory bounds, external storage behavior, and cleanup
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial suite for Blob offloading and bounded server registries.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import {
  buildStagedGisBlobPath,
  buildTileSnapshotBlobPath,
  createAzureStagedGisUploadStore,
  createAzureTileSnapshotBlobStore,
  createBoundedMemoryStagedGisUploadStore,
  type AzureBlobStorageSdkLike,
  type StagedGisUploadRecord,
} from './ephemeralBlobStore.ts';
import { createImportRouter } from '../routes/importRoutes.ts';
import {
  PLANNING_COMMUNITY_RATE_LIMIT_COLLECTION,
  checkMemoryFallbackCommunityRateLimit,
  createPlanningCommunityPostHandler,
  getCommunityRateFallbackSizeForTest,
  resetCommunityRateBucketsForTest,
} from '../routes/planningWorkspaceRoutes.ts';
import {
  enforceMcpSessionBounds,
  startMcpSessionSweepTimer,
  type McpSseSessionRecord,
} from '../mcpSessionOwnership.ts';
import { createAgentStreamHandlers } from '../routes/agentStreamRoutes.ts';
import { createPropertiesTileFallbackHandler } from '../routes/propertiesTileFallbackRoute.ts';
import { buildPropertiesTileCacheKey } from '../http/tileCache.ts';
import type { FirestoreDbLike, FirestoreQueryLike } from '../../backend/tenantOverlayWorker.ts';
import type { AuthedRequest } from '../authGuard.ts';

function createMockAzureBlobSdk() {
  const blobs = new Map<
    string,
    { data: Buffer; contentType?: string; cacheControl?: string; metadata?: Record<string, string> }
  >();
  let fromConnectionStringCalls = 0;

  const sdk: AzureBlobStorageSdkLike = {
    BlobServiceClient: {
      fromConnectionString(_connectionString: string) {
        fromConnectionStringCalls += 1;
        return {
          getContainerClient(_container: string) {
            return {
              getBlockBlobClient(blobPath: string) {
                return {
                  async uploadData(data, options) {
                    blobs.set(blobPath, {
                      data: Buffer.from(data),
                      contentType: options?.blobHTTPHeaders?.blobContentType,
                      cacheControl: options?.blobHTTPHeaders?.blobCacheControl,
                      metadata: options?.metadata ? { ...options.metadata } : undefined,
                    });
                  },
                  async exists() {
                    return blobs.has(blobPath);
                  },
                  async downloadToBuffer() {
                    const entry = blobs.get(blobPath);
                    if (!entry) throw new Error(`Blob not found: ${blobPath}`);
                    return Buffer.from(entry.data);
                  },
                  async deleteIfExists() {
                    return { succeeded: blobs.delete(blobPath) };
                  },
                };
              },
            };
          },
        };
      },
    },
  };

  return { sdk, blobs, getClientInitCount: () => fromConnectionStringCalls };
}

function makeSampleStagedUpload(overrides: Partial<StagedGisUploadRecord> = {}): StagedGisUploadRecord {
  return {
    uploadId: overrides.uploadId ?? 'gis-upload-1',
    ownerId: overrides.ownerId ?? 'user-1',
    tenantId: overrides.tenantId ?? 'tenant-a',
    fileName: overrides.fileName ?? 'sample.geojson',
    format: overrides.format ?? 'geojson',
    crs: overrides.crs ?? {
      name: 'WGS 84',
      epsg: 'EPSG:4326',
      reprojected: false,
      southOriented: false,
    },
    totalFeatureCount: overrides.totalFeatureCount ?? 1,
    features: overrides.features ?? [
      {
        index: 0,
        id: 'f-0',
        geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
        properties: { name: 'Site 1' },
      },
    ],
    invalidFeatures: overrides.invalidFeatures ?? [],
    createdAt: overrides.createdAt ?? 1_000_000,
    expiresAt: overrides.expiresAt,
  };
}

// ---------------------------------------------------------------------------
// 1. Staged GIS Uploads: Azure Blob Storage mode & Bounded Fallback mode
// ---------------------------------------------------------------------------

test('Azure staged GIS upload store enforces tenant-scoped paths, ownership, TTL expiry, and delete-on-commit', async () => {
  const { sdk, blobs, getClientInitCount } = createMockAzureBlobSdk();
  let currentNow = 1_000_000;

  const store = createAzureStagedGisUploadStore({
    connectionString: 'mock-azure-blob-connection',
    container: 'app-uploads',
    ttlMs: 15 * 60 * 1000,
    now: () => currentNow,
    loadSdk: async () => sdk,
  });

  assert.equal(store.mode, 'azure-blob');
  assert.throws(() => buildStagedGisBlobPath('../evil', 'upload-1'));
  assert.throws(() => buildStagedGisBlobPath('tenant-a', '../upload-1'));

  const record = makeSampleStagedUpload({ uploadId: 'upload-abc', tenantId: 'tenant-a', createdAt: currentNow });
  await store.put(record);

  const expectedPath = buildStagedGisBlobPath('tenant-a', 'upload-abc');
  assert.equal(expectedPath, 'staged-gis-uploads/tenant-a/upload-abc.json');
  assert.equal(blobs.has(expectedPath), true, 'blob must be written under tenant-scoped prefix');
  assert.equal(blobs.get(expectedPath)?.cacheControl, 'private, no-store');

  // Cross-tenant read must return null and leave owner's blob untouched
  const crossTenant = await store.take('tenant-b', 'upload-abc');
  assert.equal(crossTenant, null);
  assert.equal(blobs.has(expectedPath), true, 'cross-tenant attempt must not delete owner blob');

  // Same-tenant commit consumes and deletes the blob
  const taken = await store.take('tenant-a', 'upload-abc');
  assert.ok(taken);
  assert.equal(taken.uploadId, 'upload-abc');
  assert.equal(blobs.has(expectedPath), false, 'blob must be deleted on commit');

  // Second commit returns null
  assert.equal(await store.take('tenant-a', 'upload-abc'), null);

  // Expired blob is deleted and returns null
  const expiring = makeSampleStagedUpload({ uploadId: 'upload-exp', tenantId: 'tenant-a', createdAt: currentNow });
  await store.put(expiring);
  const expPath = buildStagedGisBlobPath('tenant-a', 'upload-exp');
  assert.equal(blobs.has(expPath), true);

  currentNow += 16 * 60 * 1000;
  const expiredResult = await store.take('tenant-a', 'upload-exp');
  assert.equal(expiredResult, null);
  assert.equal(blobs.has(expPath), false, 'expired blob must be deleted on read');

  assert.equal(getClientInitCount(), 1, 'BlobServiceClient must be initialized once and cached');
});

test('Bounded memory staged GIS upload fallback enforces entry cap and periodic .unref() sweep', async () => {
  let currentNow = 2_000_000;
  const fallback = createBoundedMemoryStagedGisUploadStore({
    maxEntries: 2,
    maxTotalBytes: 1024 * 1024,
    ttlMs: 100,
    sweepIntervalMs: 20,
    now: () => currentNow,
  });

  try {
    assert.equal(fallback.mode, 'memory-fallback');

    await fallback.put(makeSampleStagedUpload({ uploadId: 'u1', tenantId: 'tenant-a', createdAt: currentNow }));
    await fallback.put(makeSampleStagedUpload({ uploadId: 'u2', tenantId: 'tenant-a', createdAt: currentNow }));
    await fallback.put(makeSampleStagedUpload({ uploadId: 'u3', tenantId: 'tenant-a', createdAt: currentNow }));

    assert.equal(fallback.size(), 2, 'entry cap must evict oldest staged upload');
    assert.equal(await fallback.take('tenant-a', 'u1'), null, 'oldest upload u1 should be evicted');
    assert.ok(await fallback.take('tenant-a', 'u2'), 'u2 should remain available');

    // Advance clock past TTL and verify periodic sweep reclaims u3
    currentNow += 500;
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(fallback.size(), 0, 'periodic sweep must reclaim expired fallback uploads');
  } finally {
    fallback.stop?.();
  }
});

test('importRoutes writes staged GIS uploads to external Blob store, deletes on commit, and evicts persisted importJobs from RAM', async () => {
  const { sdk, blobs } = createMockAzureBlobSdk();
  const stagedStore = createAzureStagedGisUploadStore({
    connectionString: 'mock-azure-blob-connection',
    container: 'app-uploads',
    loadSdk: async () => sdk,
  });

  // Readable in-memory Firestore mock tracking get() calls on import_jobs
  const importJobDocs = new Map<string, Record<string, unknown>>();
  const importJobChunks = new Map<string, Map<string, Record<string, unknown>>>();
  let firestoreJobGetCount = 0;

  const mockDb = {
    collection: (name: string) => ({
      doc: (docId: string) => ({
        set: async (data: Record<string, unknown>) => {
          if (name === 'import_jobs') importJobDocs.set(docId, { ...data });
        },
        get: async () => {
          if (name === 'import_jobs') {
            firestoreJobGetCount += 1;
            const found = importJobDocs.get(docId);
            return found
              ? { exists: true, id: docId, data: () => ({ ...found }) }
              : { exists: false, id: docId, data: () => undefined };
          }
          return { exists: false, id: docId, data: () => undefined };
        },
        collection: (subName: string) => ({
          doc: (subId: string) => ({ __col: name, __doc: docId, __sub: subName, __subId: subId }),
          get: async () => {
            const subMap = importJobChunks.get(docId) ?? new Map();
            return {
              docs: Array.from(subMap.entries()).map(([id, data]) => ({ id, data: () => ({ ...data }) })),
            };
          },
        }),
      }),
    }),
    batch: () => {
      const ops: Array<{ ref: { __col: string; __doc: string; __sub: string; __subId: string }; data: Record<string, unknown> }> = [];
      return {
        set: (ref: { __col: string; __doc: string; __sub: string; __subId: string }, data: Record<string, unknown>) => {
          ops.push({ ref, data });
        },
        commit: async () => {
          for (const op of ops) {
            if (op.ref.__col === 'import_jobs' && op.ref.__sub === 'rows') {
              let sub = importJobChunks.get(op.ref.__doc);
              if (!sub) {
                sub = new Map();
                importJobChunks.set(op.ref.__doc, sub);
              }
              sub.set(op.ref.__subId, { ...op.data });
            }
          }
        },
      };
    },
  };

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as AuthedRequest).auth = {
      identity: { uid: 'u-1', tenantId: 'tenant-blob' },
    } as AuthedRequest['auth'];
    next();
  });
  app.use(
    createImportRouter({
      getDb: () => mockDb as unknown as Firestore,
      getAdminApp: () => ({ name: 'test', options: {} } as never),
      stagedGisUploadStore: stagedStore,
      enrichmentDeps: {
        queryParcelsByPoint: async () => [],
        queryZoningByPoint: async () => null,
      },
    }),
  );

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const { port } = srv.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const fc = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { label: 'Parcel A' },
          geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
        },
      ],
    };
    const form = new FormData();
    form.append('file', new Blob([JSON.stringify(fc)], { type: 'application/geo+json' }), 'parcel.geojson');

    const previewRes = await fetch(`${baseUrl}/api/import/gis/preview`, { method: 'POST', body: form });
    assert.equal(previewRes.status, 200);
    const preview = (await previewRes.json()) as { uploadId: string };
    const blobPath = buildStagedGisBlobPath('tenant-blob', preview.uploadId);
    assert.equal(blobs.has(blobPath), true, 'preview must stage payload in Azure Blob Storage');

    const enrichRes = await fetch(`${baseUrl}/api/import/gis/enrich`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploadId: preview.uploadId, async: false }),
    });
    assert.equal(enrichRes.status, 200);
    const job = (await enrichRes.json()) as { jobId: string; status: string };
    assert.equal(job.status, 'completed');
    assert.equal(blobs.has(blobPath), false, 'commit must delete staged blob');

    // Completed job must have been evicted from RAM so status read hydrates from Firestore
    const statusRes = await fetch(`${baseUrl}/api/import/${job.jobId}/status`);
    assert.equal(statusRes.status, 200);
    assert.equal(firestoreJobGetCount, 1, 'status read for completed job must hydrate from Firestore');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

// ---------------------------------------------------------------------------
// 2. Community Submission Rate Limiting: Shared Firestore & Bounded Fallback
// ---------------------------------------------------------------------------

test('planningWorkspaceRoutes enforces shared Firestore sliding-window rate limit with expiresAt and zero RAM fallback keys', async () => {
  resetCommunityRateBucketsForTest();
  const collections = new Map<string, Map<string, Record<string, unknown>>>();

  const sharedDb = {
    collection(name: string) {
      let col = collections.get(name);
      if (!col) {
        col = new Map();
        collections.set(name, col);
      }
      return {
        doc(docId: string) {
          return {
            async get() {
              const found = col!.get(docId);
              return found
                ? { exists: true, data: () => ({ ...found }) }
                : { exists: false, data: () => undefined };
            },
            async set(payload: Record<string, unknown>) {
              col!.set(docId, { ...payload });
            },
          };
        },
      };
    },
  } as unknown as Firestore;

  const fixedNow = () => new Date('2026-12-28T10:00:00.000Z');

  // Two distinct handler instances simulate two Azure App Service replicas sharing Firestore
  const replicaA = createPlanningCommunityPostHandler({ getDb: () => sharedDb, now: fixedNow });
  const replicaB = createPlanningCommunityPostHandler({ getDb: () => sharedDb, now: fixedNow });

  const invokeSubmit = async (handler: ReturnType<typeof createPlanningCommunityPostHandler>) => {
    let statusCode = 200;
    let body: unknown = null;
    const req = {
      auth: {
        decodedToken: { uid: 'uid-shared', tenantId: 'tenant-shared' },
        identity: { uid: 'uid-shared', tenantId: 'tenant-shared', isSuperAdmin: false },
      },
      body: {
        category: 'public_lighting_concern',
        title: 'Broken street lamp on Main Rd',
        description: 'Needs repair near the crossing.',
        geometryType: 'Point',
        coordinates: [18.4241, -33.9249],
      },
    } as unknown as Request;
    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: unknown) {
        body = payload;
        return this;
      },
    } as unknown as Response;

    await handler(req, res, () => undefined);
    return { statusCode, body };
  };

  for (let i = 0; i < 10; i += 1) {
    const result = await invokeSubmit(i % 2 === 0 ? replicaA : replicaB);
    assert.equal(result.statusCode, 201, `submission ${i + 1} across replicas should succeed`);
  }

  const eleventh = await invokeSubmit(replicaB);
  assert.equal(eleventh.statusCode, 429, '11th submission across replicas must be rate-limited');
  assert.equal(getCommunityRateFallbackSizeForTest(), 0, 'Firestore mode must not leak keys into RAM fallback');

  const rateDocs = collections.get(PLANNING_COMMUNITY_RATE_LIMIT_COLLECTION);
  assert.ok(rateDocs && rateDocs.size === 1, 'rate-limit document must be persisted in Firestore');
  const storedDoc = Array.from(rateDocs.values())[0];
  assert.ok(storedDoc.expiresAt instanceof Date, 'Firestore rate-limit doc must include expiresAt Date for TTL');
});

test('checkMemoryFallbackCommunityRateLimit enforces bounded maxKeys LRU cap', () => {
  resetCommunityRateBucketsForTest();
  const baseNow = 5_000_000;

  for (let i = 0; i < 20; i += 1) {
    assert.equal(checkMemoryFallbackCommunityRateLimit(`tenant-${i}`, `uid-${i}`, baseNow + i, 5), true);
  }

  assert.equal(getCommunityRateFallbackSizeForTest(), 5, 'fallback rate store must never exceed maxKeys cap');
  resetCommunityRateBucketsForTest();
});

// ---------------------------------------------------------------------------
// 3. MCP Session Bounds & Periodic .unref() Sweep
// ---------------------------------------------------------------------------

test('MCP session bounds evict oldest sessions, close transports, and periodic .unref() sweep reclaims expired sessions', async () => {
  const closedIds: string[] = [];
  const makeRecord = (id: string, createdAt: number, expiresAt: number): McpSseSessionRecord<{ close: () => Promise<void> }> => ({
    transport: {
      close: async () => {
        closedIds.push(id);
      },
    },
    authMode: 'bearer',
    ownerUid: `user-${id}`,
    tenantId: 'tenant-1',
    createdAt,
    expiresAt,
  });

  const transports = new Map<string, McpSseSessionRecord<{ close: () => Promise<void> }>>();
  const now = 10_000;
  transports.set('s1', makeRecord('s1', now - 300, now + 60_000));
  transports.set('s2', makeRecord('s2', now - 200, now + 60_000));
  transports.set('s3', makeRecord('s3', now - 100, now + 60_000));

  // Cap of 2 before inserting s4 -> must evict s1 and s2 so size becomes 1 (< cap)
  const evicted = enforceMcpSessionBounds(transports, 2, now);
  assert.equal(evicted, 2);
  assert.equal(transports.size, 1);
  assert.equal(transports.has('s3'), true);
  assert.deepEqual(closedIds, ['s1', 's2']);

  // Verify periodic sweep timer reclaims expired sessions without new requests
  let clock = now;
  const timer = startMcpSessionSweepTimer(transports, 15, () => clock);
  try {
    clock = now + 120_000;
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(transports.size, 0, 'periodic sweep must remove expired MCP session');
    assert.deepEqual(closedIds, ['s1', 's2', 's3']);
  } finally {
    clearInterval(timer);
  }

  // Verify server.ts wires startMcpSessionSweepTimer and enforceMcpSessionBounds
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.match(serverSource, /startMcpSessionSweepTimer\(mcpTransports\)/);
  assert.match(serverSource, /enforceMcpSessionBounds\(mcpTransports,\s*DEFAULT_MAX_MCP_SESSIONS/);
});

// ---------------------------------------------------------------------------
// 4. Agent SSE Session Cap, Replay Cap & Periodic .unref() Sweep
// ---------------------------------------------------------------------------

test('agentStreamRoutes enforces maxSessions cap, replay buffer cap, and periodic .unref() sweep', async () => {
  let currentNow = 20_000;
  const handlers = createAgentStreamHandlers({
    now: () => currentNow,
    ttlMs: 100,
    maxSessions: 2,
    maxReplayEvents: 3,
    sweepIntervalMs: 20,
    createEngine: (() => ({
      async run(_input: unknown, ctx: { signal?: AbortSignal }, onEvent: (e: unknown) => void) {
        for (let i = 1; i <= 6; i += 1) {
          onEvent({ type: 'step_start', stepId: `step-${i}`, label: `Step ${i}`, timestamp: new Date().toISOString() });
        }
        // Keep run open briefly until aborted or resolved
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 400);
          if (typeof t.unref === 'function') t.unref();
          ctx.signal?.addEventListener('abort', () => {
            clearTimeout(t);
            resolve();
          });
        });
        return { ok: true };
      },
    })) as never,
  });

  const makeStreamReqRes = (runId: string) => {
    const req = {
      auth: { decodedToken: { uid: 'u-1', tenantId: 't-1' }, identity: { tenantId: 't-1' } },
      headers: {},
      query: {},
      body: { mode: 'run', runId, query: `query-${runId}` },
    } as unknown as Request;
    const res = {
      writeHead: () => {},
      write: () => true,
      end: () => {},
      on: () => {},
    } as unknown as Response;
    return { req, res };
  };

  try {
    const r1 = makeStreamReqRes('run-1');
    await handlers.streamHandler(r1.req, r1.res);
    const session1 = handlers.sessions.get('run-1');
    assert.ok(session1, 'run-1 should be tracked');
    assert.equal(session1.events.length, 3, 'per-session SSE replay buffer must be capped at maxReplayEvents=3');
    assert.deepEqual(
      session1.events.map((e) => e.eventId),
      [4, 5, 6],
      'replay buffer must keep the latest monotonic eventIds',
    );

    const r2 = makeStreamReqRes('run-2');
    await handlers.streamHandler(r2.req, r2.res);
    assert.equal(handlers.sessions.size, 2);

    // Starting run-3 exceeds maxSessions=2 -> must evict run-1 and abort its AbortController
    const r3 = makeStreamReqRes('run-3');
    await handlers.streamHandler(r3.req, r3.res);
    assert.equal(handlers.sessions.size, 2, 'active sessions map must stay bounded at maxSessions');
    assert.equal(handlers.sessions.has('run-1'), false, 'oldest session run-1 must be evicted');
    assert.equal(session1.abortController.signal.aborted, true, 'evicted session AbortController must be aborted');

    // Advance clock past TTL and verify periodic sweep reclaims remaining sessions and aborts them
    const session2 = handlers.sessions.get('run-2')!;
    currentNow += 500;
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(handlers.sessions.size, 0, 'periodic sweep must reclaim expired agent sessions');
    assert.equal(session2.abortController.signal.aborted, true, 'swept active session must be aborted');
  } finally {
    handlers.stopSweep();
  }
});

// ---------------------------------------------------------------------------
// 5. Properties Tile Fallback: Hard Super-Admin Limit, LRU tileCache & Blob Snapshots
// ---------------------------------------------------------------------------

test('propertiesTileFallbackRoute caps super-admin property_data query, bounds tileCache LRU, and caches GeoJSON snapshots in Blob Storage', async () => {
  const { sdk, blobs } = createMockAzureBlobSdk();
  let currentNow = 30_000;
  const recordedLimits: Array<{ collection: string; limit: number | null }> = [];
  let propertyQueryCount = 0;

  const samplePolygon = [
    [
      [18.42, -33.92],
      [18.43, -33.92],
      [18.43, -33.93],
      [18.42, -33.93],
      [18.42, -33.92],
    ],
  ];

  const mockDb: FirestoreDbLike = {
    collection(name: string) {
      let currentLimit: number | null = null;
      const makeQuery = (): FirestoreQueryLike => ({
        where() {
          return makeQuery();
        },
        limit(n: number) {
          currentLimit = n;
          return makeQuery();
        },
        async get() {
          recordedLimits.push({ collection: name, limit: currentLimit });
          if (name === 'property_data') {
            propertyQueryCount += 1;
            return {
              docs: [
                {
                  id: 'p-1',
                  data: () => ({
                    tenantId: 'tenant-1',
                    erfNumber: 'ERF-101',
                    coordinates: samplePolygon,
                  }),
                },
              ],
            };
          }
          return { docs: [] };
        },
      });
      return {
        ...makeQuery(),
        doc() {
          throw new Error('not used');
        },
        async add() {
          throw new Error('not used');
        },
      };
    },
  };

  const snapshotStore = createAzureTileSnapshotBlobStore({
    connectionString: 'mock-azure-blob-connection',
    container: 'app-uploads',
    ttlMs: 15 * 60 * 1000,
    now: () => currentNow,
    loadSdk: async () => sdk,
  });

  const makeMockRes = () => {
    let statusCode = 200;
    const res = {
      setHeader: () => {},
      status(code: number) {
        statusCode = code;
        return this;
      },
      json: () => res,
      send: () => res,
      end: () => res,
    } as unknown as Response;
    return { res, getStatus: () => statusCode };
  };

  const invokeTile = async (
    handler: ReturnType<typeof createPropertiesTileFallbackHandler>,
    tenantId: string | null,
    isSuperAdmin: boolean,
  ) => {
    const { res, getStatus } = makeMockRes();
    await handler(
      {
        params: { z: '12', x: '2257', y: '2459' },
        auth: {
          decodedToken: { uid: 'u-tile' },
          identity: { role: isSuperAdmin ? 'super_admin' : 'standard_user', uid: 'u-tile', email: null, isSuperAdmin, tenantId },
        },
      } as unknown as Request,
      res,
      () => undefined,
    );
    return getStatus();
  };

  // 5a. Super-admin query must pass hard .limit(250) and write GeoJSON snapshot to Blob Storage
  const handlerA = createPropertiesTileFallbackHandler({
    getDb: () => mockDb,
    env: { PMTILES_CADASTRE_ENABLED: 'false' },
    maxCacheEntries: 2,
    propertyDataQueryLimit: 250,
    snapshotBlobStore: snapshotStore,
    now: () => currentNow,
  });

  const superStatus = await invokeTile(handlerA, null, true);
  assert.ok(superStatus === 200 || superStatus === 204);
  const superPropertyQuery = recordedLimits.find((q) => q.collection === 'property_data');
  assert.equal(superPropertyQuery?.limit, 250, 'super-admin property_data query must enforce hard .limit()');
  assert.equal(
    blobs.has(buildTileSnapshotBlobPath(buildPropertiesTileCacheKey(true, null))),
    true,
    'GeoJSON snapshot must be cached in Azure Blob Storage',
  );

  // 5b. A second cold handler instance (simulating another replica) hits Blob snapshot with ZERO Firestore reads
  const queriesBeforeReplicaB = propertyQueryCount;
  const handlerB = createPropertiesTileFallbackHandler({
    getDb: () => mockDb,
    env: { PMTILES_CADASTRE_ENABLED: 'false' },
    maxCacheEntries: 2,
    propertyDataQueryLimit: 250,
    snapshotBlobStore: snapshotStore,
    now: () => currentNow,
  });
  await invokeTile(handlerB, null, true);
  assert.equal(
    propertyQueryCount,
    queriesBeforeReplicaB,
    'second replica must hydrate from Blob Storage snapshot without querying Firestore',
  );

  // 5b-ii. Advancing past TTL causes a cold replica to discard the expired Blob snapshot and rebuild from Firestore
  currentNow += 20 * 60 * 1000;
  const handlerC = createPropertiesTileFallbackHandler({
    getDb: () => mockDb,
    env: { PMTILES_CADASTRE_ENABLED: 'false' },
    maxCacheEntries: 2,
    propertyDataQueryLimit: 250,
    snapshotBlobStore: snapshotStore,
    now: () => currentNow,
  });
  await invokeTile(handlerC, null, true);
  assert.equal(
    propertyQueryCount,
    queriesBeforeReplicaB + 1,
    'expired Blob snapshot must trigger a fresh Firestore rebuild',
  );

  // 5c. Bounded local fallback mode (no Blob Storage) enforces maxCacheEntries=2 LRU eviction
  const localHandler = createPropertiesTileFallbackHandler({
    getDb: () => mockDb,
    env: { PMTILES_CADASTRE_ENABLED: 'false' },
    maxCacheEntries: 2,
    propertyDataQueryLimit: 250,
    snapshotBlobStore: null,
  });

  const beforeLocal = propertyQueryCount;
  await invokeTile(localHandler, 'tenant-1', false); // miss (+1) -> cache: [t1]
  await invokeTile(localHandler, 'tenant-2', false); // miss (+1) -> cache: [t1, t2]
  await invokeTile(localHandler, 'tenant-1', false); // hit (+0)  -> cache: [t2, t1]
  await invokeTile(localHandler, 'tenant-3', false); // miss (+1) -> evicts t2, cache: [t1, t3]
  await invokeTile(localHandler, 'tenant-1', false); // hit (+0)  -> t1 still cached
  await invokeTile(localHandler, 'tenant-2', false); // miss (+1) -> t2 was evicted by LRU cap

  assert.equal(
    propertyQueryCount - beforeLocal,
    4,
    'LRU tileCache with maxCacheEntries=2 must evict least-recently-used tenant and retain hot tenant',
  );
});
