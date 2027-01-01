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
 *   - Verify POST /api/keys atomically persists SHA-256 hash + metadata (no plaintext)
 *     in both /tenants/{tenantId}/api_keys/{keyId} and /api_key_hashes/{tokenHash}
 *     and returns plaintext token once
 *   - Verify GET /api/keys lists active metadata without plaintext or hash
 *   - Verify verifyTenantApiKey / createRequireAuthOrApiKey authenticates newly
 *     created keys via x-api-key and Authorization: Bearer, updates lastUsedAt
 *     on canonical /tenants/{tenantId}/api_keys/{keyId}, rejects malformed/unknown/revoked
 *     keys with 401, and fails closed with 503 when Firestore is unavailable
 *   - Verify DELETE /api/keys/:id atomically marks both api_keys and api_key_hashes
 *     revoked, excludes the key from GET, blocks immediate subsequent auth with 401,
 *     and returns 404 when missing or already revoked
 *   - Verify fail-closed 500 when Firebase Admin / Firestore is unavailable
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Mounted express-rate-limit on withApiKeysServer routes to satisfy CodeQL js/missing-rate-limiting.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { createRequireAuth, type AuthedRequest, type RequesterIdentity } from '../authGuard.ts';
import { createRequireAuthOrApiKey, verifyTenantApiKey } from '../apiKeyAuth.ts';
import {
  createListApiKeysHandler,
  createCreateApiKeyHandler,
  createRevokeApiKeyHandler,
  type ApiKeysRouteDependencies,
} from './apiKeysRoutes.ts';

const realFetch = globalThis.fetch;

type StoredDoc = Record<string, unknown>;

interface InMemoryDocRef {
  __kind: 'tenant_api_key' | 'api_key_hash';
  tenantId?: string;
  docId: string;
  get(): Promise<{ id: string; exists: boolean; data: () => StoredDoc | undefined }>;
  set(payload: StoredDoc, options?: { merge?: boolean }): Promise<void>;
  update(patch: StoredDoc): Promise<void>;
}

function makeInMemoryDb(options?: { failBatchCommit?: boolean }) {
  const store = new Map<string, Map<string, StoredDoc>>();
  const hashStore = new Map<string, StoredDoc>();
  const batchCommits: number[] = [];
  const transactionRuns: number[] = [];

  const getTenantMap = (tenantId: string) => {
    let map = store.get(tenantId);
    if (!map) {
      map = new Map<string, StoredDoc>();
      store.set(tenantId, map);
    }
    return map;
  };

  const readRef = (ref: InMemoryDocRef): StoredDoc | undefined => {
    if (ref.__kind === 'api_key_hash') {
      return hashStore.get(ref.docId);
    }
    return getTenantMap(ref.tenantId!).get(ref.docId);
  };

  const writeRef = (ref: InMemoryDocRef, payload: StoredDoc, merge = false) => {
    if (ref.__kind === 'api_key_hash') {
      const existing = hashStore.get(ref.docId);
      hashStore.set(ref.docId, merge && existing ? { ...existing, ...payload } : { ...payload });
      return;
    }
    const map = getTenantMap(ref.tenantId!);
    const existing = map.get(ref.docId);
    map.set(ref.docId, merge && existing ? { ...existing, ...payload } : { ...payload });
  };

  const updateRef = (ref: InMemoryDocRef, patch: StoredDoc) => {
    const existing = readRef(ref);
    if (!existing) throw new Error('Document does not exist');
    writeRef(ref, { ...existing, ...patch }, false);
  };

  const makeTenantKeyRef = (tenantId: string, keyId: string): InMemoryDocRef => ({
    __kind: 'tenant_api_key',
    tenantId,
    docId: keyId,
    async get() {
      const data = getTenantMap(tenantId).get(keyId);
      return {
        id: keyId,
        exists: Boolean(data),
        data: () => (data ? { ...data } : undefined),
      };
    },
    async set(payload: StoredDoc, setOptions?: { merge?: boolean }) {
      writeRef(this, payload, Boolean(setOptions?.merge));
    },
    async update(patch: StoredDoc) {
      updateRef(this, patch);
    },
  });

  const makeHashRef = (tokenHash: string): InMemoryDocRef => ({
    __kind: 'api_key_hash',
    docId: tokenHash,
    async get() {
      const data = hashStore.get(tokenHash);
      return {
        id: tokenHash,
        exists: Boolean(data),
        data: () => (data ? { ...data } : undefined),
      };
    },
    async set(payload: StoredDoc, setOptions?: { merge?: boolean }) {
      writeRef(this, payload, Boolean(setOptions?.merge));
    },
    async update(patch: StoredDoc) {
      updateRef(this, patch);
    },
  });

  const db = {
    collection(col1: string) {
      if (col1 === 'api_key_hashes') {
        return {
          doc(tokenHash: string) {
            return makeHashRef(tokenHash);
          },
        };
      }
      assert.equal(col1, 'tenants');
      return {
        doc(tenantId: string) {
          return {
            collection(col2: string) {
              assert.equal(col2, 'api_keys', 'must use canonical snake_case api_keys subcollection');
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
                  return makeTenantKeyRef(tenantId, keyId);
                },
              };
            },
          };
        },
      };
    },
    batch() {
      const ops: Array<() => void> = [];
      return {
        set(ref: InMemoryDocRef, payload: StoredDoc, setOptions?: { merge?: boolean }) {
          ops.push(() => writeRef(ref, payload, Boolean(setOptions?.merge)));
        },
        update(ref: InMemoryDocRef, patch: StoredDoc) {
          ops.push(() => updateRef(ref, patch));
        },
        async commit() {
          if (options?.failBatchCommit) {
            throw new Error('Simulated batch commit failure');
          }
          for (const op of ops) op();
          batchCommits.push(ops.length);
        },
      };
    },
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      const ops: Array<() => void> = [];
      const tx = {
        async get(ref: InMemoryDocRef) {
          return ref.get();
        },
        set(ref: InMemoryDocRef, payload: StoredDoc, setOptions?: { merge?: boolean }) {
          ops.push(() => writeRef(ref, payload, Boolean(setOptions?.merge)));
        },
        update(ref: InMemoryDocRef, patch: StoredDoc) {
          ops.push(() => updateRef(ref, patch));
        },
      };
      const result = await fn(tx);
      for (const op of ops) op();
      transactionRuns.push(ops.length);
      return result;
    },
  };

  return {
    db,
    store,
    hashStore,
    batchCommits,
    transactionRuns,
    getBatchCommitCount: () => batchCommits.length,
  };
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

  const requireAuthOrApiKey = createRequireAuthOrApiKey(
    {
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
    },
    {
      getDb: deps.getDb,
      now: deps.now,
    },
  );

  const apiKeysTestLimiter = rateLimit({
    windowMs: 60_000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });

  app.get('/api/keys', apiKeysTestLimiter, requireAuth, createListApiKeysHandler(deps));
  app.post('/api/keys', apiKeysTestLimiter, requireAuth, createCreateApiKeyHandler(deps));
  app.delete('/api/keys/:id', apiKeysTestLimiter, requireAuth, createRevokeApiKeyHandler(deps));
  app.get('/api/property/enrichment/:propertyId', apiKeysTestLimiter, requireAuthOrApiKey, (req, res) => {
    const { identity } = (req as AuthedRequest).auth;
    res.json({
      propertyId: req.params.propertyId,
      tenantId: identity.tenantId,
      role: identity.role,
      uid: identity.uid,
      isSuperAdmin: identity.isSuperAdmin,
    });
  });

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
  const { db, store, hashStore, getBatchCommitCount, transactionRuns } = makeInMemoryDb();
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
      assert.deepEqual(transactionRuns, [0, 2], 'revoke must commit atomically via a single transaction');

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

test('API key lifecycle integration: create dual-writes, authenticates, persists lastUsedAt on api_keys, and revokes atomically', async () => {
  const { db, store, hashStore, batchCommits, transactionRuns } = makeInMemoryDb();
  const identities: Record<string, RequesterIdentity> = {
    'tok-admin-a': {
      uid: 'u-admin-a',
      email: 'admin-a@example.test',
      role: 'tenant_admin',
      isSuperAdmin: false,
      tenantId: 'tenant-A',
    },
  };

  const currentNow = new Date('2026-12-30T08:00:00.000Z');
  const fixedToken = 'cw_live_abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
  const expectedHash = crypto.createHash('sha256').update(fixedToken).digest('hex');

  await withApiKeysServer(
    {
      db,
      identities,
      fixedNow: currentNow,
      nextId: () => 'key-int-1',
      nextToken: () => fixedToken,
    },
    async (baseUrl) => {
      const adminHeaders = { Authorization: 'Bearer tok-admin-a', 'content-type': 'application/json' };

      // 1. Create key via POST /api/keys — writes both api_keys and api_key_hashes in one batch
      const createRes = await realFetch(`${baseUrl}/api/keys`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: 'Enrichment Sync' }),
      });
      assert.equal(createRes.status, 201);
      assert.deepEqual(batchCommits, [2], 'create must commit both docs in a single write batch');

      const tenantDoc = store.get('tenant-A')?.get('key-int-1');
      const hashDoc = hashStore.get(expectedHash);
      assert.ok(tenantDoc, 'tenant api_keys doc must exist');
      assert.ok(hashDoc, 'api_key_hashes lookup doc must exist');
      assert.equal('token' in tenantDoc, false, 'plaintext token must never be stored in api_keys');
      assert.equal('token' in hashDoc, false, 'plaintext token must never be stored in api_key_hashes');
      assert.equal(hashDoc.keyId, 'key-int-1');
      assert.equal(hashDoc.tenantId, 'tenant-A');
      assert.equal(hashDoc.status, 'active');
      assert.equal(hashDoc.revokedAt, null);

      // 2. Authenticate via x-api-key header on GET /api/property/enrichment/:propertyId
      const xApiKeyRes = await realFetch(`${baseUrl}/api/property/enrichment/erf-42`, {
        headers: { 'x-api-key': fixedToken },
      });
      assert.equal(xApiKeyRes.status, 200);
      assert.deepEqual(await xApiKeyRes.json(), {
        propertyId: 'erf-42',
        tenantId: 'tenant-A',
        role: 'api_key',
        uid: 'apikey:key-int-1',
        isSuperAdmin: false,
      });

      // Verify lastUsedAt was written to canonical /tenants/tenant-A/api_keys/key-int-1
      const updatedTenantDoc = store.get('tenant-A')?.get('key-int-1');
      assert.equal(updatedTenantDoc?.lastUsedAt, currentNow.toISOString());

      // 3. Authenticate via Authorization: Bearer cw_live_* header
      const bearerRes = await realFetch(`${baseUrl}/api/property/enrichment/erf-99`, {
        headers: { Authorization: `Bearer ${fixedToken}` },
      });
      assert.equal(bearerRes.status, 200);
      assert.equal((await bearerRes.json()).tenantId, 'tenant-A');

      // 4. Revoke via DELETE /api/keys/key-int-1 — atomically updates both docs in a transaction
      const revokeRes = await realFetch(`${baseUrl}/api/keys/key-int-1`, {
        method: 'DELETE',
        headers: adminHeaders,
      });
      assert.equal(revokeRes.status, 200);
      assert.deepEqual(transactionRuns, [2], 'revocation must update both docs in a single transaction');

      const revokedTenantDoc = store.get('tenant-A')?.get('key-int-1');
      const revokedHashDoc = hashStore.get(expectedHash);
      assert.equal(revokedTenantDoc?.status, 'revoked');
      assert.equal(revokedTenantDoc?.revokedAt, currentNow.toISOString());
      assert.equal(revokedTenantDoc?.revokedBy, 'u-admin-a');
      assert.equal(revokedHashDoc?.status, 'revoked');
      assert.equal(revokedHashDoc?.revokedAt, currentNow.toISOString());
      assert.equal(revokedHashDoc?.revokedBy, 'u-admin-a');

      // 5. Next request with revoked key immediately fails with HTTP 401
      const postRevokeXApiKey = await realFetch(`${baseUrl}/api/property/enrichment/erf-42`, {
        headers: { 'x-api-key': fixedToken },
      });
      assert.equal(postRevokeXApiKey.status, 401);

      const postRevokeBearer = await realFetch(`${baseUrl}/api/property/enrichment/erf-42`, {
        headers: { Authorization: `Bearer ${fixedToken}` },
      });
      assert.equal(postRevokeBearer.status, 401);
    },
  );
});

test('API key auth rejects malformed/unknown keys with 401 and fails closed with 503 when DB is unavailable', async () => {
  const { db } = makeInMemoryDb();

  await withApiKeysServer({ db }, async (baseUrl) => {
    const malformedRes = await realFetch(`${baseUrl}/api/property/enrichment/erf-1`, {
      headers: { 'x-api-key': 'cw_live_short' },
    });
    assert.equal(malformedRes.status, 401);

    const unknownRes = await realFetch(`${baseUrl}/api/property/enrichment/erf-1`, {
      headers: { 'x-api-key': 'cw_live_0000000000000000000000000000000000000000' },
    });
    assert.equal(unknownRes.status, 401);
  });

  await withApiKeysServer({ db: null }, async (baseUrl) => {
    const unavailableRes = await realFetch(`${baseUrl}/api/property/enrichment/erf-1`, {
      headers: { 'x-api-key': 'cw_live_0000000000000000000000000000000000000000' },
    });
    assert.equal(unavailableRes.status, 503);
  });

  const unavailableVerify = await verifyTenantApiKey(
    'cw_live_0000000000000000000000000000000000000000',
    { getDb: () => null },
  );
  assert.deepEqual(unavailableVerify, { valid: false, reason: 'unavailable' });
});

test('create batch failure leaves neither api_keys nor api_key_hashes persisted, and revoking a legacy key without a hash doc succeeds', async () => {
  const failing = makeInMemoryDb({ failBatchCommit: true });
  const identities: Record<string, RequesterIdentity> = {
    'tok-admin-a': {
      uid: 'u-admin-a',
      email: 'admin-a@example.test',
      role: 'tenant_admin',
      isSuperAdmin: false,
      tenantId: 'tenant-A',
    },
  };

  await withApiKeysServer({ db: failing.db, identities }, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin-a', 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Atomic Fail' }),
    });
    assert.equal(res.status, 500);
    assert.equal(failing.store.get('tenant-A')?.size ?? 0, 0);
    assert.equal(failing.hashStore.size, 0);
  });

  // Legacy key present only in api_keys (no pre-existing api_key_hashes doc)
  const legacy = makeInMemoryDb();
  const legacyHash = crypto.createHash('sha256').update('cw_live_legacy_token_1234567890abcdef').digest('hex');
  legacy.store.set(
    'tenant-A',
    new Map([
      [
        'legacy-key-1',
        {
          id: 'legacy-key-1',
          tenantId: 'tenant-A',
          name: 'Legacy Key',
          tokenHash: legacyHash,
          keyPrefix: 'cw_live_lega',
          last4: 'cdef',
          status: 'active',
          createdBy: 'u-admin-a',
          createdAt: '2026-12-01T00:00:00.000Z',
          revokedAt: null,
          revokedBy: null,
        },
      ],
    ]),
  );

  await withApiKeysServer({ db: legacy.db, identities }, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/keys/legacy-key-1`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok-admin-a' },
    });
    assert.equal(res.status, 200);
    assert.equal(legacy.store.get('tenant-A')?.get('legacy-key-1')?.status, 'revoked');
    assert.equal(legacy.hashStore.get(legacyHash)?.status, 'revoked');
    assert.equal(legacy.hashStore.get(legacyHash)?.revokedBy, 'u-admin-a');
  });
});
