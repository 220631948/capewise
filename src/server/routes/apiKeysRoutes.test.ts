/**
 * ============================================================
 * FILE: src/server/routes/apiKeysRoutes.test.ts
 * PURPOSE:
 *   Unit and security tests for tenant developer API key lifecycle routes
 *   (GET/POST/DELETE /api/keys) and the tenant API key verification helper
 *   (src/server/apiKeyAuth.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify cw_live_ key generation, SHA-256 hash storage, one-time plaintext
 *     response, and immutable tenant audit log writes
 *   - Verify GET /api/keys returns masked prefixes only and excludes revoked keys
 *   - Verify cross-tenant rejection (403) and fail-closed 500 when DB/Admin unavailable
 *   - Verify DELETE /api/keys/:keyId revokes both tenant doc and hash lookup doc
 *   - Verify createRequireAuthOrApiKey authenticates active keys, binds
 *     req.auth.identity.tenantId, updates lastUsedAt, and rejects revoked/invalid keys with 401
 *
 * ARCHITECTURE ROLE:
 *   HTTP-level test suite using an ephemeral Express server and in-memory
 *   Firestore stub (zero live Firebase credentials required).
 *
 * KEY ELEMENTS:
 *   - InMemoryFirestore, withApiKeysServer, createRequireAuthOrApiKey tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./apiKeysRoutes.ts, ../apiKeyAuth.ts, ../authGuard.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial test suite for API key CRUD and verification helper.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';

const realFetch = globalThis.fetch;

import {
  createListApiKeysHandler,
  createCreateApiKeyHandler,
  createRevokeApiKeyHandler,
  type ApiKeysRouteDependencies,
} from './apiKeysRoutes.ts';
import {
  API_KEY_PREFIX,
  hashApiKey,
  createRequireAuthOrApiKey,
} from '../apiKeyAuth.ts';
import type { AuthedRequest } from '../authGuard.ts';

class InMemoryFirestore {
  readonly store = new Map<string, Record<string, unknown>>();

  private makeDocRef(path: string) {
    const store = this.store;
    return {
      id: path.split('/').pop()!,
      async get() {
        const data = store.get(path);
        return {
          exists: data !== undefined,
          id: path.split('/').pop()!,
          data: () => (data ? { ...data } : undefined),
        };
      },
      async set(payload: Record<string, unknown>, options?: { merge?: boolean }) {
        if (options?.merge && store.has(path)) {
          store.set(path, { ...store.get(path)!, ...payload });
        } else {
          store.set(path, { ...payload });
        }
      },
      async update(payload: Record<string, unknown>) {
        if (!store.has(path)) throw new Error(`Document not found: ${path}`);
        store.set(path, { ...store.get(path)!, ...payload });
      },
      collection: (sub: string) => this.makeCollectionRef(`${path}/${sub}`),
    };
  }

  private makeCollectionRef(prefix: string) {
    const store = this.store;
    return {
      doc: (id: string) => this.makeDocRef(`${prefix}/${id}`),
      async get() {
        const docs: Array<{ id: string; data: () => Record<string, unknown> }> = [];
        for (const [key, value] of store.entries()) {
          if (key.startsWith(`${prefix}/`)) {
            const rest = key.slice(prefix.length + 1);
            if (!rest.includes('/')) {
              docs.push({ id: rest, data: () => ({ ...value }) });
            }
          }
        }
        return { docs };
      },
    };
  }

  collection(name: string) {
    return this.makeCollectionRef(name);
  }
}

interface TestIdentity {
  uid: string;
  role: string | null;
  isSuperAdmin: boolean;
  tenantId?: string | null;
}

async function withApiKeysServer(
  deps: ApiKeysRouteDependencies,
  identity: TestIdentity,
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

  app.get('/api/keys', createListApiKeysHandler(deps));
  app.post('/api/keys', createCreateApiKeyHandler(deps));
  app.delete('/api/keys/:keyId', createRevokeApiKeyHandler(deps));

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

test('POST /api/keys creates hashed cw_live_ token, writes audit log, and never stores plaintext in Firestore', async () => {
  const db = new InMemoryFirestore();
  let idCounter = 0;
  const fixedToken = `${API_KEY_PREFIX}0123456789abcdef0123456789abcdef0123456789abcdef`;
  const expectedHash = hashApiKey(fixedToken);

  const deps: ApiKeysRouteDependencies = {
    getDb: () => db,
    getAdminApp: () => ({ auth: {} }),
    now: () => new Date('2026-12-24T08:00:00.000Z'),
    generateToken: () => fixedToken,
    generateId: () => `id-${++idCounter}`,
  };

  await withApiKeysServer(
    deps,
    { uid: 'admin-1', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'tenant-A' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/keys`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'GIS Webhook Integration' }),
      });
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.key.id, 'id-1');
      assert.equal(body.key.name, 'GIS Webhook Integration');
      assert.equal(body.key.token, fixedToken);
      assert.ok(body.key.keyPrefix.startsWith(API_KEY_PREFIX));
      assert.equal(body.key.status, 'active');

      // Verify GET /api/keys lists the key without plaintext token or keyHash
      const listRes = await realFetch(`${baseUrl}/api/keys`);
      assert.equal(listRes.status, 200);
      const listBody = await listRes.json();
      assert.equal(listBody.keys.length, 1);
      assert.equal(listBody.keys[0].id, 'id-1');
      assert.equal(listBody.keys[0].keyPrefix, body.key.keyPrefix);
      assert.equal('token' in listBody.keys[0], false);
      assert.equal('keyHash' in listBody.keys[0], false);
    },
  );

  // Check Firestore documents: no plaintext token stored anywhere
  const serializedStore = JSON.stringify(Array.from(db.store.entries()));
  assert.equal(
    serializedStore.includes(fixedToken),
    false,
    'Plaintext API key must never be stored in Firestore',
  );

  const keyDoc = db.store.get('tenants/tenant-A/apiKeys/id-1');
  assert.ok(keyDoc, 'Key metadata doc must exist under /tenants/tenant-A/apiKeys/id-1');
  assert.equal(keyDoc.keyHash, expectedHash);
  assert.equal(keyDoc.createdBy, 'admin-1');
  assert.equal(keyDoc.status, 'active');

  const hashDoc = db.store.get(`api_key_hashes/${expectedHash}`);
  assert.ok(hashDoc, 'Hash lookup record must exist under /api_key_hashes/{keyHash}');
  assert.equal(hashDoc.tenantId, 'tenant-A');
  assert.equal(hashDoc.keyId, 'id-1');

  const auditDoc = db.store.get('tenants/tenant-A/auditLogs/id-2');
  assert.ok(auditDoc, 'Audit log entry must be written to /tenants/tenant-A/auditLogs');
  assert.equal(auditDoc.action, 'api_key.create');
  assert.equal(auditDoc.resourceId, 'id-1');
});

test('Cross-tenant API key listing, creation, and revocation are rejected with 403', async () => {
  const db = new InMemoryFirestore();
  const deps: ApiKeysRouteDependencies = {
    getDb: () => db,
    getAdminApp: () => ({ auth: {} }),
  };

  await withApiKeysServer(
    deps,
    { uid: 'admin-a', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'tenant-A' },
    async (baseUrl) => {
      const listRes = await realFetch(`${baseUrl}/api/keys?tenantId=tenant-B`);
      assert.equal(listRes.status, 403);

      const createRes = await realFetch(`${baseUrl}/api/keys`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Cross-Tenant Attempt', tenantId: 'tenant-B' }),
      });
      assert.equal(createRes.status, 403);

      const deleteRes = await realFetch(`${baseUrl}/api/keys/some-key?tenantId=tenant-B`, {
        method: 'DELETE',
      });
      assert.equal(deleteRes.status, 403);
    },
  );

  assert.equal(db.store.size, 0, 'No Firestore writes may occur on cross-tenant rejection');
});

test('DELETE /api/keys/:keyId revokes key in Firestore, hides it from GET /api/keys, and writes audit log', async () => {
  const db = new InMemoryFirestore();
  let idCounter = 0;
  const fixedToken = `${API_KEY_PREFIX}fedcba9876543210fedcba9876543210fedcba9876543210`;
  const expectedHash = hashApiKey(fixedToken);

  const deps: ApiKeysRouteDependencies = {
    getDb: () => db,
    getAdminApp: () => ({ auth: {} }),
    now: () => new Date('2026-12-24T09:00:00.000Z'),
    generateToken: () => fixedToken,
    generateId: () => `id-${++idCounter}`,
  };

  await withApiKeysServer(
    deps,
    { uid: 'owner-1', role: 'owner', isSuperAdmin: false, tenantId: 'tenant-A' },
    async (baseUrl) => {
      const createRes = await realFetch(`${baseUrl}/api/keys`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Temporary Token' }),
      });
      assert.equal(createRes.status, 201);

      const delRes = await realFetch(`${baseUrl}/api/keys/id-1`, { method: 'DELETE' });
      assert.equal(delRes.status, 200);
      const delBody = await delRes.json();
      assert.equal(delBody.success, true);
      assert.equal(delBody.status, 'revoked');

      // Second revoke returns 404
      const secondDel = await realFetch(`${baseUrl}/api/keys/id-1`, { method: 'DELETE' });
      assert.equal(secondDel.status, 404);

      // Listing active keys is now empty
      const listRes = await realFetch(`${baseUrl}/api/keys`);
      assert.equal(listRes.status, 200);
      const listBody = await listRes.json();
      assert.equal(listBody.keys.length, 0);
    },
  );

  assert.equal(db.store.get('tenants/tenant-A/apiKeys/id-1')?.status, 'revoked');
  assert.equal(db.store.get(`api_key_hashes/${expectedHash}`)?.status, 'revoked');
  const revokeAudit = db.store.get('tenants/tenant-A/auditLogs/id-3');
  assert.ok(revokeAudit, 'Revocation audit entry must be written');
  assert.equal(revokeAudit.action, 'api_key.revoke');
});

test('API keys routes fail closed with 500 when Firebase Admin or Firestore is unavailable', async () => {
  const deps: ApiKeysRouteDependencies = {
    getDb: () => null,
    getAdminApp: () => null,
  };

  await withApiKeysServer(
    deps,
    { uid: 'admin-1', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'tenant-A' },
    async (baseUrl) => {
      const listRes = await realFetch(`${baseUrl}/api/keys`);
      assert.equal(listRes.status, 500);

      const createRes = await realFetch(`${baseUrl}/api/keys`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Should Fail Closed' }),
      });
      assert.equal(createRes.status, 500);

      const delRes = await realFetch(`${baseUrl}/api/keys/key-1`, { method: 'DELETE' });
      assert.equal(delRes.status, 500);
    },
  );
});

test('createRequireAuthOrApiKey accepts active tenant API key, binds tenantId, updates lastUsedAt, and rejects revoked key with 401', async () => {
  const db = new InMemoryFirestore();
  let idCounter = 0;
  const activeToken = `${API_KEY_PREFIX}aaaa1111bbbb2222cccc3333dddd4444eeee5555ffff6666`;

  const routeDeps: ApiKeysRouteDependencies = {
    getDb: () => db,
    getAdminApp: () => ({ auth: {} }),
    now: () => new Date('2026-12-24T10:00:00.000Z'),
    generateToken: () => activeToken,
    generateId: () => `k-${++idCounter}`,
  };

  // Create key first
  await withApiKeysServer(
    routeDeps,
    { uid: 'admin-1', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'tenant-Z' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/keys`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Scoped Reader' }),
      });
      assert.equal(res.status, 201);
    },
  );

  // Mount a scoped read endpoint using createRequireAuthOrApiKey
  const app = express();
  const guard = createRequireAuthOrApiKey(
    {
      verifyToken: async () => ({ uid: 'firebase-u1' } as unknown as DecodedIdToken),
      resolveIdentity: async () => ({
        uid: 'firebase-u1',
        email: 'u1@example.test',
        role: 'standard_user',
        isSuperAdmin: false,
        tenantId: 'tenant-firebase',
      }),
    },
    {
      getDb: () => db,
      now: () => new Date('2026-12-24T11:30:00.000Z'),
    },
  );
  app.get('/api/scoped-read', guard, (req, res) => {
    const { identity } = (req as AuthedRequest).auth;
    res.json({ tenantId: identity.tenantId, role: identity.role, isSuperAdmin: identity.isSuperAdmin });
  });

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

  try {
    // 1. Active API key via Authorization: Bearer cw_live_...
    const okRes = await realFetch(`${baseUrl}/api/scoped-read`, {
      headers: { Authorization: `Bearer ${activeToken}` },
    });
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.deepEqual(okBody, {
      tenantId: 'tenant-Z',
      role: 'api_key',
      isSuperAdmin: false,
    });
    assert.equal(
      db.store.get('tenants/tenant-Z/apiKeys/k-1')?.lastUsedAt,
      '2026-12-24T11:30:00.000Z',
      'lastUsedAt must be updated upon valid API key use',
    );

    // 2. Active API key via x-api-key header
    const headerRes = await realFetch(`${baseUrl}/api/scoped-read`, {
      headers: { 'x-api-key': activeToken },
    });
    assert.equal(headerRes.status, 200);

    // 3. Invalid API key -> 401
    const badRes = await realFetch(`${baseUrl}/api/scoped-read`, {
      headers: { Authorization: `Bearer ${API_KEY_PREFIX}invalidinvalidinvalidinvalidinvalid` },
    });
    assert.equal(badRes.status, 401);

    // 4. Revoke the key, then verify subsequent calls fail with 401
    await withApiKeysServer(
      routeDeps,
      { uid: 'admin-1', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'tenant-Z' },
      async (keysBaseUrl) => {
        const delRes = await realFetch(`${keysBaseUrl}/api/keys/k-1`, { method: 'DELETE' });
        assert.equal(delRes.status, 200);
      },
    );

    const revokedRes = await realFetch(`${baseUrl}/api/scoped-read`, {
      headers: { Authorization: `Bearer ${activeToken}` },
    });
    assert.equal(revokedRes.status, 401);

    // 5. Standard Firebase Bearer JWT still falls through to Firebase auth
    const jwtRes = await realFetch(`${baseUrl}/api/scoped-read`, {
      headers: { Authorization: 'Bearer eyJhbGciOiJSUzI1NiJ9.payload.sig' },
    });
    assert.equal(jwtRes.status, 200);
    const jwtBody = await jwtRes.json();
    assert.equal(jwtBody.tenantId, 'tenant-firebase');
  } finally {
    srv.close();
  }
});
