/**
 * ============================================================
 * FILE: src/server/apiKeyAuth.test.ts
 * PURPOSE:
 *   Offline unit and Express middleware tests for src/server/apiKeyAuth.ts
 *   covering SHA-256 hashing, header extraction, tenant API key verification,
 *   lastUsedAt telemetry writes, fail-closed error paths, and Firebase fallback.
 *
 * RESPONSIBILITIES:
 *   - Verify hashApiKey, isApiKeyToken, and extractApiKey header precedence
 *   - Verify verifyTenantApiKey across malformed, unavailable, not_found,
 *     revoked, and active key states (including non-fatal lastUsedAt failures)
 *   - Verify createRequireAuthOrApiKey binds req.auth.identity.tenantId strictly
 *     to the key owner with isSuperAdmin: false and falls back to Firebase JWT
 *
 * ARCHITECTURE ROLE:
 *   Co-located test suite for apiKeyAuth.ts (100% offline with in-memory stubs).
 *
 * KEY ELEMENTS:
 *   - hashApiKey, isApiKeyToken, extractApiKey
 *   - verifyTenantApiKey
 *   - createRequireAuthOrApiKey
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, express, node:http
 *   - ./apiKeyAuth.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  API_KEY_PREFIX,
  createRequireAuthOrApiKey,
  extractApiKey,
  hashApiKey,
  isApiKeyToken,
  verifyTenantApiKey,
} from './apiKeyAuth.ts';
import type { AuthedRequest } from './authGuard.ts';

function createFakeFirestore(options: {
  hashDocs?: Record<string, Record<string, unknown>>;
  onLastUsedWrite?: (tenantId: string, keyId: string, data: Record<string, unknown>) => Promise<void> | void;
  useUpdateOnly?: boolean;
}) {
  const hashDocs = options.hashDocs ?? {};
  return {
    collection(name: string) {
      if (name === 'api_key_hashes') {
        return {
          doc(hash: string) {
            return {
              async get() {
                const data = hashDocs[hash];
                return {
                  exists: Boolean(data),
                  data: () => data,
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
                    if (options.useUpdateOnly) {
                      return {
                        async update(payload: Record<string, unknown>) {
                          await options.onLastUsedWrite?.(tenantId, keyId, payload);
                        },
                      };
                    }
                    return {
                      async set(payload: Record<string, unknown>) {
                        await options.onLastUsedWrite?.(tenantId, keyId, payload);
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

async function withTestServer(
  app: express.Express,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe('apiKeyAuth helpers', () => {
  it('hashes API keys deterministically with SHA-256 hex', () => {
    const h1 = hashApiKey('cw_live_0123456789abcdef0123');
    const h2 = hashApiKey('cw_live_0123456789abcdef0123');
    const h3 = hashApiKey('cw_live_different_secret_key');
    assert.equal(h1.length, 64);
    assert.equal(h1, h2);
    assert.notEqual(h1, h3);
  });

  it('identifies cw_live_ API key tokens accurately', () => {
    assert.equal(isApiKeyToken(`${API_KEY_PREFIX}1234567890abcdef`), true);
    assert.equal(isApiKeyToken('firebase-id-token.sample.value'), false);
    assert.equal(isApiKeyToken(null), false);
    assert.equal(isApiKeyToken(undefined), false);
  });

  it('extracts API key from x-api-key string, x-api-key array, or Bearer cw_live_*', () => {
    const asReq = (headers: Record<string, string | string[]>) =>
      ({ headers }) as unknown as express.Request;
    const headerKey = `${API_KEY_PREFIX}${'h'.repeat(16)}`;
    const arrayKey = `${API_KEY_PREFIX}${'a'.repeat(16)}`;
    const bearerKey = `${API_KEY_PREFIX}${'b'.repeat(16)}`;
    assert.equal(
      extractApiKey(asReq({ 'x-api-key': `  ${headerKey}  ` })),
      headerKey,
    );
    assert.equal(
      extractApiKey(asReq({ 'x-api-key': [`  ${arrayKey}  `, 'ignored'] })),
      arrayKey,
    );
    assert.equal(
      extractApiKey(asReq({ authorization: `Bearer ${bearerKey}` })),
      bearerKey,
    );
    assert.equal(
      extractApiKey(asReq({ authorization: 'Bearer firebase-id-token.sample.sig' })),
      null,
    );
  });
});

describe('verifyTenantApiKey', () => {
  const validRawKey = `${API_KEY_PREFIX}${'v'.repeat(20)}`;

  it('rejects malformed or too-short keys without querying Firestore', async () => {
    let called = false;
    const res1 = await verifyTenantApiKey('not_a_key', {
      getDb: () => {
        called = true;
        return null;
      },
    });
    const res2 = await verifyTenantApiKey('cw_live_short', {
      getDb: () => {
        called = true;
        return null;
      },
    });
    assert.deepEqual(res1, { valid: false, reason: 'malformed' });
    assert.deepEqual(res2, { valid: false, reason: 'malformed' });
    assert.equal(called, false);
  });

  it('returns unavailable when Firestore is not initialized', async () => {
    const res = await verifyTenantApiKey(validRawKey, { getDb: () => null });
    assert.deepEqual(res, { valid: false, reason: 'unavailable' });
  });

  it('returns not_found when hash document does not exist', async () => {
    const db = createFakeFirestore({ hashDocs: {} });
    const res = await verifyTenantApiKey(validRawKey, { getDb: () => db });
    assert.deepEqual(res, { valid: false, reason: 'not_found' });
  });

  it('returns revoked when status is not active or revokedAt is set', async () => {
    const keyHash = hashApiKey(validRawKey);
    const revokedDb = createFakeFirestore({
      hashDocs: {
        [keyHash]: {
          status: 'revoked',
          revokedAt: '2026-12-01T00:00:00.000Z',
          tenantId: 'tenant_alpha',
          keyId: 'key_1',
        },
      },
    });
    const res = await verifyTenantApiKey(validRawKey, { getDb: () => revokedDb });
    assert.deepEqual(res, { valid: false, reason: 'revoked' });
  });

  it('accepts active key, records lastUsedAt, and ignores non-fatal telemetry write failures', async () => {
    const keyHash = hashApiKey(validRawKey);
    const writes: Array<{ tenantId: string; keyId: string; data: Record<string, unknown> }> = [];
    const fixedNow = new Date('2026-12-28T10:00:00.000Z');

    const db = createFakeFirestore({
      hashDocs: {
        [keyHash]: {
          status: 'active',
          revokedAt: null,
          tenantId: 'tenant_alpha',
          keyId: 'key_active_1',
          keyPrefix: 'cw_live_0123',
          name: 'CI Integration Key',
          createdBy: 'uid_admin',
        },
      },
      onLastUsedWrite: (tenantId, keyId, data) => {
        writes.push({ tenantId, keyId, data });
      },
    });

    const ok = await verifyTenantApiKey(validRawKey, { getDb: () => db, now: () => fixedNow });
    assert.deepEqual(ok, {
      valid: true,
      keyId: 'key_active_1',
      tenantId: 'tenant_alpha',
      keyPrefix: 'cw_live_0123',
      name: 'CI Integration Key',
      createdBy: 'uid_admin',
    });
    assert.deepEqual(writes, [
      {
        tenantId: 'tenant_alpha',
        keyId: 'key_active_1',
        data: { lastUsedAt: '2026-12-28T10:00:00.000Z' },
      },
    ]);

    const failingWriteDb = createFakeFirestore({
      hashDocs: {
        [keyHash]: {
          status: 'active',
          revokedAt: null,
          tenantId: 'tenant_alpha',
          keyId: 'key_active_1',
        },
      },
      useUpdateOnly: true,
      onLastUsedWrite: async () => {
        throw new Error('transient telemetry write error');
      },
    });
    const okDespiteTelemetryError = await verifyTenantApiKey(validRawKey, {
      getDb: () => failingWriteDb,
      now: () => fixedNow,
    });
    assert.equal(okDespiteTelemetryError.valid, true);
  });
});

describe('createRequireAuthOrApiKey middleware', () => {
  const activeKey = `${API_KEY_PREFIX}${'m'.repeat(20)}`;
  const activeHash = hashApiKey(activeKey);

  it('authenticates active API key and binds req.auth.identity strictly to tenant with isSuperAdmin=false', async () => {
    const db = createFakeFirestore({
      hashDocs: {
        [activeHash]: {
          status: 'active',
          revokedAt: null,
          tenantId: 'tenant_b2b',
          keyId: 'key_b2b_1',
        },
      },
    });

    const app = express();
    app.use(
      rateLimit({
        windowMs: 60_000,
        max: 100,
        validate: { trustProxy: false, forwardedHeader: false },
      }),
    );
    app.get(
      '/protected',
      createRequireAuthOrApiKey(
        {
          verifyToken: async () => {
            throw new Error('Firebase auth should not be called for API key requests');
          },
          resolveIdentity: async () => {
            throw new Error('resolveIdentity should not be called for API key requests');
          },
        },
        { getDb: () => db },
        { structuredErrors: true },
      ),
      (req, res) => {
        const authReq = req as AuthedRequest;
        res.status(200).json({ identity: authReq.auth?.identity });
      },
    );

    await withTestServer(app, async (baseUrl) => {
      const resp = await fetch(`${baseUrl}/protected`, {
        headers: { 'x-api-key': activeKey },
      });
      assert.equal(resp.status, 200);
      const body = (await resp.json()) as { identity: Record<string, unknown> };
      assert.deepEqual(body.identity, {
        uid: 'apikey:key_b2b_1',
        email: null,
        role: 'api_key',
        isSuperAdmin: false,
        tenantId: 'tenant_b2b',
      });
    });
  });

  it('returns 401 on revoked/unknown API key and 503 when Firestore is unavailable', async () => {
    const emptyDb = createFakeFirestore({ hashDocs: {} });
    const unusedAuthDeps = {
      verifyToken: async () => {
        throw new Error('unused');
      },
      resolveIdentity: async () => {
        throw new Error('unused');
      },
    };

    const app = express();
    app.use(
      rateLimit({
        windowMs: 60_000,
        max: 100,
        validate: { trustProxy: false, forwardedHeader: false },
      }),
    );
    app.get(
      '/revoked',
      createRequireAuthOrApiKey(
        unusedAuthDeps,
        { getDb: () => emptyDb },
        { structuredErrors: true },
      ),
      (_req, res) => res.status(200).json({ ok: true }),
    );
    app.get(
      '/unavailable',
      createRequireAuthOrApiKey(
        unusedAuthDeps,
        { getDb: () => null },
        { structuredErrors: true },
      ),
      (_req, res) => res.status(200).json({ ok: true }),
    );

    await withTestServer(app, async (baseUrl) => {
      const r401 = await fetch(`${baseUrl}/revoked`, {
        headers: { authorization: `Bearer ${activeKey}` },
      });
      assert.equal(r401.status, 401);
      const body401 = (await r401.json()) as { code: string; error: string };
      assert.equal(body401.code, 'UNAUTHENTICATED');

      const r503 = await fetch(`${baseUrl}/unavailable`, {
        headers: { 'x-api-key': activeKey },
      });
      assert.equal(r503.status, 503);
      const body503 = (await r503.json()) as { code: string; error: string };
      assert.equal(body503.code, 'AUTH_PROVIDER_UNAVAILABLE');
    });
  });

  it('falls back to Firebase ID token verification when no API key is present', async () => {
    let firebaseTokenReceived = '';
    const app = express();
    app.use(
      rateLimit({
        windowMs: 60_000,
        max: 100,
        validate: { trustProxy: false, forwardedHeader: false },
      }),
    );
    app.get(
      '/jwt',
      createRequireAuthOrApiKey(
        {
          verifyToken: async (token: string) => {
            firebaseTokenReceived = token;
            return {
              uid: 'user_jwt_1',
              email: 'analyst@capewise.test',
            } as any;
          },
          resolveIdentity: async (decoded) => ({
            uid: decoded.uid,
            email: decoded.email ?? null,
            role: 'standard_user',
            isSuperAdmin: false,
            tenantId: 'tenant_jwt',
          }),
        },
        { getDb: () => null },
      ),
      (req, res) => {
        res.status(200).json({ uid: (req as AuthedRequest).auth?.identity.uid });
      },
    );

    await withTestServer(app, async (baseUrl) => {
      const resp = await fetch(`${baseUrl}/jwt`, {
        headers: { authorization: 'Bearer synthetic-firebase-id-token' },
      });
      assert.equal(resp.status, 200);
      assert.equal(firebaseTokenReceived, 'synthetic-firebase-id-token');
      const body = (await resp.json()) as { uid: string };
      assert.equal(body.uid, 'user_jwt_1');
    });
  });
});
