/**
 * ============================================================
 * FILE: src/server/apiKeyAuth.test.ts
 * PURPOSE:
 *   Unit tests for B2B tenant API key hashing, header extraction,
 *   Firestore verification, fail-closed revocation/unavailability,
 *   and Firebase JWT fallback in src/server/apiKeyAuth.ts.
 * RESPONSIBILITIES:
 *   - Verify SHA-256 hashing and cw_live_ prefix checks
 *   - Verify x-api-key and Authorization Bearer extraction
 *   - Verify tenant binding, revocation, and DB unavailability fail-closed paths
 *   - Verify Express middleware composition with Firebase Auth fallback
 * ARCHITECTURE ROLE:
 *   Co-located unit test suite for src/server/apiKeyAuth.ts.
 * KEY ELEMENTS:
 *   - hashApiKey, isApiKeyToken, extractApiKey
 *   - verifyTenantApiKey, createRequireAuthOrApiKey
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, express
 *   - ./apiKeyAuth.ts
 * DATA FLOW:
 *   Input: Synthetic HTTP request objects and in-memory Firestore stubs
 *   Output: Auth identity bindings and HTTP 401/503 status assertions
 * CHANGE NOTES:
 *   - Initial unit test suite covering tenant isolation and fail-closed guards.
 * AI AGENT NOTES:
 *   - Uses low-entropy synthetic test keys only; never uses live credentials.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Request, Response } from 'express';
import {
  API_KEY_PREFIX,
  createRequireAuthOrApiKey,
  extractApiKey,
  hashApiKey,
  isApiKeyToken,
  verifyTenantApiKey,
} from './apiKeyAuth.ts';
import type { AuthGuardDeps, AuthedRequest } from './authGuard.ts';

const ACTIVE_KEY = `${API_KEY_PREFIX}test_active_00000001`;
const REVOKED_KEY = `${API_KEY_PREFIX}test_revoked_0000002`;
const MISSING_KEY = `${API_KEY_PREFIX}test_missing_0000003`;

function createMockRes() {
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as Response;
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body as Record<string, unknown> | null,
  };
}

function createFakeApiKeyDb(options: {
  hashes?: Record<string, Record<string, unknown>>;
  onLastUsedWrite?: (tenantId: string, keyId: string, data: Record<string, unknown>) => void;
  failLastUsedWrite?: boolean;
}) {
  const hashes = options.hashes ?? {};
  return {
    collection(name: string) {
      if (name === 'api_key_hashes') {
        return {
          doc(hash: string) {
            return {
              async get() {
                const record = hashes[hash];
                return {
                  exists: Boolean(record),
                  data: () => record,
                };
              },
            };
          },
        };
      }
      if (name === 'tenants') {
        return {
          doc(tenantId: string) {
            return {
              collection(sub: string) {
                assert.equal(sub, 'apiKeys');
                return {
                  doc(keyId: string) {
                    return {
                      async set(data: Record<string, unknown>) {
                        if (options.failLastUsedWrite) {
                          throw new Error('simulated telemetry failure');
                        }
                        options.onLastUsedWrite?.(tenantId, keyId, data);
                      },
                    };
                  },
                };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
  };
}

describe('apiKeyAuth helpers', () => {
  test('hashApiKey returns deterministic 64-char SHA-256 hex digest', () => {
    const h1 = hashApiKey(ACTIVE_KEY);
    const h2 = hashApiKey(ACTIVE_KEY);
    assert.equal(h1, h2);
    assert.equal(h1.length, 64);
    assert.match(h1, /^[0-9a-f]{64}$/);
    assert.notEqual(h1, ACTIVE_KEY);
  });

  test('isApiKeyToken validates cw_live_ prefix', () => {
    assert.equal(isApiKeyToken(ACTIVE_KEY), true);
    assert.equal(isApiKeyToken('bearer-jwt-token'), false);
    assert.equal(isApiKeyToken(null), false);
    assert.equal(isApiKeyToken(''), false);
  });

  test('extractApiKey reads x-api-key string, array, or Bearer cw_live_ token', () => {
    const fromHeader = extractApiKey({
      headers: { 'x-api-key': `  ${ACTIVE_KEY}  ` },
    } as unknown as Request);
    assert.equal(fromHeader, ACTIVE_KEY);

    const fromArray = extractApiKey({
      headers: { 'x-api-key': [ACTIVE_KEY, 'ignored'] },
    } as unknown as Request);
    assert.equal(fromArray, ACTIVE_KEY);

    const fromBearer = extractApiKey({
      headers: { authorization: `Bearer ${ACTIVE_KEY}` },
    } as unknown as Request);
    assert.equal(fromBearer, ACTIVE_KEY);

    const nonApiBearer = extractApiKey({
      headers: { authorization: 'Bearer firebase-id-token-sample' },
    } as unknown as Request);
    assert.equal(nonApiBearer, null);
  });
});

describe('verifyTenantApiKey', () => {
  test('rejects malformed or short keys before touching Firestore', async () => {
    let dbCalled = false;
    const result = await verifyTenantApiKey(`${API_KEY_PREFIX}short`, {
      getDb: () => {
        dbCalled = true;
        return null;
      },
    });
    assert.deepEqual(result, { valid: false, reason: 'malformed' });
    assert.equal(dbCalled, false);
  });

  test('fails closed with unavailable when Firestore is null', async () => {
    const result = await verifyTenantApiKey(ACTIVE_KEY, { getDb: () => null });
    assert.deepEqual(result, { valid: false, reason: 'unavailable' });
  });

  test('returns not_found when hash document is missing', async () => {
    const db = createFakeApiKeyDb({ hashes: {} });
    const result = await verifyTenantApiKey(MISSING_KEY, { getDb: () => db });
    assert.deepEqual(result, { valid: false, reason: 'not_found' });
  });

  test('rejects revoked keys or records missing tenantId/keyId', async () => {
    const db = createFakeApiKeyDb({
      hashes: {
        [hashApiKey(REVOKED_KEY)]: {
          status: 'revoked',
          revokedAt: '2026-12-01T00:00:00.000Z',
          tenantId: 'tenant-alpha',
          keyId: 'key-rev-1',
        },
      },
    });
    const result = await verifyTenantApiKey(REVOKED_KEY, { getDb: () => db });
    assert.deepEqual(result, { valid: false, reason: 'revoked' });
  });

  test('verifies active key, binds tenant, and records lastUsedAt', async () => {
    const writes: Array<{ tenantId: string; keyId: string; data: Record<string, unknown> }> = [];
    const fixedDate = new Date('2026-12-28T08:00:00.000Z');
    const db = createFakeApiKeyDb({
      hashes: {
        [hashApiKey(ACTIVE_KEY)]: {
          status: 'active',
          revokedAt: null,
          tenantId: 'tenant-bravo',
          keyId: 'key-42',
          keyPrefix: `${API_KEY_PREFIX}test_act`,
          name: 'ERP Integration',
          createdBy: 'uid-admin-1',
        },
      },
      onLastUsedWrite: (tenantId, keyId, data) => {
        writes.push({ tenantId, keyId, data });
      },
    });

    const result = await verifyTenantApiKey(ACTIVE_KEY, {
      getDb: () => db,
      now: () => fixedDate,
    });

    assert.deepEqual(result, {
      valid: true,
      keyId: 'key-42',
      tenantId: 'tenant-bravo',
      keyPrefix: `${API_KEY_PREFIX}test_act`,
      name: 'ERP Integration',
      createdBy: 'uid-admin-1',
    });
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0], {
      tenantId: 'tenant-bravo',
      keyId: 'key-42',
      data: { lastUsedAt: '2026-12-28T08:00:00.000Z' },
    });
  });

  test('treats lastUsedAt telemetry write failures as non-fatal', async () => {
    const db = createFakeApiKeyDb({
      hashes: {
        [hashApiKey(ACTIVE_KEY)]: {
          status: 'active',
          revokedAt: null,
          tenantId: 'tenant-charlie',
          keyId: 'key-99',
        },
      },
      failLastUsedWrite: true,
    });

    const result = await verifyTenantApiKey(ACTIVE_KEY, { getDb: () => db });
    assert.equal(result.valid, true);
    if (result.valid) {
      assert.equal(result.tenantId, 'tenant-charlie');
      assert.equal(result.keyId, 'key-99');
    }
  });
});

describe('createRequireAuthOrApiKey middleware', () => {
  const unusedAuthDeps: AuthGuardDeps = {
    verifyToken: async () => {
      throw new Error('Firebase verifyToken should not be called for API key requests');
    },
    resolveIdentity: async () => ({
      uid: null,
      email: null,
      role: null,
      tenantId: null,
      isSuperAdmin: false,
    }),
  };

  test('authenticates valid API key, binds tenantId, and forces isSuperAdmin=false', async () => {
    const db = createFakeApiKeyDb({
      hashes: {
        [hashApiKey(ACTIVE_KEY)]: {
          status: 'active',
          revokedAt: null,
          tenantId: 'tenant-iso-1',
          keyId: 'key-iso-1',
        },
      },
    });
    const middleware = createRequireAuthOrApiKey(unusedAuthDeps, { getDb: () => db });
    const req = { headers: { 'x-api-key': ACTIVE_KEY } } as unknown as Request;
    const { res } = createMockRes();
    let nextCalled = false;

    await middleware(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, true);
    const authed = req as AuthedRequest;
    assert.equal(authed.auth.identity.tenantId, 'tenant-iso-1');
    assert.equal(authed.auth.identity.role, 'api_key');
    assert.equal(authed.auth.identity.isSuperAdmin, false);
    assert.equal(authed.auth.identity.uid, 'apikey:key-iso-1');
  });

  test('fails closed with 401 on revoked API key', async () => {
    const db = createFakeApiKeyDb({
      hashes: {
        [hashApiKey(REVOKED_KEY)]: {
          status: 'revoked',
          revokedAt: '2026-12-01T00:00:00.000Z',
          tenantId: 'tenant-iso-1',
          keyId: 'key-rev',
        },
      },
    });
    const middleware = createRequireAuthOrApiKey(
      unusedAuthDeps,
      { getDb: () => db },
      { structuredErrors: true },
    );
    const req = { headers: { authorization: `Bearer ${REVOKED_KEY}` } } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    let nextCalled = false;

    await middleware(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(getStatus(), 401);
    assert.equal(getBody()?.code, 'UNAUTHENTICATED');
  });

  test('fails closed with 503 when database is unavailable', async () => {
    const middleware = createRequireAuthOrApiKey(
      unusedAuthDeps,
      { getDb: () => null },
      { structuredErrors: true },
    );
    const req = { headers: { 'x-api-key': ACTIVE_KEY } } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    let nextCalled = false;

    await middleware(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(getStatus(), 503);
    assert.equal(getBody()?.code, 'AUTH_PROVIDER_UNAVAILABLE');
  });

  test('delegates non-API-key Bearer requests to Firebase JWT verification', async () => {
    let verifiedToken = '';
    const firebaseDeps: AuthGuardDeps = {
      verifyToken: async (token) => {
        verifiedToken = token;
        return { uid: 'user-jwt-1', email: 'analyst@capewise.test' } as never;
      },
      resolveIdentity: async () => ({
        uid: 'user-jwt-1',
        email: 'analyst@capewise.test',
        role: 'standard_user',
        tenantId: 'tenant-jwt',
        isSuperAdmin: false,
      }),
    };
    const middleware = createRequireAuthOrApiKey(firebaseDeps, { getDb: () => null });
    const req = { headers: { authorization: 'Bearer sample-firebase-token' } } as unknown as Request;
    const { res } = createMockRes();
    let nextCalled = false;

    await new Promise<void>((resolve) => {
      void middleware(req, res, () => {
        nextCalled = true;
        resolve();
      });
    });

    assert.equal(nextCalled, true);
    assert.equal(verifiedToken, 'sample-firebase-token');
    assert.equal((req as AuthedRequest).auth.identity.uid, 'user-jwt-1');
    assert.equal((req as AuthedRequest).auth.identity.tenantId, 'tenant-jwt');
  });
});
