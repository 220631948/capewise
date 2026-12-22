/**
 * ============================================================
 * FILE: src/server/routes/propertyEnrichmentRoutes.test.ts
 * PURPOSE:
 *   Behavioral security regression tests for `POST /api/property/context/enrich`
 *   and shared enrichment tenant-access/validation helpers.
 *
 * RESPONSIBILITIES:
 *   - Verify cross-tenant reads of fresh documents return HTTP 403 and leave
 *     Firestore untouched.
 *   - Verify cross-tenant requests targeting expired documents return HTTP 403
 *     and do NOT overwrite Firestore.
 *   - Verify legacy untagged documents (missing `tenantId`) fail closed with
 *     HTTP 403 for non-super-admin callers.
 *   - Verify callers missing `tenantId` receive HTTP 403 `NO_TENANT_CONTEXT`
 *     unless `isSuperAdmin` is true.
 *   - Verify invalid `propertyId` values (empty, `/`, `\`, `..`, non-string)
 *     return HTTP 400.
 *   - Verify authorized writes stamp/preserve `tenantId` and omitted
 *     `propertyId` coordinate caches are isolated per tenant.
 *   - Verify `super_admin` access preserves the existing document's `tenantId`.
 *
 * ARCHITECTURE ROLE:
 *   Behavioral test suite complementing static contract assertions in
 *   `scripts/test-p0-security-fixes.ts` and `scripts/route-auth-parity.test.ts`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express, node:http
 *   - ./propertyEnrichmentRoutes.ts
 *
 * DATA FLOW:
 *   Input: HTTP requests with injected `req.auth` identity against an in-memory
 *   fake Firestore `propertyEnrichment` collection.
 *   Output: Assertions on HTTP status codes, JSON payloads, and Firestore state.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created for tenant isolation fix on property enrichment.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  createEnrichPropertyContextHandler,
  evaluateEnrichmentTenantAccess,
  validatePropertyEnrichmentId,
} from './propertyEnrichmentRoutes.ts';

interface FakeIdentity {
  uid?: string | null;
  role?: string | null;
  email?: string | null;
  tenantId?: string | null;
  isSuperAdmin?: boolean;
}

function createFakeFirestore(initialDocs: Record<string, Record<string, unknown>> = {}) {
  const store = new Map<string, Record<string, unknown>>();
  for (const [id, doc] of Object.entries(initialDocs)) {
    store.set(id, { ...doc });
  }
  const setCalls: Array<{ id: string; data: Record<string, unknown> }> = [];

  const db = {
    collection(name: string) {
      assert.equal(name, 'propertyEnrichment', 'unexpected Firestore collection');
      return {
        doc(id: string) {
          return {
            async get() {
              const found = store.get(id);
              return {
                exists: found !== undefined,
                data: () => (found ? { ...found } : undefined),
              };
            },
            async set(data: Record<string, unknown>) {
              setCalls.push({ id, data: { ...data } });
              store.set(id, { ...data });
            },
          };
        },
      };
    },
  };

  return { db, store, setCalls };
}

async function withServer(db: any, identity: FakeIdentity, fn: (baseUrl: string) => Promise<void>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).auth = {
      decodedToken: { uid: identity.uid ?? 'user-1' },
      identity: {
        uid: identity.uid ?? 'user-1',
        role: identity.role ?? 'standard_user',
        email: identity.email ?? 'user@example.com',
        tenantId: identity.tenantId ?? null,
        isSuperAdmin: Boolean(identity.isSuperAdmin),
      },
    };
    next();
  });
  app.post('/api/property/context/enrich', createEnrichPropertyContextHandler({ getDb: () => db }));

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as { port: number }).port;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

test('POST /api/property/context/enrich: tenant-a receives 403 on fresh tenant-b doc and Firestore is unchanged', async () => {
  const originalDoc = {
    propertyId: 'verify-prop-1',
    tenantId: 'tenant-b',
    timestamp: Date.now(),
    nearbyPoiCount: 4,
    accessibilityScore: 92,
  };
  const { db, store, setCalls } = createFakeFirestore({ 'verify-prop-1': originalDoc });

  await withServer(db, { uid: 'user-a', tenantId: 'tenant-a' }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyId: 'verify-prop-1' }),
    });
    assert.equal(res.status, 403);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.code, 'TENANT_MISMATCH');
  });

  assert.equal(setCalls.length, 0, 'must not write to Firestore on cross-tenant read');
  assert.deepEqual(store.get('verify-prop-1'), originalDoc);
});

test('POST /api/property/context/enrich: tenant-a receives 403 on expired tenant-b doc and does not overwrite it', async () => {
  const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
  const expiredDoc = {
    propertyId: 'verify-prop-expired',
    tenantId: 'tenant-b',
    timestamp: eightDaysAgo,
    nearbyPoiCount: 2,
    accessibilityScore: 70,
  };
  const { db, store, setCalls } = createFakeFirestore({ 'verify-prop-expired': expiredDoc });

  await withServer(db, { uid: 'user-a', tenantId: 'tenant-a' }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyId: 'verify-prop-expired', lat: -33.92, lng: 18.42 }),
    });
    assert.equal(res.status, 403);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.code, 'TENANT_MISMATCH');
  });

  assert.equal(setCalls.length, 0, 'must not overwrite expired cross-tenant doc');
  assert.deepEqual(store.get('verify-prop-expired'), expiredDoc);
});

test('POST /api/property/context/enrich: fails closed (403) on legacy untagged doc for non-super-admin', async () => {
  const untaggedDoc = {
    propertyId: 'legacy-prop-1',
    timestamp: Date.now(),
    nearbyPoiCount: 1,
    accessibilityScore: 80,
  };
  const { db, setCalls } = createFakeFirestore({ 'legacy-prop-1': untaggedDoc });

  await withServer(db, { uid: 'user-a', tenantId: 'tenant-a' }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyId: 'legacy-prop-1' }),
    });
    assert.equal(res.status, 403);
  });

  assert.equal(setCalls.length, 0);
});

test('POST /api/property/context/enrich: rejects caller without tenantId with 403 NO_TENANT_CONTEXT', async () => {
  const { db, setCalls } = createFakeFirestore();

  await withServer(
    db,
    { uid: 'user-no-tenant', tenantId: null, isSuperAdmin: false },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ propertyId: 'prop-1', lat: -33.92, lng: 18.42 }),
      });
      assert.equal(res.status, 403);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.code, 'NO_TENANT_CONTEXT');
    }
  );

  assert.equal(setCalls.length, 0);
});

test('POST /api/property/context/enrich: returns 400 on invalid propertyId values', async () => {
  const { db, setCalls } = createFakeFirestore();
  const invalidIds: unknown[] = [
    '',
    '   ',
    'a/b',
    '../escape',
    'prop..1',
    'a\\b',
    '.',
    12345,
    { id: 'x' },
  ];

  await withServer(db, { uid: 'user-a', tenantId: 'tenant-a' }, async (baseUrl) => {
    for (const badId of invalidIds) {
      const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ propertyId: badId, lat: -33.92, lng: 18.42 }),
      });
      assert.equal(res.status, 400, `expected 400 for propertyId=${JSON.stringify(badId)}`);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.code, 'INVALID_PROPERTY_ID');
    }
  });

  assert.equal(setCalls.length, 0);
});

test('POST /api/property/context/enrich: persists tenantId on authorized writes and returns cached same-tenant doc', async () => {
  const { db, store, setCalls } = createFakeFirestore();

  await withServer(db, { uid: 'user-a', tenantId: 'tenant-a' }, async (baseUrl) => {
    const res1 = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyId: 'prop-a-1', lat: -33.92, lng: 18.42 }),
    });
    assert.equal(res1.status, 200);
    const body1 = (await res1.json()) as Record<string, unknown>;
    assert.equal(body1.tenantId, 'tenant-a');
    assert.equal(body1.propertyId, 'prop-a-1');
    assert.equal(setCalls.length, 1);
    assert.equal(store.get('prop-a-1')?.tenantId, 'tenant-a');

    // Second call hits cache without rewriting
    const res2 = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyId: 'prop-a-1', lat: -33.92, lng: 18.42 }),
    });
    assert.equal(res2.status, 200);
    const body2 = (await res2.json()) as Record<string, unknown>;
    assert.equal(body2.tenantId, 'tenant-a');
    assert.equal(setCalls.length, 1, 'fresh cache hit must not rewrite Firestore');
  });
});

test('POST /api/property/context/enrich: coordinate fallback keys are scoped per tenant', async () => {
  const { db, store } = createFakeFirestore();

  await withServer(db, { uid: 'user-a', tenantId: 'tenant-a' }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: -33.92, lng: 18.42 }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.tenantId, 'tenant-a');
  });

  await withServer(db, { uid: 'user-b', tenantId: 'tenant-b' }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: -33.92, lng: 18.42 }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.tenantId, 'tenant-b');
  });

  assert.equal(store.get('tenant-a_-33.92_18.42')?.tenantId, 'tenant-a');
  assert.equal(store.get('tenant-b_-33.92_18.42')?.tenantId, 'tenant-b');
  assert.equal(store.has('-33.92_18.42'), false, 'unscoped coordinate key must not be written');
});

test('POST /api/property/context/enrich: super_admin without tenantId can refresh tenant-b doc and preserves tenantId', async () => {
  const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
  const { db, store } = createFakeFirestore({
    'prop-b-expired': {
      propertyId: 'prop-b-expired',
      tenantId: 'tenant-b',
      timestamp: eightDaysAgo,
    },
  });

  await withServer(
    db,
    { uid: 'super-1', tenantId: null, isSuperAdmin: true, role: 'super_admin' },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ propertyId: 'prop-b-expired', lat: -33.92, lng: 18.42 }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(
        body.tenantId,
        'tenant-b',
        'super_admin refresh must preserve existing tenantId'
      );
    }
  );

  assert.equal(store.get('prop-b-expired')?.tenantId, 'tenant-b');
});

test('evaluateEnrichmentTenantAccess: enforces fail-closed tenant isolation for GET and POST', () => {
  assert.equal(
    evaluateEnrichmentTenantAccess(
      { tenantId: 'tenant-a' },
      { tenantId: 'tenant-a', isSuperAdmin: false }
    ).allowed,
    true
  );
  assert.equal(
    evaluateEnrichmentTenantAccess(
      { tenantId: 'tenant-b' },
      { tenantId: 'tenant-a', isSuperAdmin: false }
    ).allowed,
    false
  );
  assert.equal(
    evaluateEnrichmentTenantAccess({}, { tenantId: 'tenant-a', isSuperAdmin: false }).allowed,
    false,
    'missing tenantId must be denied for non-super-admin'
  );
  assert.equal(
    evaluateEnrichmentTenantAccess({ tenantId: '' }, { tenantId: 'tenant-a', isSuperAdmin: false })
      .allowed,
    false,
    'empty tenantId must be denied for non-super-admin'
  );
  assert.equal(
    evaluateEnrichmentTenantAccess({}, { tenantId: null, isSuperAdmin: true }).allowed,
    true,
    'super_admin may access untagged legacy doc'
  );
  assert.equal(
    evaluateEnrichmentTenantAccess({ tenantId: 'tenant-b' }, { tenantId: null, isSuperAdmin: true })
      .allowed,
    true,
    'super_admin may access any tenant doc'
  );
});

test('validatePropertyEnrichmentId: accepts valid IDs and rejects traversal or empty inputs', () => {
  assert.deepEqual(validatePropertyEnrichmentId('erf-12345'), { ok: true, value: 'erf-12345' });
  assert.deepEqual(validatePropertyEnrichmentId('  prop_1  '), { ok: true, value: 'prop_1' });
  assert.equal(validatePropertyEnrichmentId('').ok, false);
  assert.equal(validatePropertyEnrichmentId('a/b').ok, false);
  assert.equal(validatePropertyEnrichmentId('..').ok, false);
  assert.equal(validatePropertyEnrichmentId('a..b').ok, false);
  assert.equal(validatePropertyEnrichmentId(null).ok, false);
});
