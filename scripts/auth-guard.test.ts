/**
 * ============================================================
 * FILE: scripts/auth-guard.test.ts
 * PURPOSE:
 *   Unit tests for the Phase 1 shared auth guard
 *   (src/server/authGuard.ts). Proves the guard's 401/403 semantics and
 *   its delegation to an injected claims-first resolver using fakes, so
 *   no Firebase credentials, emulator, or network are required.
 *
 * RESPONSIBILITIES:
 *   - Assert Bearer extraction rejects missing/malformed headers
 *   - Assert 401 on missing token and on failed token verification
 *   - Assert req.auth is attached exactly on the success path
 *   - Assert role allow-list 403 semantics incl. isSuperAdmin bypass
 *   - Assert resolver failures forward to Express error handling
 *
 * ARCHITECTURE ROLE:
 *   Executed by the local security gate (npm run test:security) alongside
 *   scripts/security-guardrails.test.ts; Node built-in test runner via tsx.
 *
 * KEY ELEMENTS:
 *   - makeReq / makeRes / runGuard: minimal Express request/response fakes
 *   - extractBearerToken, requireAuth, requireRole behaviour cases
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, src/server/authGuard.ts (type-only
 *     express/firebase-admin imports inside, zero runtime deps)
 *
 * DATA FLOW:
 *   Input: synthetic Authorization headers, fake verify/resolve functions
 *   Output: TAP assertions; non-zero exit on any failed invariant
 *
 * CHANGE NOTES:
 *   - Fakes cast through unknown to satisfy Express types; the guard is
 *     runtime-import free, so this file never initialises Firebase.
 *   - If AuthGuardDeps signatures change, update the fake factories first.
 *
 * AI AGENT NOTES:
 *   - Every guard semantic added later must land a matching case here;
 *     test:security is the gate CI runs (ci.yml step "Run security tests").
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  extractBearerToken,
  createRequireAuth,
  createRequireRole,
  type AuthGuardDeps,
  type AuthedRequest,
} from '../src/server/authGuard.ts';

const DECODED = { uid: 'u1', email: 'analyst@example.com' } as unknown as DecodedIdToken;

function makeReq(
  headers: Record<string, string> = {},
  options: { method?: string; path?: string; originalUrl?: string } = {}
): Request {
  return {
    headers,
    method: options.method ?? 'GET',
    path: options.path ?? '/api/test',
    originalUrl: options.originalUrl ?? options.path ?? '/api/test',
  } as unknown as Request;
}

interface FakeRes {
  statusCode: number;
  body: unknown;
  headersSent: boolean;
  status(code: number): FakeRes;
  json(payload: unknown): FakeRes;
}

function makeRes(): FakeRes {
  const res: FakeRes = {
    statusCode: 0,
    body: undefined,
    headersSent: false,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      res.headersSent = true;
      return res;
    },
  };
  return res;
}

interface RunResult {
  status: number | null;
  body: unknown;
  auth: AuthedRequest['auth'] | undefined;
  nextErr: unknown;
  nextCalled: boolean;
}

async function runGuard(
  handler: (req: Request, res: Response, next: (err?: unknown) => void) => unknown,
  headers: Record<string, string>,
  options: { method?: string; path?: string; originalUrl?: string } = {}
): Promise<RunResult> {
  const req = makeReq(headers, options);
  const res = makeRes();
  let nextCalled = false;
  let nextErr: unknown;
  let finish!: () => void;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const originalJson = res.json.bind(res);
  res.json = (payload: unknown) => {
    originalJson(payload);
    finish();
    return res;
  };
  const next = (err?: unknown) => {
    nextCalled = true;
    nextErr = err;
    finish();
  };
  const result = handler(req, res as unknown as Response, next);
  if (result instanceof Promise) {
    result.then(
      () => finish(),
      () => finish()
    );
  }
  await done;
  return {
    status: res.headersSent ? res.statusCode : null,
    body: res.body,
    auth: (req as AuthedRequest).auth,
    nextErr,
    nextCalled,
  };
}

const goodDeps: AuthGuardDeps = {
  verifyToken: async (token) => {
    if (token !== 'good-token') throw new Error('bad token');
    return DECODED;
  },
  resolveIdentity: async () => ({
    role: 'standard_user',
    isSuperAdmin: false,
    tenantId: 'tenant-a',
  }),
};

test('extractBearerToken accepts a well-formed Bearer header', () => {
  assert.equal(extractBearerToken(makeReq({ authorization: 'Bearer abc.def' })), 'abc.def');
});

test('extractBearerToken rejects missing, non-Bearer, and empty headers', () => {
  assert.equal(extractBearerToken(makeReq()), null);
  assert.equal(extractBearerToken(makeReq({ authorization: 'Basic dXNlcg==' })), null);
  assert.equal(extractBearerToken(makeReq({ authorization: 'Bearer' })), null);
});

test('requireAuth returns 401 when the Authorization header is missing', async () => {
  let verified = false;
  const handler = createRequireAuth({
    ...goodDeps,
    verifyToken: async (t) => {
      verified = true;
      return goodDeps.verifyToken(t);
    },
  });
  const out = await runGuard(handler, {});
  assert.equal(out.status, 401);
  assert.equal(verified, false, 'verifyToken must not run without a token');
  assert.equal(out.nextCalled, false);
});

test('requireAuth returns 401 when token verification throws', async () => {
  let resolved = false;
  const handler = createRequireAuth({
    ...goodDeps,
    resolveIdentity: async () => {
      resolved = true;
      return goodDeps.resolveIdentity(DECODED);
    },
  });
  const out = await runGuard(handler, { authorization: 'Bearer forged-token' });
  assert.equal(out.status, 401);
  assert.equal(resolved, false, 'identity must not resolve for an invalid token');
});

test('requireAuth attaches decodedToken and identity, then calls next', async () => {
  const out = await runGuard(createRequireAuth(goodDeps), {
    authorization: 'Bearer good-token',
  });
  assert.equal(out.status, null, 'no response should be sent on success');
  assert.equal(out.nextCalled, true);
  assert.equal(out.nextErr, undefined);
  assert.ok(out.auth, 'req.auth must be attached');
  assert.equal(out.auth.decodedToken, DECODED);
  assert.equal(out.auth.identity.role, 'standard_user');
  assert.equal(out.auth.identity.tenantId, 'tenant-a');
});

test('requireAuth forwards resolver failures to Express error handling', async () => {
  const handler = createRequireAuth({
    ...goodDeps,
    resolveIdentity: async () => {
      throw new Error('profile store unavailable');
    },
  });
  const out = await runGuard(handler, { authorization: 'Bearer good-token' });
  assert.equal(out.status, null, '500s are Express error middleware territory');
  assert.equal(out.nextCalled, true);
  assert.match(String((out.nextErr as Error).message), /profile store unavailable/);
});

test('requireRole allows a role inside the allow-list', async () => {
  const out = await runGuard(createRequireRole(['standard_user'], goodDeps), {
    authorization: 'Bearer good-token',
  });
  assert.equal(out.nextCalled, true);
  assert.equal(out.nextErr, undefined);
  assert.equal(out.status, null);
});

test('requireRole returns 403 for a role outside the allow-list', async () => {
  const out = await runGuard(createRequireRole(['tenant_admin'], goodDeps), {
    authorization: 'Bearer good-token',
  });
  assert.equal(out.status, 403);
  assert.equal(out.nextCalled, false);
});

test('requireRole lets a verified super-admin through any allow-list', async () => {
  const handler = createRequireRole(['tenant_admin'], {
    ...goodDeps,
    resolveIdentity: async () => ({ role: 'standard_user', isSuperAdmin: true }),
  });
  const out = await runGuard(handler, { authorization: 'Bearer good-token' });
  assert.equal(out.nextCalled, true);
  assert.equal(out.status, null);
});

test('guard delegates to the injected resolver with the verified token', async () => {
  const seen: DecodedIdToken[] = [];
  const handler = createRequireAuth({
    ...goodDeps,
    resolveIdentity: async (decoded) => {
      seen.push(decoded);
      return goodDeps.resolveIdentity(decoded);
    },
  });
  await runGuard(handler, { authorization: 'Bearer good-token' });
  assert.equal(seen.length, 1);
  assert.equal(seen[0], DECODED, 'resolver must receive the verified decoded token');
});

test('requireAuth allows GET requests during active read-only impersonation', async () => {
  const nowSec = 1_700_000_000;
  const impDecoded = {
    uid: 'target-1',
    email: 'target@example.com',
    impersonatedBy: 'admin-1',
    impersonatorRole: 'super_admin',
    impersonationReadOnly: true,
    impersonationExpiresAt: nowSec + 600,
    impersonationSessionId: 'sess-123',
  } as unknown as DecodedIdToken;

  const handler = createRequireAuth({
    verifyToken: async () => impDecoded,
    resolveIdentity: async () => ({
      role: 'standard_user',
      isSuperAdmin: false,
      tenantId: 'tenant-a',
      impersonatedBy: 'admin-1',
      impersonatorRole: 'super_admin',
      impersonationReadOnly: true,
      impersonationExpiresAt: nowSec + 600,
      impersonationSessionId: 'sess-123',
    }),
    nowSeconds: () => nowSec,
  });

  const out = await runGuard(handler, { authorization: 'Bearer good-token' }, { method: 'GET', path: '/api/projects' });
  assert.equal(out.status, null);
  assert.equal(out.nextCalled, true);
});

test('requireAuth rejects POST/PUT/PATCH/DELETE during read-only impersonation with 403', async () => {
  const nowSec = 1_700_000_000;
  const impDecoded = {
    uid: 'target-1',
    impersonatedBy: 'admin-1',
    impersonatorRole: 'super_admin',
    impersonationReadOnly: true,
    impersonationExpiresAt: nowSec + 600,
    impersonationSessionId: 'sess-123',
  } as unknown as DecodedIdToken;

  const handler = createRequireAuth({
    verifyToken: async () => impDecoded,
    resolveIdentity: async () => ({
      role: 'standard_user',
      isSuperAdmin: false,
      tenantId: 'tenant-a',
      impersonatedBy: 'admin-1',
      impersonatorRole: 'super_admin',
      impersonationReadOnly: true,
      impersonationExpiresAt: nowSec + 600,
      impersonationSessionId: 'sess-123',
    }),
    nowSeconds: () => nowSec,
  });

  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const out = await runGuard(handler, { authorization: 'Bearer good-token' }, { method, path: '/api/projects' });
    assert.equal(out.status, 403, `${method} must be blocked with 403 during read-only impersonation`);
    assert.equal((out.body as { code?: string }).code, 'IMPERSONATION_READ_ONLY');
    assert.equal(out.nextCalled, false);
  }
});

test('requireAuth allows stop-impersonation POST routes even during read-only or expired impersonation', async () => {
  const nowSec = 1_700_000_000;
  const expiredImpDecoded = {
    uid: 'target-1',
    impersonatedBy: 'admin-1',
    impersonatorRole: 'super_admin',
    impersonationReadOnly: true,
    impersonationExpiresAt: nowSec - 60,
    impersonationSessionId: 'sess-123',
  } as unknown as DecodedIdToken;

  const handler = createRequireAuth({
    verifyToken: async () => expiredImpDecoded,
    resolveIdentity: async () => ({
      role: 'standard_user',
      isSuperAdmin: false,
      tenantId: 'tenant-a',
      impersonatedBy: 'admin-1',
      impersonatorRole: 'super_admin',
      impersonationReadOnly: true,
      impersonationExpiresAt: nowSec - 60,
      impersonationSessionId: 'sess-123',
    }),
    nowSeconds: () => nowSec,
  });

  for (const route of ['/api/stop-impersonation', '/api/auth/stop-impersonation']) {
    const out = await runGuard(handler, { authorization: 'Bearer good-token' }, { method: 'POST', path: route });
    assert.equal(out.status, null, `${route} must remain reachable to cleanly end impersonation`);
    assert.equal(out.nextCalled, true);
  }
});

test('requireAuth rejects expired impersonation tokens on non-stop routes with 401', async () => {
  const nowSec = 1_700_000_000;
  const expiredImpDecoded = {
    uid: 'target-1',
    impersonatedBy: 'admin-1',
    impersonatorRole: 'super_admin',
    impersonationReadOnly: true,
    impersonationExpiresAt: nowSec - 1,
    impersonationSessionId: 'sess-expired',
  } as unknown as DecodedIdToken;

  const handler = createRequireAuth({
    verifyToken: async () => expiredImpDecoded,
    resolveIdentity: async () => ({
      role: 'standard_user',
      isSuperAdmin: false,
      tenantId: 'tenant-a',
      impersonatedBy: 'admin-1',
      impersonatorRole: 'super_admin',
      impersonationReadOnly: true,
      impersonationExpiresAt: nowSec - 1,
      impersonationSessionId: 'sess-expired',
    }),
    nowSeconds: () => nowSec,
  });

  const out = await runGuard(handler, { authorization: 'Bearer good-token' }, { method: 'GET', path: '/api/projects' });
  assert.equal(out.status, 401);
  assert.equal((out.body as { code?: string }).code, 'IMPERSONATION_EXPIRED');
  assert.equal(out.nextCalled, false);
});

test('requireAuth rejects revoked impersonation sessions with 401', async () => {
  const nowSec = 1_700_000_000;
  const impDecoded = {
    uid: 'target-1',
    impersonatedBy: 'admin-1',
    impersonatorRole: 'super_admin',
    impersonationReadOnly: true,
    impersonationExpiresAt: nowSec + 600,
    impersonationSessionId: 'sess-revoked',
  } as unknown as DecodedIdToken;

  const handler = createRequireAuth({
    verifyToken: async () => impDecoded,
    resolveIdentity: async () => ({
      role: 'standard_user',
      isSuperAdmin: false,
      tenantId: 'tenant-a',
      impersonatedBy: 'admin-1',
      impersonatorRole: 'super_admin',
      impersonationReadOnly: true,
      impersonationExpiresAt: nowSec + 600,
      impersonationSessionId: 'sess-revoked',
    }),
    isSessionRevoked: async (sessionId) => sessionId === 'sess-revoked',
    nowSeconds: () => nowSec,
  });

  const out = await runGuard(handler, { authorization: 'Bearer good-token' }, { method: 'GET', path: '/api/projects' });
  assert.equal(out.status, 401);
  assert.equal((out.body as { code?: string }).code, 'IMPERSONATION_REVOKED');
  assert.equal(out.nextCalled, false);
});
