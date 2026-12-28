/**
 * ============================================================
 * FILE: src/server/authStatusCache.test.ts
 * PURPOSE:
 *   Unit tests for BoundedTtlCache, AuthStatusCache, createCachedTokenChecker,
 *   and fail-closed integration with createRequireAuth, createRequireRole,
 *   and enforceSearchAccess.
 *
 * RESPONSIBILITIES:
 *   - Verify TTL expiration, LRU capacity eviction, and explicit invalidation
 *   - Verify live checkRevoked=true on cache miss and tokensValidAfterTime
 *     enforcement on cache hit
 *   - Verify HTTP 401 rejections for revoked, disabled, and deleted accounts
 *   - Verify HTTP 500 propagation on upstream getUser failures without
 *     falling back to stale JWT claims or expired cache entries
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  BoundedTtlCache,
  resolveBoundedTtlMs,
} from './ttlCache.ts';
import {
  AuthAccountRejectedError,
  clearAccountStatusCache,
  createAuthStatusCache,
  createCachedTokenChecker,
  invalidateAccountStatusCache,
  type AuthUserRecordLike,
  type FirebaseAuthClientLike,
} from './authStatusCache.ts';
import {
  createRequireAuth,
  createRequireRole,
  enforceSearchAccess,
  type AuthGuardDeps,
  type RequesterIdentity,
} from './authGuard.ts';

function makeDecodedToken(
  uid: string,
  overrides: Partial<DecodedIdToken> = {},
): DecodedIdToken {
  return {
    aud: 'capewise-test',
    auth_time: 1_700_000_000,
    exp: 1_700_003_600,
    firebase: { identities: {}, sign_in_provider: 'password' },
    iat: 1_700_000_000,
    iss: 'https://securetoken.google.com/capewise-test',
    sub: uid,
    uid,
    email: `${uid}@example.com`,
    ...overrides,
  };
}

interface AuthCodeError extends Error {
  code: string;
}

function makeAuthError(message: string, code: string): AuthCodeError {
  const err = new Error(message) as AuthCodeError;
  err.code = code;
  return err;
}

function createMockExpress(bearerToken: string | null) {
  const req = {
    headers: bearerToken ? { authorization: `Bearer ${bearerToken}` } : {},
  } as unknown as Request;
  let statusCode = 200;
  let body: Record<string, unknown> | null = null;
  const resObj = {
    headersSent: false,
    status(code: number) {
      statusCode = code;
      return resObj;
    },
    json(payload: Record<string, unknown>) {
      body = payload;
      resObj.headersSent = true;
      return resObj;
    },
  };
  const res = resObj as unknown as Response;
  return { req, res, getStatus: () => statusCode, getBody: () => body };
}

describe('BoundedTtlCache', () => {
  test('expires entries strictly at TTL and never serves expired values', () => {
    let nowMs = 10_000;
    const cache = new BoundedTtlCache<string, string>({
      ttlMs: 30_000,
      maxEntries: 10,
      now: () => nowMs,
    });

    cache.set('k1', 'v1');
    assert.deepEqual(cache.get('k1'), { hit: true, value: 'v1' });

    nowMs += 29_999;
    assert.deepEqual(cache.get('k1'), { hit: true, value: 'v1' });

    nowMs += 1;
    assert.deepEqual(cache.get('k1'), { hit: false });
    assert.equal(cache.size, 0);
  });

  test('evicts least-recently-used entry when maxEntries is exceeded', () => {
    const cache = new BoundedTtlCache<string, number>({
      ttlMs: 60_000,
      maxEntries: 2,
    });

    cache.set('a', 1);
    cache.set('b', 2);
    // Touch 'a' so 'b' becomes LRU
    assert.deepEqual(cache.get('a'), { hit: true, value: 1 });
    cache.set('c', 3);

    assert.equal(cache.size, 2);
    assert.deepEqual(cache.get('b'), { hit: false });
    assert.deepEqual(cache.get('a'), { hit: true, value: 1 });
    assert.deepEqual(cache.get('c'), { hit: true, value: 3 });
  });

  test('resolveBoundedTtlMs clamps env values into [30_000, 60_000] ms', () => {
    assert.equal(resolveBoundedTtlMs(''), 45_000);
    assert.equal(resolveBoundedTtlMs('not-a-number'), 45_000);
    assert.equal(resolveBoundedTtlMs('5000'), 30_000);
    assert.equal(resolveBoundedTtlMs('40000'), 40_000);
    assert.equal(resolveBoundedTtlMs('120000'), 60_000);
  });
});

describe('createCachedTokenChecker', () => {
  test('uses verifyIdToken(token, true) on cache miss and skips getUser on cache hit', async () => {
    const verifyCalls: Array<{ token: string; checkRevoked: boolean | undefined }> = [];
    let getUserCalls = 0;

    const adminAuth: FirebaseAuthClientLike = {
      verifyIdToken: async (idToken, checkRevoked) => {
        verifyCalls.push({ token: idToken, checkRevoked });
        return makeDecodedToken('uid-active', { auth_time: 1_700_000_100 });
      },
      getUser: async (uid): Promise<AuthUserRecordLike> => {
        getUserCalls += 1;
        return {
          uid,
          disabled: false,
          tokensValidAfterTime: new Date(1_700_000_000 * 1000).toUTCString(),
          customClaims: { role: 'tenant_admin', tenantId: 'tenant-1' },
        };
      },
    };

    const cache = createAuthStatusCache({ ttlMs: 45_000, maxEntries: 100 });
    const verifier = createCachedTokenChecker({ adminAuth, cache });

    // First request (cache miss): local decode + live verifyIdToken(true) + live getUser
    const d1 = await verifier.verifyToken('bearer-active-1');
    const s1 = await verifier.getUserStatus(d1.uid);
    assert.equal(s1.customClaims.role, 'tenant_admin');
    assert.equal(getUserCalls, 1);
    assert.deepEqual(
      verifyCalls.map((c) => c.checkRevoked),
      [false, true],
    );

    // Second request (cache hit): only local verifyIdToken(false), 0 getUser calls
    const d2 = await verifier.verifyToken('bearer-active-1');
    const s2 = await verifier.getUserStatus(d2.uid);
    assert.equal(s2.customClaims.tenantId, 'tenant-1');
    assert.equal(getUserCalls, 1);
    assert.deepEqual(
      verifyCalls.map((c) => c.checkRevoked),
      [false, true, false],
    );
  });

  test('rejects tokens issued before cached tokensValidAfterTime on cache hit', async () => {
    const cache = createAuthStatusCache({ ttlMs: 45_000 });
    const revocationSec = 1_700_000_500;

    const adminAuth: FirebaseAuthClientLike = {
      verifyIdToken: async (_idToken) =>
        makeDecodedToken('uid-revoked', { auth_time: revocationSec - 10 }),
      getUser: async (uid) => ({
        uid,
        disabled: false,
        tokensValidAfterTime: new Date(revocationSec * 1000).toUTCString(),
        customClaims: { role: 'standard_user', tenantId: 'tenant-1' },
      }),
    };

    const verifier = createCachedTokenChecker({ adminAuth, cache });
    // Populate cache via getUserStatus
    await verifier.getUserStatus('uid-revoked');

    // Now verifyToken hits cache and rejects the older token
    await assert.rejects(
      () => verifier.verifyToken('older-bearer-token'),
      (err: unknown) =>
        err instanceof AuthAccountRejectedError &&
        err.statusCode === 401 &&
        err.code === 'TOKEN_REVOKED',
    );
  });

  test('rejects disabled accounts on miss and hit with 401', async () => {
    let getUserCalls = 0;
    const cache = createAuthStatusCache({ ttlMs: 45_000 });
    const adminAuth: FirebaseAuthClientLike = {
      verifyIdToken: async () => makeDecodedToken('uid-disabled'),
      getUser: async (uid) => {
        getUserCalls += 1;
        return {
          uid,
          disabled: true,
          customClaims: { role: 'super_admin' },
        };
      },
    };

    const verifier = createCachedTokenChecker({ adminAuth, cache });

    // Cache miss -> fetches user, caches disabled=true, throws 401
    await assert.rejects(
      () => verifier.getUserStatus('uid-disabled'),
      (err: unknown) =>
        err instanceof AuthAccountRejectedError &&
        err.statusCode === 401 &&
        err.code === 'ACCOUNT_DISABLED',
    );
    assert.equal(getUserCalls, 1);

    // Cache hit -> rejects in verifyToken without extra getUser call
    await assert.rejects(
      () => verifier.verifyToken('disabled-bearer'),
      (err: unknown) =>
        err instanceof AuthAccountRejectedError &&
        err.statusCode === 401 &&
        err.code === 'ACCOUNT_DISABLED',
    );
    assert.equal(getUserCalls, 1);
  });

  test('caches negative not_found marker for deleted accounts and rejects with 401', async () => {
    let getUserCalls = 0;
    const cache = createAuthStatusCache({ ttlMs: 45_000 });
    const adminAuth: FirebaseAuthClientLike = {
      verifyIdToken: async () => makeDecodedToken('uid-deleted'),
      getUser: async () => {
        getUserCalls += 1;
        throw makeAuthError(
          'There is no user record corresponding to the provided identifier.',
          'auth/user-not-found',
        );
      },
    };

    const verifier = createCachedTokenChecker({ adminAuth, cache });

    await assert.rejects(
      () => verifier.getUserStatus('uid-deleted'),
      (err: unknown) =>
        err instanceof AuthAccountRejectedError &&
        err.statusCode === 401 &&
        err.code === 'ACCOUNT_NOT_FOUND',
    );
    assert.equal(getUserCalls, 1);

    // Second lookup hits negative cache without calling getUser again
    await assert.rejects(
      () => verifier.getUserStatus('uid-deleted'),
      (err: unknown) =>
        err instanceof AuthAccountRejectedError &&
        err.statusCode === 401 &&
        err.code === 'ACCOUNT_NOT_FOUND',
    );
    assert.equal(getUserCalls, 1);
  });

  test('invalidateAccountStatusCache forces immediate re-check after admin disable/revocation', async () => {
    clearAccountStatusCache();
    let isDisabled = false;
    let getUserCalls = 0;

    const adminAuth: FirebaseAuthClientLike = {
      verifyIdToken: async (_idToken, checkRevoked) => {
        if (checkRevoked && isDisabled) {
          throw makeAuthError('User disabled', 'auth/user-disabled');
        }
        return makeDecodedToken('uid-admin-evict');
      },
      getUser: async (uid) => {
        getUserCalls += 1;
        return {
          uid,
          disabled: isDisabled,
          customClaims: { role: 'standard_user', tenantId: 'tenant-1' },
        };
      },
    };

    const verifier = createCachedTokenChecker({ adminAuth });
    await verifier.verifyToken('active-bearer');
    await verifier.getUserStatus('uid-admin-evict');
    assert.equal(getUserCalls, 1);

    // Admin disables account and evicts local cache
    isDisabled = true;
    invalidateAccountStatusCache('uid-admin-evict');

    await assert.rejects(
      () => verifier.verifyToken('active-bearer'),
      (err: unknown) => (err as { code?: string }).code === 'auth/user-disabled',
    );

    clearAccountStatusCache();
  });

  test('propagates upstream getUser errors after TTL expiry without serving expired cache', async () => {
    let nowMs = 50_000;
    let shouldFail = false;

    const cache = createAuthStatusCache({ ttlMs: 30_000, now: () => nowMs });
    const adminAuth: FirebaseAuthClientLike = {
      verifyIdToken: async () => makeDecodedToken('uid-outage'),
      getUser: async (uid) => {
        if (shouldFail) {
          throw new Error('Firebase Auth backend unavailable');
        }
        return {
          uid,
          disabled: false,
          customClaims: { role: 'tenant_admin', tenantId: 'tenant-1' },
        };
      },
    };

    const verifier = createCachedTokenChecker({ adminAuth, cache });
    const first = await verifier.getUserStatus('uid-outage');
    assert.equal(first.customClaims.role, 'tenant_admin');

    // Expire cache and simulate upstream outage
    nowMs += 30_000;
    shouldFail = true;

    await assert.rejects(
      () => verifier.getUserStatus('uid-outage'),
      /Firebase Auth backend unavailable/,
    );
  });
});

describe('authGuard integration with AuthAccountRejectedError and upstream errors', () => {
  function buildGuardDeps(
    verifier: ReturnType<typeof createCachedTokenChecker>,
  ): AuthGuardDeps {
    return {
      verifyToken: (idToken) => verifier.verifyToken(idToken),
      resolveIdentity: async (decoded): Promise<RequesterIdentity> => {
        const status = await verifier.getUserStatus(decoded.uid);
        const claims = status.customClaims;
        const role = typeof claims.role === 'string' ? claims.role : null;
        return {
          role,
          uid: decoded.uid,
          email: decoded.email ?? null,
          tenantId: typeof claims.tenantId === 'string' ? claims.tenantId : null,
          isSuperAdmin: claims.isSuperAdmin === true || role === 'super_admin',
        };
      },
    };
  }

  test('createRequireAuth returns 401 when account is disabled in resolveIdentity', async () => {
    const cache = createAuthStatusCache({ ttlMs: 45_000 });
    const verifier = createCachedTokenChecker({
      cache,
      adminAuth: {
        verifyIdToken: async () => makeDecodedToken('uid-disabled-guard'),
        getUser: async (uid) => ({
          uid,
          disabled: true,
          customClaims: { role: 'tenant_admin', tenantId: 'tenant-1' },
        }),
      },
    });

    const middleware = createRequireAuth(buildGuardDeps(verifier), { structuredErrors: true });
    const { req, res, getStatus, getBody } = createMockExpress('valid-bearer-disabled');

    let nextArg: unknown = 'not-called';
    await middleware(req, res, (err?: unknown) => {
      nextArg = err;
    });

    assert.equal(nextArg, 'not-called');
    assert.equal(getStatus(), 401);
    assert.equal(getBody().code, 'UNAUTHENTICATED');
  });

  test('createRequireRole forwards upstream getUser errors to Express error handler (500)', async () => {
    const cache = createAuthStatusCache({ ttlMs: 45_000 });
    const verifier = createCachedTokenChecker({
      cache,
      adminAuth: {
        verifyIdToken: async () => makeDecodedToken('uid-500-guard'),
        getUser: async () => {
          throw new Error('Upstream Auth outage');
        },
      },
    });

    const middleware = createRequireRole(['tenant_admin'], buildGuardDeps(verifier));
    const { req, res } = createMockExpress('valid-bearer-500');

    const forwardedErr = await new Promise<unknown>((resolve) => {
      middleware(req, res, (err?: unknown) => resolve(err));
    });

    assert.ok(forwardedErr instanceof Error);
    assert.match(forwardedErr.message, /Upstream Auth outage/);
  });

  test('enforceSearchAccess returns 401 for deleted account and throws 500 on upstream failure', async () => {
    const deletedCache = createAuthStatusCache({ ttlMs: 45_000 });
    const deletedVerifier = createCachedTokenChecker({
      cache: deletedCache,
      adminAuth: {
        verifyIdToken: async () => makeDecodedToken('uid-search-deleted'),
        getUser: async () => {
          throw makeAuthError('User not found', 'auth/user-not-found');
        },
      },
    });

    const { req: deletedReq } = createMockExpress('bearer-deleted-search');
    const deletedDecision = await enforceSearchAccess(
      deletedReq,
      'tenant-1',
      buildGuardDeps(deletedVerifier),
    );
    assert.equal(deletedDecision.allowed, false);
    if (!deletedDecision.allowed) {
      assert.equal(deletedDecision.status, 401);
    }

    const outageCache = createAuthStatusCache({ ttlMs: 45_000 });
    const outageVerifier = createCachedTokenChecker({
      cache: outageCache,
      adminAuth: {
        verifyIdToken: async () => makeDecodedToken('uid-search-outage'),
        getUser: async () => {
          throw new Error('Auth service down');
        },
      },
    });

    const { req: outageReq } = createMockExpress('bearer-outage-search');
    await assert.rejects(
      () => enforceSearchAccess(outageReq, 'tenant-1', buildGuardDeps(outageVerifier)),
      /Auth service down/,
    );
  });
});

describe('server.ts middleware contract checks', () => {
  test('objectionPackEntitlementMiddleware returns HTTP 500 when getDb() is null', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

    const startIdx = serverSource.indexOf('const objectionPackEntitlementMiddleware');
    assert.notEqual(startIdx, -1, 'objectionPackEntitlementMiddleware must exist in server.ts');
    const block = serverSource.slice(startIdx, startIdx + 500);

    assert.match(block, /if\s*\(\s*!db\s*\)/);
    assert.match(block, /res\.status\(500\)/);
    assert.doesNotMatch(block, /if\s*\(\s*!db\s*\)\s*\{\s*return\s+next\(\);/);
  });

  test('resolveRequesterIdentity delegates to authStatusCache and has no stale JWT claim fallback', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

    const startIdx = serverSource.indexOf('const resolveRequesterIdentity');
    const endIdx = serverSource.indexOf('const adminRequireRole', startIdx);
    assert.ok(startIdx !== -1 && endIdx > startIdx);
    const block = serverSource.slice(startIdx, endIdx);

    assert.match(block, /getUserStatus\(uid\)/);
    assert.doesNotMatch(block, /token\.role/);
    assert.doesNotMatch(block, /token\.tenantId/);
  });
});
