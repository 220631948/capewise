/**
 * ============================================================
 * FILE: src/server/routes/quotaUsageRoutes.test.ts
 * PURPOSE:
 *   Unit and security tests for POST /api/quota/maps/increment
 *   (src/server/routes/quotaUsageRoutes.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify atomic FieldValue.increment writes to tenants/{tenantId}/system_internal/quotaUsage
 *   - Verify non-super-admin callers are pinned to verified identity.tenantId
 *   - Verify cross-tenant spoofing, negative amounts, and limit injection are rejected/ignored
 *   - Verify fail-closed 500 when Firebase Admin/Firestore is unavailable
 *
 * ARCHITECTURE ROLE:
 *   HTTP-level test for quotaUsageRoutes.ts using an ephemeral Express server
 *   and injected Firestore stubs.
 *
 * KEY ELEMENTS:
 *   - makeFakeDb, startServer, postIncrement
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./quotaUsageRoutes.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial security test suite for server-side quota writes.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

const realFetch = globalThis.fetch;

import {
  createIncrementMapsQuotaHandler,
  type QuotaUsageRouteDependencies,
} from './quotaUsageRoutes.ts';

interface RecordedWrite {
  path: string[];
  payload: Record<string, unknown>;
  options: Record<string, unknown>;
}

function makeDeps(opts: {
  admin?: unknown;
  db?: unknown;
  shouldThrow?: boolean;
  fixedDate?: Date;
} = {}) {
  const writes: RecordedWrite[] = [];
  const fakeDb = opts.db !== undefined ? opts.db : {
    collection(col1: string) {
      return {
        doc(doc1: string) {
          return {
            collection(col2: string) {
              return {
                doc(doc2: string) {
                  return {
                    async set(payload: Record<string, unknown>, options: Record<string, unknown>) {
                      if (opts.shouldThrow) throw new Error('firestore unavailable');
                      writes.push({ path: [col1, doc1, col2, doc2], payload, options });
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  };

  const deps: QuotaUsageRouteDependencies = {
    getDb: () => fakeDb,
    getAdminApp: () => (opts.admin === undefined ? ({ name: 'test', options: {} } as any) : (opts.admin as any)),
    increment: (n: number) => ({ __op: 'increment', amount: n }),
    now: () => opts.fixedDate ?? new Date('2026-12-21T10:00:00.000Z'),
  };

  return { deps, writes };
}

async function withServer(
  deps: QuotaUsageRouteDependencies,
  identity: { uid: string; role: string | null; isSuperAdmin: boolean; tenantId?: string | null },
  fn: (baseUrl: string) => Promise<void>,
) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.auth = {
      decodedToken: { uid: identity.uid, tenantId: identity.tenantId },
      identity: {
        uid: identity.uid,
        email: `${identity.uid}@example.test`,
        role: identity.role,
        isSuperAdmin: identity.isSuperAdmin,
        tenantId: identity.tenantId ?? null,
      },
    };
    next();
  });
  app.post('/api/quota/maps/increment', createIncrementMapsQuotaHandler(deps));

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try {
    await fn(baseUrl);
  } finally {
    srv.close();
  }
}

test('POST /api/quota/maps/increment atomically increments verified tenant quotaUsage and ignores limit', async () => {
  const { deps, writes } = makeDeps();
  await withServer(
    deps,
    { uid: 'u-su-a', role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant-A' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/quota/maps/increment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 3, limit: 9999999 }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(body, {
        success: true,
        tenantId: 'tenant-A',
        date: '2026-12-21',
        incrementedBy: 3,
      });
    },
  );

  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].path, ['tenants', 'tenant-A', 'system_internal', 'quotaUsage']);
  assert.deepEqual(writes[0].payload, {
    '2026-12-21': { __op: 'increment', amount: 3 },
    lastUpdatedAt: '2026-12-21T10:00:00.000Z',
  });
  assert.equal('limit' in writes[0].payload, false, 'client-supplied limit must never be written');
  assert.deepEqual(writes[0].options, { merge: true });
});

test('POST /api/quota/maps/increment rejects cross-tenant tenantId spoofing with 403', async () => {
  const { deps, writes } = makeDeps();
  await withServer(
    deps,
    { uid: 'u-su-a', role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant-A' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/quota/maps/increment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 1, tenantId: 'tenant-B' }),
      });
      assert.equal(res.status, 403);
    },
  );
  assert.equal(writes.length, 0);
});

test('POST /api/quota/maps/increment rejects tenant-less non-super-admin with 403', async () => {
  const { deps, writes } = makeDeps();
  await withServer(
    deps,
    { uid: 'u-solo', role: 'standard_user', isSuperAdmin: false, tenantId: null },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/quota/maps/increment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 1 }),
      });
      assert.equal(res.status, 403);
    },
  );
  assert.equal(writes.length, 0);
});

test('POST /api/quota/maps/increment rejects negative, zero, non-integer, or excessive amounts with 400', async () => {
  const { deps, writes } = makeDeps();
  await withServer(
    deps,
    { uid: 'u-su-a', role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant-A' },
    async (baseUrl) => {
      for (const badAmount of [-5, 0, 1.5, 101, '1', null]) {
        const res = await realFetch(`${baseUrl}/api/quota/maps/increment`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ amount: badAmount }),
        });
        assert.equal(res.status, 400, `Expected 400 for amount=${JSON.stringify(badAmount)}`);
      }
    },
  );
  assert.equal(writes.length, 0);
});

test('POST /api/quota/maps/increment fails closed with 500 when Firestore Admin is unavailable', async () => {
  const { deps, writes } = makeDeps({ db: null });
  await withServer(
    deps,
    { uid: 'u-su-a', role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant-A' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/quota/maps/increment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 1 }),
      });
      assert.equal(res.status, 500);
    },
  );
  assert.equal(writes.length, 0);
});

test('POST /api/quota/maps/increment rejects super_admin missing or invalid tenantId with 400 and allows override', async () => {
  const { deps, writes } = makeDeps();
  await withServer(
    deps,
    { uid: 'u-super', role: 'super_admin', isSuperAdmin: true, tenantId: null },
    async (baseUrl) => {
      const missingRes = await realFetch(`${baseUrl}/api/quota/maps/increment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 1 }),
      });
      assert.equal(missingRes.status, 400);
      assert.deepEqual(await missingRes.json(), {
        error: 'A valid tenantId is required to record quota usage.',
      });

      const invalidRes = await realFetch(`${baseUrl}/api/quota/maps/increment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 1, tenantId: 'bad/tenant' }),
      });
      assert.equal(invalidRes.status, 400);
      assert.deepEqual(await invalidRes.json(), {
        error: 'A valid tenantId is required to record quota usage.',
      });

      const okRes = await realFetch(`${baseUrl}/api/quota/maps/increment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 2, tenantId: 'tenant-override' }),
      });
      assert.equal(okRes.status, 200);
      const okBody = await okRes.json();
      assert.equal(okBody.tenantId, 'tenant-override');
    },
  );
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].path, ['tenants', 'tenant-override', 'system_internal', 'quotaUsage']);
});
