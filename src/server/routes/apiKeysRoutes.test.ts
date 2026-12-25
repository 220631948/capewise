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
 *   - Verify POST /api/keys atomically persists SHA-256 hash + metadata to both
 *     tenants/{tenantId}/api_keys/{keyId} and api_key_hashes/{tokenHash}
 *     (never plaintext) and returns plaintext token once
 *   - Verify GET /api/keys lists active metadata without plaintext or hash
 *   - Verify DELETE /api/keys/:id atomically marks both tenant key and
 *     api_key_hashes documents revoked, excludes it from GET, returns 404 when
 *     missing or already revoked, and causes verifyTenantApiKey + allowApiKey
 *     routes to fail closed with HTTP 401
 *   - Verify legacy keys missing api_key_hashes still revoke cleanly and stale
 *     active hashes without an active tenant key document fail closed
 *   - Verify fail-closed 500 when Firebase Admin / Firestore is unavailable
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import { createRequireAuth, type AuthedRequest, type RequesterIdentity } from '../authGuard.ts';
import {
  createRequireAuthOrApiKey,
  verifyTenantApiKey,
} from '../apiKeyAuth.ts';
import {
  createListApiKeysHandler,
  createCreateApiKeyHandler,
  createRevokeApiKeyHandler,
  type ApiKeysRouteDependencies,
} from './apiKeysRoutes.ts';

const realFetch = globalThis.fetch;

type StoredDoc = Record<string, unknown>;

interface FakeDocRef {
  get: () => Promise<{ id: string; exists: boolean; data: () => StoredDoc | undefined }>;
  set: (payload: StoredDoc, options?: { merge?: boolean }) => Promise<void>;
  update: (patch: StoredDoc) => Promise<void>;
  _applySet: (payload: StoredDoc, options?: { merge?: boolean }) => void;
  _applyUpdate: (patch: StoredDoc) => void;
}

function makeInMemoryDb() {
  const store = new Map<string, Map<string, StoredDoc>>();
  const hashStore = new Map<string, StoredDoc>();

  const getTenantMap = (tenantId: string) => {
    let map = store.get(tenantId);
    if (!map) {
      map = new Map<string, StoredDoc>();
      store.set(tenantId, map);
    }
    return map;
  };

  const makeMapDocRef = (map: Map<string, StoredDoc>, id: string): FakeDocRef => {
    const _applySet = (payload: StoredDoc, options?: { merge?: boolean }) => {
      if (options?.merge) {
        const existing = map.get(id) ?? {};
        map.set(id, { ...existing, ...payload });
      } else {
        map.set(id, { ...payload });
      }
    };
    const _applyUpdate = (patch: StoredDoc) => {
      const existing = map.get(id);
      if (!existing) throw new Error('Document does not exist');
      map.set(id, { ...existing, ...patch });
    };
    return {
      async get() {
        const data = map.get(id);
        return {
          id,
          exists: Boolean(data),
          data: () => (data ? { ...data } : undefined),
        };
      },
      async set(payload: StoredDoc, options?: { merge?: boolean }) {
        _applySet(payload, options);
      },
      async update(patch: StoredDoc) {
        _applyUpdate(patch);
      },
      _applySet,
      _applyUpdate,
    };
  };

  const db = {
    collection(col1: string) {
      if (col1 === 'api_key_hashes') {
        return {
          doc(tokenHash: string) {
            return makeMapDocRef(hashStore, tokenHash);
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
                doc(keyId: string) {
                  return makeMapDocRef(getTenantMap(tenantId), keyId);
                },
              };
            },
          };
        },
      };
    },
    batch() {
      const ops: Array<() => void> = [];
      const b = {
        set(ref: FakeDocRef, payload: StoredDoc, options?: { merge?: boolean }) {
          ops.push(() => ref._applySet(payload, options));
          return b;
        },
        update(ref: FakeDocRef, patch: StoredDoc) {
          ops.push(() => ref._applyUpdate(patch));
          return b;
        },
        async commit() {
          for (const op of ops) op();
        },
      };
      return b;
    },
    async runTransaction<T>(fn: (tx: {
      get: (ref: FakeDocRef) => ReturnType<FakeDocRef['get']>;
      set: (ref: FakeDocRef, payload: StoredDoc, options?: { merge?: boolean }) => void;
      update: (ref: FakeDocRef, patch: StoredDoc) => void;
    }) => Promise<T>): Promise<T> {
      const ops: Array<() => void> = [];
      const tx = {
        get: (ref: FakeDocRef) => ref.get(),
        set: (ref: FakeDocRef, payload: StoredDoc, options?: { merge?: boolean }) => {
          ops.push(() => ref._applySet(payload, options));
        },
        update: (ref: FakeDocRef, patch: StoredDoc) => {
          ops.push(() => ref._applyUpdate(patch));
        },
      };
      const result = await fn(tx);
      for (const op of ops) op();
      return result;
    },
  };

  return { db, store, hashStore };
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
  const { db, store } = makeInMemoryDb();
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

      // Verify Firestore stores only SHA-256 hash and NEVER plaintext token
      const stored = store.get('tenant-A')?.get('key-1');
      assert.ok(stored, 'key document must be persisted under tenant-A');
      assert.equal('token' in stored, false, 'plaintext token must never be persisted');
      const expectedHash = crypto.createHash('sha256').update(fixedToken).digest('hex');
      assert.equal(stored.tokenHash, expectedHash);
      assert.equal(stored.status, 'active');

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

test('POST /api/keys and DELETE /api/keys/:id atomically sync api_key_hashes and fail closed on allowApiKey routes', async () => {
  const { db, store, hashStore } = makeInMemoryDb();
  const identities: Record<string, RequesterIdentity> = {
    'tok-admin': {
      uid: 'u-admin-sync',
      email: 'admin-sync@example.test',
      role: 'tenant_admin',
      isSuperAdmin: false,
      tenantId: 'tenant-demo',
    },
  };
  const fixedToken = 'cw_live_marker_test_key_0123456789abcdef';
  const expectedHash = crypto.createHash('sha256').update(fixedToken).digest('hex');

  const app = express();
  app.use(express.json());

  const authDeps = {
    verifyToken: async (token: string) => {
      const identity = identities[token];
      if (!identity) throw new Error('Invalid token');
      return {
        uid: identity.uid ?? 'uid-unknown',
        email: identity.email ?? undefined,
        role: identity.role ?? undefined,
        tenantId: identity.tenantId ?? undefined,
        isSuperAdmin: identity.isSuperAdmin,
      } as unknown as import('firebase-admin/auth').DecodedIdToken;
    },
    resolveIdentity: async (decoded: { uid: string }) => {
      const match = Object.values(identities).find((id) => id.uid === decoded.uid);
      if (!match) throw new Error('Identity not found');
      return match;
    },
  };

  const requireAuth = createRequireAuth(authDeps);
  const requireAuthOrApiKey = createRequireAuthOrApiKey(authDeps, {
    getDb: () => db,
    now: () => new Date('2026-12-25T09:30:00.000Z'),
  });

  const apiKeysDeps: ApiKeysRouteDependencies = {
    getDb: () => db,
    getAdminApp: () => ({ auth: {} }),
    now: () => new Date('2026-12-25T09:00:00.000Z'),
    generateId: () => 'key_marker_1',
    generateToken: () => fixedToken,
  };

  app.post('/api/keys', requireAuth, createCreateApiKeyHandler(apiKeysDeps));
  app.delete('/api/keys/:id', requireAuth, createRevokeApiKeyHandler(apiKeysDeps));
  app.get('/api/property/enrichment/:propertyId', requireAuthOrApiKey, (req, res) => {
    const { identity } = (req as AuthedRequest).auth;
    res.json({ propertyId: req.params.propertyId, tenantId: identity.tenantId, role: identity.role });
  });

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

  try {
    const adminHeaders = { Authorization: 'Bearer tok-admin', 'content-type': 'application/json' };

    // 1. Create key and confirm both collections are populated atomically
    const createRes = await realFetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'Integration Sync Key' }),
    });
    assert.equal(createRes.status, 201);

    const tenantDoc = store.get('tenant-demo')?.get('key_marker_1');
    const hashDoc = hashStore.get(expectedHash);
    assert.ok(tenantDoc, 'tenants/{tenantId}/api_keys/{keyId} must exist');
    assert.ok(hashDoc, 'api_key_hashes/{tokenHash} must exist');
    assert.equal(hashDoc.keyId, 'key_marker_1');
    assert.equal(hashDoc.tenantId, 'tenant-demo');
    assert.equal(hashDoc.name, 'Integration Sync Key');
    assert.equal(hashDoc.keyPrefix, 'cw_live_mark');
    assert.equal(hashDoc.status, 'active');
    assert.equal(hashDoc.revokedAt, null);
    assert.equal(hashDoc.createdBy, 'u-admin-sync');

    // 2. Newly created key works immediately on allowApiKey route and updates lastUsedAt in api_keys
    const activeRes = await realFetch(`${baseUrl}/api/property/enrichment/prop_marker_1`, {
      headers: { 'x-api-key': fixedToken },
    });
    assert.equal(activeRes.status, 200);
    assert.deepEqual(await activeRes.json(), {
      propertyId: 'prop_marker_1',
      tenantId: 'tenant-demo',
      role: 'api_key',
    });
    assert.equal(
      store.get('tenant-demo')?.get('key_marker_1')?.lastUsedAt,
      '2026-12-25T09:30:00.000Z',
      'verifyTenantApiKey must write lastUsedAt to tenants/{tenantId}/api_keys/{keyId}',
    );

    // 3. Revoke key via DELETE /api/keys/:id and confirm both collections are marked revoked
    const revokeRes = await realFetch(`${baseUrl}/api/keys/key_marker_1`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    assert.equal(revokeRes.status, 200);

    const revokedTenantDoc = store.get('tenant-demo')?.get('key_marker_1');
    const revokedHashDoc = hashStore.get(expectedHash);
    assert.equal(revokedTenantDoc?.status, 'revoked');
    assert.equal(revokedTenantDoc?.revokedAt, '2026-12-25T09:00:00.000Z');
    assert.equal(revokedTenantDoc?.revokedBy, 'u-admin-sync');
    assert.equal(revokedHashDoc?.status, 'revoked');
    assert.equal(revokedHashDoc?.revokedAt, '2026-12-25T09:00:00.000Z');
    assert.equal(revokedHashDoc?.revokedBy, 'u-admin-sync');

    // 4. Direct verifyTenantApiKey rejects revoked key with reason: 'revoked'
    const verifyResult = await verifyTenantApiKey(fixedToken, { getDb: () => db });
    assert.deepEqual(verifyResult, { valid: false, reason: 'revoked' });

    // 5. allowApiKey route fails closed with HTTP 401 for the revoked key
    const revokedEnrichRes = await realFetch(`${baseUrl}/api/property/enrichment/prop_marker_1`, {
      headers: { 'x-api-key': fixedToken },
    });
    assert.equal(revokedEnrichRes.status, 401);
  } finally {
    srv.close();
  }
});

test('revocation handles legacy keys without api_key_hashes and verifyTenantApiKey blocks stale active hashes', async () => {
  const { db, store, hashStore } = makeInMemoryDb();
  const identities: Record<string, RequesterIdentity> = {
    'tok-admin': {
      uid: 'u-admin-legacy',
      email: 'legacy@example.test',
      role: 'tenant_admin',
      isSuperAdmin: false,
      tenantId: 'tenant-legacy',
    },
  };

  // Case A: Legacy key exists only in tenants/{tenantId}/api_keys/{keyId} without api_key_hashes doc
  const legacyToken = 'cw_live_legacy_token_0123456789abcdef';
  const legacyHash = crypto.createHash('sha256').update(legacyToken).digest('hex');
  store.set(
    'tenant-legacy',
    new Map([
      [
        'key-legacy-1',
        {
          id: 'key-legacy-1',
          tenantId: 'tenant-legacy',
          name: 'Legacy Key',
          tokenHash: legacyHash,
          keyPrefix: 'cw_live_lega',
          last4: 'cdef',
          status: 'active',
          createdBy: 'u-admin-legacy',
          createdAt: '2026-12-01T00:00:00.000Z',
          revokedAt: null,
          revokedBy: null,
        },
      ],
    ]),
  );

  await withApiKeysServer({ db, identities }, async (baseUrl) => {
    const revokeRes = await realFetch(`${baseUrl}/api/keys/key-legacy-1`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(revokeRes.status, 200);
    assert.equal(store.get('tenant-legacy')?.get('key-legacy-1')?.status, 'revoked');
    assert.equal(hashStore.get(legacyHash)?.status, 'revoked');
    assert.equal(hashStore.get(legacyHash)?.revokedBy, 'u-admin-legacy');
  });

  // Case B: Stale active hash doc whose tenant key doc was already revoked out-of-band
  const staleToken = 'cw_live_stale_hash_token_0123456789abcdef';
  const staleHash = crypto.createHash('sha256').update(staleToken).digest('hex');
  hashStore.set(staleHash, {
    keyId: 'key-stale-1',
    tenantId: 'tenant-legacy',
    name: 'Stale Key',
    keyPrefix: 'cw_live_stal',
    status: 'active',
    createdBy: 'u-admin-legacy',
    revokedAt: null,
  });
  store.get('tenant-legacy')?.set('key-stale-1', {
    id: 'key-stale-1',
    tenantId: 'tenant-legacy',
    name: 'Stale Key',
    tokenHash: staleHash,
    status: 'revoked',
    revokedAt: '2026-12-20T00:00:00.000Z',
  });

  const staleResult = await verifyTenantApiKey(staleToken, { getDb: () => db });
  assert.deepEqual(staleResult, { valid: false, reason: 'revoked' });

  // Case C: Orphaned active hash doc with no matching tenant key doc at all
  const orphanToken = 'cw_live_orphan_hash_token_0123456789abcdef';
  const orphanHash = crypto.createHash('sha256').update(orphanToken).digest('hex');
  hashStore.set(orphanHash, {
    keyId: 'key-missing-1',
    tenantId: 'tenant-legacy',
    name: 'Orphan Key',
    keyPrefix: 'cw_live_orph',
    status: 'active',
    createdBy: 'u-admin-legacy',
    revokedAt: null,
  });

  const orphanResult = await verifyTenantApiKey(orphanToken, { getDb: () => db });
  assert.deepEqual(orphanResult, { valid: false, reason: 'revoked' });
});
