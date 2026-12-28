/**
 * ============================================================
 * FILE: src/server/routes/erfsRoutes.test.ts
 * PURPOSE:
 *   Unit tests for `POST /api/erfs` and `PATCH /api/erfs/:erfId` handlers
 *   in `src/server/routes/erfsRoutes.ts`.
 *
 * RESPONSIBILITIES:
 *   - Verify synchronous `spatialBuckets` population on ERF create and update
 *   - Verify caller-supplied `spatialBuckets` are ignored in favor of server math
 *   - Verify tenant isolation, cross-tenant denial, re-parenting denial, and
 *     legacy global document protection
 *   - Verify 400 rejection on missing/Null-Island geometry and 404 on missing doc
 *   - Verify `onMutated` cache invalidation hook fires on successful writes
 *
 * ARCHITECTURE ROLE:
 *   Verification suite for authenticated server-side ERF write routes.
 *
 * KEY ELEMENTS:
 *   - createCreateErfHandler
 *   - createUpdateErfHandler
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./erfsRoutes.ts
 *   - ../tiles/spatialBuckets.ts
 *
 * DATA FLOW:
 *   Input: Mock Express req/res + in-memory Firestore store
 *   Output: Verified HTTP status codes, JSON payloads, and stored documents
 *
 * CHANGE NOTES:
 *   - Pure unit tests; no network or live Firebase dependencies.
 *
 * AI AGENT NOTES:
 *   - Keep coordinates in EPSG:4326 [lng, lat] order.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { App } from 'firebase-admin/app';
import type { Request, Response } from 'express';
import { computeDocumentSpatialBuckets } from '../tiles/spatialBuckets.ts';
import type { SpatialWriteFirestoreLike } from '../tiles/spatialBucketWriter.ts';
import { createCreateErfHandler, createUpdateErfHandler } from './erfsRoutes.ts';

function createMockDb(initialErfs: Record<string, Record<string, unknown>> = {}) {
  const erfs = new Map<string, Record<string, unknown>>(Object.entries(initialErfs));
  let seq = 0;

  const db: SpatialWriteFirestoreLike = {
    collection(name: string) {
      assert.equal(name, 'erfs');
      return {
        doc(id?: string) {
          const docId = id ?? `erf-auto-${++seq}`;
          return {
            id: docId,
            async get() {
              const found = erfs.get(docId);
              return {
                exists: found !== undefined,
                id: docId,
                data: () => (found ? { ...found } : undefined),
              };
            },
            async set(data: Record<string, unknown>, options?: { merge?: boolean }) {
              if (options?.merge) {
                const existing = erfs.get(docId) ?? {};
                erfs.set(docId, { ...existing, ...data });
              } else {
                erfs.set(docId, { ...data });
              }
            },
          };
        },
      };
    },
  };

  return { db, erfs };
}

function createMockReqRes(options: {
  body?: unknown;
  params?: Record<string, string>;
  uid?: string;
  tenantId?: string | null;
  isSuperAdmin?: boolean;
}) {
  const req = {
    body: options.body,
    params: options.params ?? {},
    auth: {
      decodedToken: { uid: options.uid ?? 'user-1' },
      identity: {
        tenantId: options.tenantId === undefined ? 'tenant-a' : options.tenantId,
        isSuperAdmin: options.isSuperAdmin ?? false,
      },
    },
  } as unknown as Request;

  let statusCode = 200;
  let jsonBody: unknown = undefined;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      jsonBody = payload;
      return this;
    },
  } as unknown as Response;

  return {
    req,
    res,
    getStatus: () => statusCode,
    getBody: () => jsonBody as Record<string, unknown>,
  };
}

const FAKE_ADMIN_APP = {} as App;

test('POST /api/erfs computes deterministic spatialBuckets synchronously, ignores forged buckets, and invalidates tile cache', async () => {
  const { db, erfs } = createMockDb();
  let mutatedCount = 0;

  const handler = createCreateErfHandler({
    getDb: () => db,
    getAdminApp: () => FAKE_ADMIN_APP,
    onMutated: () => {
      mutatedCount += 1;
    },
  });

  const { req, res, getStatus, getBody } = createMockReqRes({
    body: {
      id: 'erf-cbd-1',
      erfNumber: '1234',
      center: { lat: -33.9249, lng: 18.4241 },
      spatialBuckets: ['z13/0/0'], // Forged bucket must be ignored
    },
    tenantId: 'tenant-a',
  });

  await handler(req, res, () => {});

  assert.equal(getStatus(), 201);
  const expectedBuckets = computeDocumentSpatialBuckets({
    center: { lat: -33.9249, lng: 18.4241 },
  });
  assert.deepEqual(getBody().spatialBuckets, expectedBuckets);
  assert.deepEqual(erfs.get('erf-cbd-1')?.spatialBuckets, expectedBuckets);
  assert.equal(erfs.get('erf-cbd-1')?.tenantId, 'tenant-a');
  assert.equal(mutatedCount, 1);
});

test('POST /api/erfs rejects missing/Null-Island geometry (400) and cross-tenant writes (403)', async () => {
  const { db, erfs } = createMockDb();
  const handler = createCreateErfHandler({
    getDb: () => db,
    getAdminApp: () => FAKE_ADMIN_APP,
  });

  // Null Island -> 400
  const nullIsland = createMockReqRes({
    body: { erfNumber: 'bad', location: { lat: 0, lng: 0 } },
    tenantId: 'tenant-a',
  });
  await handler(nullIsland.req, nullIsland.res, () => {});
  assert.equal(nullIsland.getStatus(), 400);
  assert.equal(erfs.size, 0);

  // Cross-tenant attempt -> 403
  const crossTenant = createMockReqRes({
    body: {
      tenantId: 'tenant-b',
      erfNumber: 'hijack',
      center: { lat: -33.9249, lng: 18.4241 },
    },
    tenantId: 'tenant-a',
  });
  await handler(crossTenant.req, crossTenant.res, () => {});
  assert.equal(crossTenant.getStatus(), 403);
  assert.equal(erfs.size, 0);
});

test('PATCH /api/erfs/:erfId preserves/recomputes spatialBuckets and enforces tenant isolation', async () => {
  const initialCenter = { lat: -33.9249, lng: 18.4241 };
  const initialBuckets = computeDocumentSpatialBuckets({ center: initialCenter });

  const { db, erfs } = createMockDb({
    'erf-1': {
      tenantId: 'tenant-a',
      erfNumber: '1001',
      valuationZar: 2_000_000,
      center: initialCenter,
      spatialBuckets: initialBuckets,
    },
    'erf-legacy': {
      tenantId: '',
      erfNumber: '9999',
      center: initialCenter,
      spatialBuckets: initialBuckets,
    },
  });

  let mutatedCount = 0;
  const handler = createUpdateErfHandler({
    getDb: () => db,
    getAdminApp: () => FAKE_ADMIN_APP,
    onMutated: () => {
      mutatedCount += 1;
    },
  });

  // Cross-tenant update denied -> 403
  const crossTenant = createMockReqRes({
    params: { erfId: 'erf-1' },
    body: { valuationZar: 9_999_999 },
    tenantId: 'tenant-b',
  });
  await handler(crossTenant.req, crossTenant.res, () => {});
  assert.equal(crossTenant.getStatus(), 403);

  // Same-tenant re-parenting denied -> 403
  const reparent = createMockReqRes({
    params: { erfId: 'erf-1' },
    body: { tenantId: 'tenant-b' },
    tenantId: 'tenant-a',
  });
  await handler(reparent.req, reparent.res, () => {});
  assert.equal(reparent.getStatus(), 403);

  // Non-super-admin update on legacy empty-tenant doc denied -> 403
  const legacyAttempt = createMockReqRes({
    params: { erfId: 'erf-legacy' },
    body: { erfNumber: 'hijack' },
    tenantId: 'tenant-a',
  });
  await handler(legacyAttempt.req, legacyAttempt.res, () => {});
  assert.equal(legacyAttempt.getStatus(), 403);

  // Valid metadata-only update preserves spatialBuckets
  const metaUpdate = createMockReqRes({
    params: { erfId: 'erf-1' },
    body: { valuationZar: 3_500_000 },
    tenantId: 'tenant-a',
  });
  await handler(metaUpdate.req, metaUpdate.res, () => {});
  assert.equal(metaUpdate.getStatus(), 200);
  assert.deepEqual(metaUpdate.getBody().spatialBuckets, initialBuckets);
  assert.equal(erfs.get('erf-1')?.valuationZar, 3_500_000);

  // Valid geometry update recomputes spatialBuckets synchronously
  const newCenter = { lat: -34.0483, lng: 18.6047 };
  const geomUpdate = createMockReqRes({
    params: { erfId: 'erf-1' },
    body: { center: newCenter },
    tenantId: 'tenant-a',
  });
  await handler(geomUpdate.req, geomUpdate.res, () => {});
  assert.equal(geomUpdate.getStatus(), 200);
  const newBuckets = computeDocumentSpatialBuckets({ center: newCenter });
  assert.deepEqual(geomUpdate.getBody().spatialBuckets, newBuckets);
  assert.deepEqual(erfs.get('erf-1')?.spatialBuckets, newBuckets);
  assert.equal(mutatedCount, 2);

  // Missing doc -> 404
  const missing = createMockReqRes({
    params: { erfId: 'does-not-exist' },
    body: { valuationZar: 1 },
    tenantId: 'tenant-a',
  });
  await handler(missing.req, missing.res, () => {});
  assert.equal(missing.getStatus(), 404);
});
