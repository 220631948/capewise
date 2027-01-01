/**
 * ============================================================
 * FILE: src/server/routes/apiKeysRoutes.test.ts
 * PURPOSE:
 *   Unit and authorization tests for GET /api/keys, POST /api/keys, and
 *   DELETE /api/keys/:id (src/server/routes/apiKeysRoutes.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify unauthenticated callers are rejected with 401 via requireAuth
 *   - Verify non-admin callers (standard_user, null role) are rejected with 403
 *   - Verify tenant isolation (cross-tenant access and missing tenantId -> 403)
 *   - Verify POST /api/keys persists only SHA-256 hash + metadata (no plaintext)
 *     and returns plaintext token once
 *   - Verify GET /api/keys lists active metadata without plaintext or hash
 *   - Verify DELETE /api/keys/:id marks key revoked, excludes it from GET,
 *     and returns 404 when missing or already revoked
 *   - Verify fail-closed 500 when Firebase Admin / Firestore is unavailable
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import { createRequireAuth, type RequesterIdentity } from '../authGuard.ts';
import {
  createListApiKeysHandler,
  createCreateApiKeyHandler,
  createRevokeApiKeyHandler,
  type ApiKeysRouteDependencies,
} from './apiKeysRoutes.ts';

const realFetch = globalThis.fetch;

type StoredDoc = Record<string, unknown>;

function makeInMemoryDb() {
  const store = new Map<string, Map<string, StoredDoc>>();
  const hashStore = new Map<string, StoredDoc>();
  let batchCommitCount = 0;

  const getTenantMap = (tenantId: string) => {
    let map = store.get(tenantId);
    if (!map) {
      map = new Map<string, StoredDoc>();
      store.set(tenantId, map);
    }
    return map;
  };

  type DocRef = {
    __kind: 'tenant_key' | 'hash';
    tenantId?: string;
    id: string;
    get: () => Promise<{ id: string; exists: boolean; data: () => StoredDoc | undefined }>;
    set: (payload: StoredDoc, opts?: { merge?: boolean }) => Promise<void>;
    update: (patch: StoredDoc) => Promise<void>;
  };

  const applySet = (ref: DocRef, payload: StoredDoc, opts?: { merge?: boolean }) => {
    if (ref.__kind === 'hash') {
      const prev = opts?.merge ? hashStore.get(ref.id) ?? {} : {};
      hashStore.set(ref.id, { ...prev, ...payload });
      return;
    }
    const map = getTenantMap(ref.tenantId!);
    const prev = opts?.merge ? map.get(ref.id) ?? {} : {};
    map.set(ref.id, { ...prev, ...payload });
  };

  const applyUpdate = (ref: DocRef, patch: StoredDoc) => {
    if (ref.__kind === 'hash') {
      const existing = hashStore.get(ref.id);
      if (!existing) throw new Error('Document does not exist');
      hashStore.set(ref.id, { ...existing, ...patch });
      return;
    }
    const map = getTenantMap(ref.tenantId!);
    const existing = map.get(ref.id);
    if (!existing) throw new Error('Document does not exist');
    map.set(ref.id, { ...existing, ...patch });
  };

  const db = {
    batch() {
      const ops: Array<() => void> = [];
      return {
        set(ref: DocRef, payload: StoredDoc, opts?: { merge?: boolean }) {
          ops.push(() => applySet(ref, payload, opts));
        },
        update(ref: DocRef, patch: StoredDoc) {
          ops.push(() => applyUpdate(ref, patch));
        },
        async commit() {
          for (const op of ops) op();
          batchCommitCount += 1;
        },
      };
    },
    collection(col1: string) {
      if (col1 === 'api_key_hashes') {
        return {
          doc(tokenHash: string): DocRef {
            const ref: DocRef = {
              __kind: 'hash',
              id: tokenHash,
              async get() {
                const data = hashStore.get(tokenHash);
                return {
                  id: tokenHash,
                  exists: Boolean(data),
                  data: () => (data ? { ...data } : undefined),
                };
              },
              async set(payload: StoredDoc, opts?: { merge?: boolean }) {
                applySet(ref, payload, opts);
              },
              async update(patch: StoredDoc) {
                applyUpdate(ref, patch);
              },
            };
            return ref;
          },
        };
      }
      assert.equal(col1, 'tenants');
      return {
        doc(tenantId: string) {
          return {
            collection(col2: string) {
              assert.equal(col2, 'api_keys');
              return {
                async get() {
                  const map = getTenantMap(tenantId);
                  const docs = Array.from(map.entries()).map(([id, data]) => ({
                    id,
                    exists: true,
                    data: () => ({ ...data }),
                  }));
                  return { docs };
                },
                doc(keyId: string): DocRef {
                  const ref: DocRef = {
                    __kind: 'tenant_key',
                    tenantId,
                    id: keyId,
                    async get() {
                      const map = getTenantMap(tenantId);
                      const data = map.get(keyId);
                      return {
                        id: keyId,
                        exists: Boolean(data),
                        data: () => (data ? { ...data } : undefined),
                      };
                    },
                    async set(payload: StoredDoc, opts?: { merge?: boolean }) {
                      applySet(ref, payload, opts);
                    },
                    async update(patch: StoredDoc) {
                      applyUpdate(ref, patch);
                    },
                  };
                  return ref;
                },
              };
            },
          };
        },
      };
    },
  };

  return { db, store, hashStore, getBatchCommitCount: () => batchCommitCount };
}

async function withApiKeysServer(
  options: {
    identities?: Record<string, RequesterIdentity>;
    db?: unknown;
    adminApp?: unknown;
    fixedNow?: Date;
    nextId?: () => string;
    nextToken?: () => string;
  },
  fn: (baseUrl: string) => Promise<void>,
) {
  const app = express();
  app.use(express.json());

  const identities = options.identities ?? {};
  const requireAuth = createRequireAuth({
    verifyToken: async (token: string) => {
      const identity = identities[token];
      if (!identity) throw new Error('Invalid token');
      return {
        uid: identity.uid ?? 'uid-unknown',
        email: identity.email ?? undefined,
        role: identity.role ?? undefined,
        tenantId: identity.tenantId ?? undefined,
        isSuperAdmin: identity.isSuperAdmin,
      } as any;
    },
    resolveIdentity: async (decoded: any) => {
      const match = Object.values(identities).find((id) => id.uid === decoded.uid);
      if (!match) throw new Error('Identity not found');
      return match;
    },
  });

  const deps: ApiKeysRouteDependencies = {
    getDb: () => (options.db === undefined ? makeInMemoryDb().db : options.db),
    getAdminApp: () => (options.adminApp === undefined ? { auth: {} } : options.adminApp),
    now: () => options.fixedNow ?? new Date('2026-12-24T12:00:00.000Z'),
    generateId: options.nextId,
    generateToken: options.nextToken,
  };

  app.get('/api/keys', requireAuth, createListApiKeysHandler(deps));
  app.post('/api/keys', requireAuth, createCreateApiKeyHandler(deps));
  app.delete('/api/keys/:id', requireAuth, createRevokeApiKeyHandler(deps));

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

test('GET/POST/DELETE /api/keys reject unauthenticated callers with 401', async () => {
  const { db } = makeInMemoryDb();
  await withApiKeysServer({ db }, async (baseUrl) => {
    const getRes = await realFetch(`${baseUrl}/api/keys`);
    assert.equal(getRes.status, 401);

    const postRes = await realFetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Webhook' }),
    });
    assert.equal(postRes.status, 401);

    const delRes = await realFetch(`${baseUrl}/api/keys/key-1`, { method: 'DELETE' });
    assert.equal(delRes.status, 401);
  });
});

test('GET/POST/DELETE /api/keys reject non-admin callers with 403', async () => {
  const { db } = makeInMemoryDb();
  const identities: Record<string, RequesterIdentity> = {
    'tok-standard': {
      uid: 'u-standard',
      email: 'user@example.test',
      role: 'standard_user',
      isSuperAdmin: false,
      tenantId: 'tenant-A',
    },
    'tok-norole': {
      uid: 'u-norole',
      email: 'norole@example.test',
      role: null,
      isSuperAdmin: false,
      tenantId: 'tenant-A',
    },
  };

  await withApiKeysServer({ db, identities }, async (baseUrl) => {
    for (const token of ['tok-standard', 'tok-norole']) {
      const headers = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      assert.equal((await realFetch(`${baseUrl}/api/keys`, { headers })).status, 403);
      assert.equal(
        (await realFetch(`${baseUrl}/api/keys`, { method: 'POST', headers, body: JSON.stringify({ name: 'Test' }) })).status,
        403,
      );
      assert.equal((await realFetch(`${baseUrl}/api/keys/key-1`, { method: 'DELETE', headers })).status, 403);
    }
  });
});

test('tenant_admin can create, list without plaintext, and permanently revoke tenant-scoped API keys', async () => {
  const { db, store, hashStore, getBatchCommitCount } = makeInMemoryDb();
  const identities: Record<string, RequesterIdentity> = {
    'tok-admin-a': {
      uid: 'u-admin-a',
      email: 'admin-a@example.test',
      role: 'tenant_admin',
      isSuperAdmin: false,
      tenantId: 'tenant-A',
    },
    'tok-admin-b': {
      uid: 'u-admin-b',
      email: 'admin-b@example.test',
      role: 'tenant_admin',
      isSuperAdmin: false,
      tenantId: 'tenant-B',
    },
  };

  let idSeq = 0;
  const fixedToken = 'cw_live_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  await withApiKeysServer(
    {
      db,
      identities,
      nextId: () => `key-${++idSeq}`,
      nextToken: () => fixedToken,
    },
    async (baseUrl) => {
      const headersA = { Authorization: 'Bearer tok-admin-a', 'content-type': 'application/json' };
      const headersB = { Authorization: 'Bearer tok-admin-b', 'content-type': 'application/json' };

      // 1. Create key in tenant-A
      const createRes = await realFetch(`${baseUrl}/api/keys`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ name: 'GIS Webhook' }),
      });
      assert.equal(createRes.status, 201);
      const createBody = await createRes.json();
      assert.equal(createBody.key.id, 'key-1');
      assert.equal(createBody.key.name, 'GIS Webhook');
      assert.equal(createBody.key.token, fixedToken);
      assert.equal(createBody.key.keyPrefix, 'cw_live_0123');
      assert.equal(createBody.key.last4, 'cdef');

      // Verify Firestore stores only SHA-256 hash and NEVER plaintext token,
      // and atomically populates /api_key_hashes/{tokenHash}
      const stored = store.get('tenant-A')?.get('key-1');
      assert.ok(stored, 'key document must be persisted under tenant-A');
      assert.equal('token' in stored, false, 'plaintext token must never be persisted');
      const expectedHash = crypto.createHash('sha256').update(fixedToken).digest('hex');
      assert.equal(stored.tokenHash, expectedHash);
      assert.equal(stored.status, 'active');

      const hashDoc = hashStore.get(expectedHash);
      assert.ok(hashDoc, '/api_key_hashes/{tokenHash} must be created atomically');
      assert.equal('token' in hashDoc, false, 'plaintext token must never be stored in api_key_hashes');
      assert.equal(hashDoc.keyId, 'key-1');
      assert.equal(hashDoc.tenantId, 'tenant-A');
      assert.equal(hashDoc.status, 'active');
      assert.equal(hashDoc.revokedAt, null);
      assert.equal(getBatchCommitCount(), 1, 'create must commit atomically via a single batch');

      // 2. List keys in tenant-A returns metadata without plaintext or tokenHash
      const listRes = await realFetch(`${baseUrl}/api/keys`, { headers: headersA });
      assert.equal(listRes.status, 200);
      const listBody = await listRes.json();
      assert.equal(listBody.keys.length, 1);
      assert.equal(listBody.keys[0].id, 'key-1');
      assert.equal(listBody.keys[0].name, 'GIS Webhook');
      assert.equal('token' in listBody.keys[0], false, 'GET /api/keys must not return plaintext token');
      assert.equal('tokenHash' in listBody.keys[0], false, 'GET /api/keys must not return tokenHash');

      // 3. Tenant B cannot see or revoke Tenant A's key
      const listB = await (await realFetch(`${baseUrl}/api/keys`, { headers: headersB })).json();
      assert.equal(listB.keys.length, 0);

      const crossTenantListRes = await realFetch(`${baseUrl}/api/keys?tenantId=tenant-A`, { headers: headersB });
      assert.equal(crossTenantListRes.status, 403);

      const crossTenantRevokeRes = await realFetch(`${baseUrl}/api/keys/key-1`, {
        method: 'DELETE',
        headers: headersB,
      });
      assert.equal(crossTenantRevokeRes.status, 404);

      // 4. Tenant A revokes key-1
      const revokeRes = await realFetch(`${baseUrl}/api/keys/key-1`, {
        method: 'DELETE',
        headers: headersA,
      });
      assert.equal(revokeRes.status, 200);
      assert.deepEqual(await revokeRes.json(), { success: true, id: 'key-1' });

      // Both /tenants/tenant-A/api_keys/key-1 and /api_key_hashes/{tokenHash} must be revoked atomically
      const revokedStored = store.get('tenant-A')?.get('key-1');
      const revokedHash = hashStore.get(expectedHash);
      assert.equal(revokedStored?.status, 'revoked');
      assert.equal(revokedHash?.status, 'revoked');
      assert.ok(typeof revokedHash?.revokedAt === 'string' && revokedHash.revokedAt.length > 0);
      assert.equal(revokedHash?.revokedBy, 'u-admin-a');
      assert.equal(getBatchCommitCount(), 2, 'revoke must commit atomically via a single batch');

      // 5. Revoked key is excluded from subsequent GET and cannot be revoked again
      const listAfterRevoke = await (await realFetch(`${baseUrl}/api/keys`, { headers: headersA })).json();
      assert.equal(listAfterRevoke.keys.length, 0);

      const secondRevokeRes = await realFetch(`${baseUrl}/api/keys/key-1`, {
        method: 'DELETE',
        headers: headersA,
      });
      assert.equal(secondRevokeRes.status, 404);
    },
  );
});

test('super_admin can manage API keys and invalid names or missing Firestore fail closed', async () => {
  const { db } = makeInMemoryDb();
  const identities: Record<string, RequesterIdentity> = {
    'tok-super': {
      uid: 'u-super',
      email: 'super@example.test',
      role: 'super_admin',
      isSuperAdmin: true,
      tenantId: 'tenant-A',
    },
  };

  await withApiKeysServer({ db, identities }, async (baseUrl) => {
    const headers = { Authorization: 'Bearer tok-super', 'content-type': 'application/json' };
    const badNameRes = await realFetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: '   ' }),
    });
    assert.equal(badNameRes.status, 400);

    const okRes = await realFetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Super Admin Key' }),
    });
    assert.equal(okRes.status, 201);
  });

  await withApiKeysServer({ db: null, identities }, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/keys`, {
      headers: { Authorization: 'Bearer tok-super' },
    });
    assert.equal(res.status, 500);
  });
});
